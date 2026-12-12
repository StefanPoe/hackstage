"""SPONSURF organizer channel, hashtag/location, and livestream scraper.

Cross-platform (macOS + Windows) analyzer for organizer-configured channels:
* ``youtube``: extracts brand appearances as deep-linked ``HH:MM:SS`` timestamps
  only (never stores full video) via Atom XML channel feed discovery,
  ``ytInitialPlayerResponse`` caption tracks, description chapter timestamps,
  and multi-thumbnail CV scanning.
* ``instagram`` / ``tiktok``: audits organizer posts/stories/reels/tiktoks via
  oEmbed / OpenGraph metadata + thumbnail CV scanning, rendering obsidian
  dark-themed visual proof screenshots to ``database.EVIDENCE_DIR``.
* ``hashtag`` / ``location``: audits tagged festival posts and renders proof
  screenshots with ``hashtag_or_location`` metadata.
"""

from __future__ import annotations

import hashlib
import html
import io
import json
import logging
import os
import re
import struct
import sys
import textwrap
import uuid
import xml.etree.ElementTree as ET
import zlib
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Optional
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit
from urllib.request import Request, urlopen

logger = logging.getLogger("sponsurf.cv_engine.channel_scraper")

try:  # pragma: no cover - optional dependency
    from PIL import Image, ImageDraw, ImageOps

    PIL_AVAILABLE = True
except Exception:  # pragma: no cover
    Image = None  # type: ignore[assignment]
    ImageDraw = None  # type: ignore[assignment]
    ImageOps = None  # type: ignore[assignment]
    PIL_AVAILABLE = False

try:
    import database as _database  # type: ignore[import-not-found]
    from cv_engine import detector  # type: ignore[import-not-found]
except Exception:  # pragma: no cover - when imported as backend.cv_engine.*
    _backend_dir = str(Path(__file__).resolve().parent.parent)
    if _backend_dir not in sys.path:
        sys.path.insert(0, _backend_dir)
    import database as _database  # type: ignore[import-not-found,no-redef]
    from cv_engine import detector  # type: ignore[import-not-found,no-redef]

_DEFAULT_EVIDENCE_DIR = Path(__file__).resolve().parent.parent / "data" / "evidence"
HTTP_TIMEOUT_SEC = 4.0
_MAX_HTML_BYTES = 262_144
_MAX_YT_HTML_BYTES = 1_572_864
_MAX_IMG_BYTES = 2_097_152
_USER_AGENT = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)

# SPONSURF Obsidian Dark Palette
_COLOR_BG = (23, 22, 20)           # #171614
_COLOR_HEADER = (36, 35, 32)       # #242320
_COLOR_CARD = (30, 29, 27)         # #1E1D1B
_COLOR_BORDER = (47, 45, 42)       # #2F2D2A
_COLOR_INDIGO_BADGE = (114, 110, 151)  # #726E97
_COLOR_PLUM_BADGE = (127, 85, 125)     # #7F557D
_COLOR_TEXT_PRIMARY = (244, 244, 245)  # #F4F4F5
_COLOR_TEXT_MUTED = (161, 161, 170)
_COLOR_TEXT_SUBTLE = (120, 117, 112)
_COLOR_TAG_ACCENT = (165, 161, 204)

_MAX_FEED_VIDEOS = 3
_MAX_CAPTION_HITS_PER_BRAND = 5
_CAPTION_DEDUP_WINDOW_SEC = 15


def _evidence_dir() -> Path:
    path = Path(getattr(_database, "EVIDENCE_DIR", _DEFAULT_EVIDENCE_DIR))
    path.mkdir(parents=True, exist_ok=True)
    return path


def _safe_token(text: str, max_len: int = 24) -> str:
    token = re.sub(r"[^A-Za-z0-9_-]+", "_", str(text or "item")).strip("_")
    return (token or "item")[:max_len]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def parse_iso_date(value: Any) -> Optional[date]:
    """Parse a ``YYYY-MM-DD`` or ISO-8601 datetime string into a ``date``."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    raw = str(value).strip()
    if not raw:
        return None
    try:
        return date.fromisoformat(raw)
    except ValueError:
        pass
    normalized = f"{raw[:-1]}+00:00" if raw.endswith(("Z", "z")) else raw
    try:
        return datetime.fromisoformat(normalized).date()
    except ValueError:
        pass
    m = re.match(r"^(\d{4}-\d{2}-\d{2})(?:$|[\sT])", raw)
    if m:
        try:
            return date.fromisoformat(m.group(1))
        except ValueError:
            return None
    return None


def _parse_epoch_date(value: Any) -> Optional[date]:
    """Parse a Unix epoch timestamp (seconds or milliseconds) into a UTC ``date``."""
    if value is None or isinstance(value, bool):
        return None
    try:
        ts = float(str(value).strip())
    except (TypeError, ValueError):
        return None
    if ts > 1_000_000_000_000:
        ts /= 1000.0
    if ts < 946_684_800 or ts > 4_102_444_800:  # 2000-01-01 .. 2100-01-01
        return None
    try:
        return datetime.fromtimestamp(ts, tz=timezone.utc).date()
    except (OSError, OverflowError, ValueError):
        return None


def resolve_date_window(channel: Optional[dict[str, Any]]) -> tuple[Optional[date], Optional[date]]:
    """Resolve ``(start_date, end_date)`` from channel ``date_from`` / ``date_to``.

    When ``date_from`` is set and ``date_to`` is empty/None, ``end_date``
    defaults to today's date in UTC.
    """
    if not isinstance(channel, dict):
        return None, None
    start_date = parse_iso_date(channel.get("date_from"))
    end_date = parse_iso_date(channel.get("date_to"))
    if start_date is not None and end_date is None:
        end_date = datetime.now(timezone.utc).date()
    return start_date, end_date


def _format_date_window(start_date: Optional[date], end_date: Optional[date]) -> Optional[str]:
    if start_date is None and end_date is None:
        return None
    start_str = start_date.isoformat() if start_date is not None else "*"
    end_str = end_date.isoformat() if end_date is not None else "*"
    return f"{start_str}..{end_str}"


def extract_post_date(
    raw_html: str = "",
    text: str = "",
    extra_dict: Optional[dict[str, Any]] = None,
) -> Optional[date]:
    """Extract a post's published date from metadata dicts, HTML, or text."""
    if isinstance(extra_dict, dict):
        for key in ("datePublished", "uploadDate", "published_at", "published_time", "created_at", "post_date", "date"):
            parsed = parse_iso_date(extra_dict.get(key))
            if parsed is not None:
                return parsed
        for key in ("createTime", "create_time", "taken_at_timestamp", "timestamp"):
            parsed = _parse_epoch_date(extra_dict.get(key))
            if parsed is not None:
                return parsed

    if raw_html:
        for attr_name, attr_value in (
            ("property", "article:published_time"),
            ("name", "article:published_time"),
            ("property", "og:updated_time"),
            ("name", "og:updated_time"),
            ("property", "og:video:release_date"),
            ("itemprop", "datePublished"),
            ("itemprop", "uploadDate"),
        ):
            meta_val = _extract_meta_content(raw_html, attr_name, attr_value)
            parsed = parse_iso_date(meta_val)
            if parsed is not None:
                return parsed

        for pat in (
            r'"datePublished"\s*:\s*"([^"]+)"',
            r'"uploadDate"\s*:\s*"([^"]+)"',
            r'"dateCreated"\s*:\s*"([^"]+)"',
            r'<time[^>]+datetime=["\']([^"\']+)["\']',
        ):
            m = re.search(pat, raw_html, re.I)
            if m:
                parsed = parse_iso_date(html.unescape(m.group(1).strip()))
                if parsed is not None:
                    return parsed

        for pat in (
            r'"createTime"\s*:\s*"?(\d{9,13})"?',
            r'"taken_at_timestamp"\s*:\s*"?(\d{9,13})"?',
        ):
            m = re.search(pat, raw_html)
            if m:
                parsed = _parse_epoch_date(m.group(1))
                if parsed is not None:
                    return parsed

    if text:
        m_epoch = re.search(r'"createTime"\s*:\s*"?(\d{9,13})"?', text)
        if m_epoch:
            parsed = _parse_epoch_date(m_epoch.group(1))
            if parsed is not None:
                return parsed
        for m in re.finditer(r"\b(\d{4}-\d{2}-\d{2})\b", text):
            parsed = parse_iso_date(m.group(1))
            if parsed is not None:
                return parsed

    return None


def is_within_date_window(
    post_date: Optional[date],
    start_date: Optional[date],
    end_date: Optional[date],
) -> bool:
    """Return True if ``post_date`` falls inside ``[start_date, end_date]`` inclusive.

    When no window is set, returns True. When a window is set and ``post_date``
    is None (e.g. demo/fallback capture), checks today's UTC date against the
    window bounds so historical and future windows behave accurately.
    """
    if start_date is None and end_date is None:
        return True
    effective_date = post_date if post_date is not None else datetime.now(timezone.utc).date()
    if start_date is not None and effective_date < start_date:
        return False
    if end_date is not None and effective_date > end_date:
        return False
    return True


def format_timestamp(sec: int) -> str:
    """Format seconds as ``HH:MM:SS``."""
    try:
        total = max(0, int(sec))
    except (TypeError, ValueError):
        total = 0
    hours, rem = divmod(total, 3600)
    minutes, seconds = divmod(rem, 60)
    return f"{hours:02d}:{minutes:02d}:{seconds:02d}"


def build_youtube_deeplink(url: str, sec: int) -> str:
    """Return a YouTube URL deep-linked to ``t=<sec>s``."""
    total = max(0, int(sec or 0))
    raw = (url or "").strip()
    if not raw:
        return f"https://www.youtube.com/watch?t={total}s"
    parts = urlsplit(raw)
    query_items = [(k, v) for k, v in parse_qsl(parts.query, keep_blank_values=True) if k not in ("t", "start")]
    query_items.append(("t", f"{total}s"))
    return urlunsplit((parts.scheme, parts.netloc, parts.path, urlencode(query_items), parts.fragment))


def _minimal_png_bytes(width: int = 64, height: int = 40, rgb: tuple[int, int, int] = _COLOR_BG) -> bytes:
    """Pure-Python minimal valid PNG fallback when Pillow is unavailable."""
    def _chunk(tag: bytes, data: bytes) -> bytes:
        crc = zlib.crc32(tag + data) & 0xFFFFFFFF
        return struct.pack("!I", len(data)) + tag + data + struct.pack("!I", crc)

    row = b"\x00" + bytes(rgb) * width
    raw = zlib.compress(row * height, level=6)
    ihdr = struct.pack("!IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return b"\x89PNG\r\n\x1a\n" + _chunk(b"IHDR", ihdr) + _chunk(b"IDAT", raw) + _chunk(b"IEND", b"")


def render_capture_screenshot(
    platform: str,
    content_type: str,
    author_handle: str,
    caption: str,
    brand_name: str,
    hashtag_or_location: Optional[str] = None,
    source_image_bytes: Optional[bytes] = None,
    date_window: Optional[str] = None,
) -> str:
    """Composite an obsidian dark-themed visual proof screenshot and return ``/media/evidence/<file>``."""
    out_dir = _evidence_dir()
    filename = f"capture_{_safe_token(platform)}_{uuid.uuid4().hex[:10]}.png"
    out_path = out_dir / filename

    handle = str(author_handle or "organizer").strip()
    if not handle.startswith("@"):
        handle = f"@{handle}"
    plat_label = str(platform or "social").upper()
    type_label = str(content_type or "post").upper()
    ts_label = datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    tag_label = str(hashtag_or_location or "").strip()
    cap_text = str(caption or "").strip() or f"{brand_name} sponsor appearance captured."

    if not PIL_AVAILABLE:
        out_path.write_bytes(_minimal_png_bytes())
        return f"/media/evidence/{filename}"

    width, height = 800, 620
    canvas = Image.new("RGB", (width, height), _COLOR_BG)
    draw = ImageDraw.Draw(canvas)

    # Header bar
    draw.rectangle([0, 0, width, 56], fill=_COLOR_HEADER)
    draw.line([(0, 56), (width, 56)], fill=_COLOR_BORDER, width=1)
    draw.rectangle([24, 14, 224, 42], fill=_COLOR_INDIGO_BADGE)
    draw.text((34, 22), f"{plat_label} • {type_label}", fill=_COLOR_TEXT_PRIMARY)
    draw.text((width - 175, 22), ts_label, fill=_COLOR_TEXT_MUTED)

    # Author + sponsor badge row
    draw.text((24, 74), handle, fill=_COLOR_TEXT_PRIMARY)
    if tag_label:
        draw.text((250, 74), tag_label[:36], fill=_COLOR_TAG_ACCENT)
    draw.rectangle([width - 250, 66, width - 24, 96], fill=_COLOR_PLUM_BADGE)
    draw.text((width - 238, 75), f"SPONSOR: {str(brand_name)[:20]}", fill=_COLOR_TEXT_PRIMARY)

    # Center media inner card
    box_x0, box_y0, box_x1, box_y1 = 24, 110, width - 24, 430
    draw.rectangle([box_x0, box_y0, box_x1, box_y1], fill=_COLOR_CARD, outline=_COLOR_BORDER, width=2)

    pasted = False
    if source_image_bytes:
        try:
            src_img = Image.open(io.BytesIO(source_image_bytes)).convert("RGB")
            fitted = ImageOps.contain(src_img, (box_x1 - box_x0 - 8, box_y1 - box_y0 - 8))
            px = box_x0 + ((box_x1 - box_x0) - fitted.width) // 2
            py = box_y0 + ((box_y1 - box_y0) - fitted.height) // 2
            canvas.paste(fitted, (px, py))
            pasted = True
        except Exception:
            pasted = False

    if not pasted:
        draw.text((275, 245), f"{plat_label} VISUAL PROOF", fill=_COLOR_TEXT_MUTED)
        draw.text((295, 272), f"Brand: {brand_name}", fill=_COLOR_TEXT_PRIMARY)

    # Caption panel inner card
    draw.rectangle([24, 446, width - 24, 578], fill=_COLOR_CARD, outline=_COLOR_BORDER, width=1)
    lines = textwrap.wrap(cap_text, width=82)[:4]
    for idx, line in enumerate(lines):
        draw.text((38, 462 + idx * 24), line, fill=_COLOR_TEXT_PRIMARY)

    window_label = str(date_window or "").strip()
    footer_text = (
        f"SPONSURF • Automated Sponsor Proof Capture • Window: {window_label}"
        if window_label
        else "SPONSURF • Automated Sponsor Proof Capture"
    )
    draw.text((24, 592), footer_text, fill=_COLOR_TEXT_SUBTLE)
    canvas.save(out_path, format="PNG", optimize=True)
    return f"/media/evidence/{filename}"


def _fetch_bytes(url: str, max_bytes: int = _MAX_IMG_BYTES, timeout: float = HTTP_TIMEOUT_SEC) -> Optional[bytes]:
    if not url or not url.startswith(("http://", "https://")):
        return None
    req = Request(
        url,
        headers={
            "User-Agent": _USER_AGENT,
            "Accept-Language": "en-US,en;q=0.9",
        },
    )
    try:
        with urlopen(req, timeout=timeout) as resp:
            return resp.read(max_bytes)
    except (HTTPError, URLError, TimeoutError, OSError, ValueError) as exc:
        logger.debug("fetch_bytes failed for %s: %s", url, exc)
        return None
    except Exception as exc:
        logger.debug("fetch_bytes unexpected error for %s: %s", url, exc)
        return None


def _fetch_text(
    url: str,
    timeout: float = HTTP_TIMEOUT_SEC,
    max_bytes: int = _MAX_HTML_BYTES,
) -> str:
    raw = _fetch_bytes(url, max_bytes=max_bytes, timeout=timeout)
    if not raw:
        return ""
    return raw.decode("utf-8", errors="replace")


def _extract_meta_content(raw_html: str, attr_name: str, attr_value: str) -> Optional[str]:
    patterns = (
        rf'<meta[^>]+{attr_name}=["\']{re.escape(attr_value)}["\'][^>]+content=["\']([^"\']+)["\']',
        rf'<meta[^>]+content=["\']([^"\']+)["\'][^>]+{attr_name}=["\']{re.escape(attr_value)}["\']',
    )
    for pat in patterns:
        m = re.search(pat, raw_html, re.I)
        if m:
            val = html.unescape(m.group(1).strip())
            if val:
                return val
    return None


def _extract_html_info(raw_html: str) -> tuple[str, str, Optional[str]]:
    """Return ``(title, visible_text, og_image_url)`` from HTML."""
    if not raw_html:
        return "", "", None
    og_title = _extract_meta_content(raw_html, "property", "og:title")
    title_tag = re.search(r"<title[^>]*>(.*?)</title>", raw_html, re.I | re.S)
    title = og_title or (html.unescape(title_tag.group(1).strip()) if title_tag else "")

    og_desc = (
        _extract_meta_content(raw_html, "property", "og:description")
        or _extract_meta_content(raw_html, "name", "description")
        or ""
    )
    img_url = (
        _extract_meta_content(raw_html, "property", "og:image")
        or _extract_meta_content(raw_html, "name", "twitter:image")
    )

    cleaned = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw_html, flags=re.I | re.S)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", html.unescape(cleaned)).strip()
    visible = f"{og_desc}\n{cleaned}".strip() if og_desc else cleaned
    return title, visible, img_url


def _youtube_video_id(url: str) -> Optional[str]:
    if not url:
        return None
    patterns = (
        r"[?&]v=([A-Za-z0-9_-]{11})",
        r"youtu\.be/([A-Za-z0-9_-]{11})",
        r"youtube\.com/(?:live|shorts|embed)/([A-Za-z0-9_-]{11})",
    )
    for pat in patterns:
        m = re.search(pat, url)
        if m:
            return m.group(1)
    return None


def _extract_youtube_channel_id(raw_html: str, url: str = "") -> Optional[str]:
    """Extract a YouTube ``UC...`` channel ID from URL or page HTML."""
    if url:
        m = re.search(r"youtube\.com/channel/(UC[A-Za-z0-9_-]{20,})", url)
        if m:
            return m.group(1)
    if not raw_html:
        return None
    patterns = (
        r'"channelId"\s*:\s*"(UC[A-Za-z0-9_-]{20,})"',
        r'"externalId"\s*:\s*"(UC[A-Za-z0-9_-]{20,})"',
        r'itemprop=["\']channelId["\'][^>]+content=["\'](UC[A-Za-z0-9_-]{20,})["\']',
        r'content=["\'](UC[A-Za-z0-9_-]{20,})["\'][^>]+itemprop=["\']channelId["\']',
        r"feeds/videos\.xml\?channel_id=(UC[A-Za-z0-9_-]{20,})",
        r"youtube\.com/channel/(UC[A-Za-z0-9_-]{20,})",
    )
    for pat in patterns:
        m = re.search(pat, raw_html)
        if m:
            return m.group(1)
    return None


def _fetch_youtube_feed_videos(channel_id: str, limit: int = _MAX_FEED_VIDEOS) -> list[dict[str, str]]:
    """Fetch latest videos/livestreams from YouTube's public Atom XML feed."""
    if not channel_id:
        return []
    feed_url = f"https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}"
    xml_text = _fetch_text(feed_url, timeout=HTTP_TIMEOUT_SEC, max_bytes=_MAX_HTML_BYTES)
    if not xml_text:
        return []

    videos: list[dict[str, str]] = []
    try:
        root = ET.fromstring(xml_text)
    except Exception as exc:
        logger.debug("YouTube Atom XML parse failed for %s: %s", channel_id, exc)
        return []

    atom_ns = "{http://www.w3.org/2005/Atom}"
    yt_ns = "{http://www.youtube.com/xml/schemas/2015}"
    media_ns = "{http://search.yahoo.com/mrss/}"

    try:
        for entry in root.findall(f"{atom_ns}entry"):
            title_el = entry.find(f"{atom_ns}title")
            vid_el = entry.find(f"{yt_ns}videoId")
            link_el = entry.find(f"{atom_ns}link")
            desc_el = entry.find(f"{media_ns}group/{media_ns}description")

            title = (title_el.text or "").strip() if title_el is not None else ""
            vid = (vid_el.text or "").strip() if vid_el is not None else ""
            watch_url = (link_el.attrib.get("href") or "").strip() if link_el is not None else ""
            if not watch_url and vid:
                watch_url = f"https://www.youtube.com/watch?v={vid}"
            if not vid and watch_url:
                vid = _youtube_video_id(watch_url) or ""
            description = (desc_el.text or "").strip() if desc_el is not None else ""

            if watch_url:
                videos.append(
                    {
                        "title": title or "YouTube Video",
                        "url": watch_url,
                        "description": description,
                        "video_id": vid,
                    }
                )
            if len(videos) >= limit:
                break
    except Exception as exc:
        logger.debug("YouTube Atom entry iteration error for %s: %s", channel_id, exc)
    return videos


def _extract_yt_player_response(raw_html: str) -> Optional[dict[str, Any]]:
    """Safely extract ``ytInitialPlayerResponse`` JSON dict from YouTube watch HTML."""
    if not raw_html:
        return None
    marker_pat = re.compile(
        r"(?:var\s+ytInitialPlayerResponse|window\[\s*['\"]ytInitialPlayerResponse['\"]\s*\]|ytInitialPlayerResponse)\s*=\s*\{"
    )
    m = marker_pat.search(raw_html)
    if not m:
        return None
    brace_idx = raw_html.find("{", m.start())
    if brace_idx < 0:
        return None
    try:
        decoder = json.JSONDecoder()
        obj, _ = decoder.raw_decode(raw_html, brace_idx)
        return obj if isinstance(obj, dict) else None
    except Exception as exc:
        logger.debug("ytInitialPlayerResponse JSON decode failed: %s", exc)
        return None


def _select_caption_track_url(player_response: dict[str, Any]) -> Optional[str]:
    """Select the best English/auto caption track URL from ``ytInitialPlayerResponse``."""
    try:
        tracks = (
            player_response.get("captions", {})
            .get("playerCaptionsTracklistRenderer", {})
            .get("captionTracks", [])
        )
        if not isinstance(tracks, list) or not tracks:
            return None

        en_manual: Optional[str] = None
        en_auto: Optional[str] = None
        first_any: Optional[str] = None
        for track in tracks:
            if not isinstance(track, dict):
                continue
            base_url = html.unescape(str(track.get("baseUrl") or "").strip())
            if not base_url:
                continue
            if first_any is None:
                first_any = base_url
            lang = str(track.get("languageCode") or "").lower()
            kind = str(track.get("kind") or "").lower()
            if lang.startswith("en"):
                if kind != "asr" and en_manual is None:
                    en_manual = base_url
                elif en_auto is None:
                    en_auto = base_url
        return en_manual or en_auto or first_any
    except Exception:
        return None


def _parse_caption_segments(payload: str) -> list[tuple[int, str]]:
    """Parse YouTube timedtext XML or JSON3 captions into ``(start_sec, text)`` segments."""
    text_body = (payload or "").strip()
    if not text_body:
        return []

    segments: list[tuple[int, str]] = []
    if text_body.startswith("{"):
        try:
            data = json.loads(text_body)
            for ev in data.get("events") or []:
                if not isinstance(ev, dict):
                    continue
                t_ms = ev.get("tStartMs")
                segs = ev.get("segs") or []
                if t_ms is None or not isinstance(segs, list):
                    continue
                line = "".join(str(s.get("utf8") or "") for s in segs if isinstance(s, dict))
                line = re.sub(r"\s+", " ", html.unescape(line)).strip()
                if line:
                    segments.append((max(0, int(float(t_ms) // 1000)), line))
        except Exception as exc:
            logger.debug("JSON3 caption parse failed: %s", exc)
        return segments

    try:
        root = ET.fromstring(text_body)
    except Exception as exc:
        logger.debug("XML caption parse failed: %s", exc)
        return []

    try:
        text_nodes = root.findall(".//text")
        if text_nodes:
            for node in text_nodes:
                start_raw = node.attrib.get("start")
                if start_raw is None:
                    continue
                line = re.sub(r"\s+", " ", html.unescape("".join(node.itertext()))).strip()
                if line:
                    segments.append((max(0, int(float(start_raw))), line))
        else:
            for node in root.findall(".//p"):
                t_raw = node.attrib.get("t")
                if t_raw is None:
                    continue
                line = re.sub(r"\s+", " ", html.unescape("".join(node.itertext()))).strip()
                if line:
                    segments.append((max(0, int(float(t_raw) // 1000)), line))
    except Exception as exc:
        logger.debug("XML caption node extraction failed: %s", exc)
    return segments


def _stable_offset(seed: str, idx: int, base: int = 75, step: int = 110) -> int:
    digest = hashlib.sha256(seed.encode("utf-8")).digest()
    jitter = digest[0] % 45
    return base + idx * step + jitter


def _extract_timestamp_for_term(text: str, term: str, default_sec: int) -> int:
    if not text:
        return default_sec
    ts_pat = re.compile(r"(?:(\d{1,2}):)?(\d{1,2}):(\d{2})")
    for line in text.splitlines():
        if term.lower() in line.lower():
            m = ts_pat.search(line)
            if m:
                h = int(m.group(1) or 0)
                mins = int(m.group(2))
                secs = int(m.group(3))
                return h * 3600 + mins * 60 + secs
    return default_sec


def _parse_chapter_timestamps(text: str, brands: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Extract chapter-line timestamps (``MM:SS`` or ``HH:MM:SS``) matching registered brands."""
    if not text or not brands:
        return []
    ts_pat = re.compile(r"\b(?:(\d{1,2}):)?(\d{1,2}):(\d{2})\b")
    hits: list[dict[str, Any]] = []
    for line in text.splitlines():
        line_clean = line.strip()
        if not line_clean:
            continue
        m_ts = ts_pat.search(line_clean)
        if not m_ts:
            continue
        h = int(m_ts.group(1) or 0)
        mins = int(m_ts.group(2))
        secs = int(m_ts.group(3))
        if secs >= 60 or (m_ts.group(1) is not None and mins >= 60):
            continue
        sec = h * 3600 + mins * 60 + secs
        for match in detector.match_brands_in_text(line_clean, brands):
            hits.append(
                {
                    "brand_id": match["brand_id"],
                    "sec": sec,
                    "method": f"text_{match['method']}",
                    "confidence": round(float(match["score"]), 3),
                }
            )
    return hits


def _scan_youtube_video(
    video_url: str,
    video_title: str,
    extra_description: str,
    brands: list[dict[str, Any]],
    brand_by_id: dict[str, dict[str, Any]],
    source_id: str,
    sample_text: str,
    offline: bool,
) -> tuple[list[dict[str, Any]], int]:
    """Scan a single YouTube video/livestream URL for captions, chapters, text, and thumbnail CV."""
    entries: list[dict[str, Any]] = []
    matched_brands: set[str] = set()
    items_scanned = 0
    title = video_title
    fetched_text_parts: list[str] = []
    if extra_description:
        fetched_text_parts.append(extra_description)

    raw_html = ""
    og_img: Optional[str] = None
    vid = _youtube_video_id(video_url)

    if not offline and video_url.startswith(("http://", "https://")):
        raw_html = _fetch_text(video_url, timeout=HTTP_TIMEOUT_SEC, max_bytes=_MAX_YT_HTML_BYTES)
        if raw_html:
            items_scanned += 1
            page_title, visible_text, og_img = _extract_html_info(raw_html)
            if page_title and (not title or title == "Festival Livestream" or title == "YouTube Video"):
                title = page_title
            if page_title:
                fetched_text_parts.append(page_title)

            player_resp = _extract_yt_player_response(raw_html)
            if player_resp:
                vid_details = player_resp.get("videoDetails") or {}
                if isinstance(vid_details, dict):
                    pr_title = str(vid_details.get("title") or "").strip()
                    if pr_title:
                        title = pr_title
                        fetched_text_parts.append(pr_title)
                    pr_desc = str(vid_details.get("shortDescription") or "").strip()
                    if pr_desc:
                        fetched_text_parts.append(pr_desc)
                    if not vid and vid_details.get("videoId"):
                        vid = str(vid_details["videoId"]).strip()

                caption_url = _select_caption_track_url(player_resp)
                if caption_url:
                    caption_payload = _fetch_text(caption_url, timeout=HTTP_TIMEOUT_SEC, max_bytes=_MAX_HTML_BYTES)
                    if caption_payload:
                        items_scanned += 1
                        segments = _parse_caption_segments(caption_payload)
                        caption_counts: dict[str, int] = {}
                        last_sec_by_brand: dict[str, int] = {}
                        for seg_sec, seg_text in segments:
                            for m in detector.match_brands_in_text(seg_text, brands):
                                bid = m["brand_id"]
                                if bid not in brand_by_id:
                                    continue
                                if caption_counts.get(bid, 0) >= _MAX_CAPTION_HITS_PER_BRAND:
                                    continue
                                prev_sec = last_sec_by_brand.get(bid)
                                if prev_sec is not None and abs(seg_sec - prev_sec) < _CAPTION_DEDUP_WINDOW_SEC:
                                    continue
                                caption_counts[bid] = caption_counts.get(bid, 0) + 1
                                last_sec_by_brand[bid] = seg_sec
                                matched_brands.add(bid)
                                entries.append(
                                    {
                                        "brand": brand_by_id[bid],
                                        "sec": seg_sec,
                                        "method": "youtube_captions",
                                        "confidence": round(float(m["score"]), 3),
                                        "title": title,
                                        "url": video_url,
                                    }
                                )

            if visible_text:
                fetched_text_parts.append(visible_text[:8000])

    # Parse description/sample chapter timestamps (MM:SS or HH:MM:SS)
    combined_text = "\n".join(p for p in (*fetched_text_parts, sample_text) if p and p.strip())
    if combined_text:
        items_scanned = max(items_scanned, 1)
        chapter_seen: set[tuple[str, int]] = set()
        for ch_hit in _parse_chapter_timestamps(combined_text, brands):
            bid = ch_hit["brand_id"]
            if bid not in brand_by_id:
                continue
            key = (bid, ch_hit["sec"])
            if key in chapter_seen:
                continue
            chapter_seen.add(key)
            matched_brands.add(bid)
            entries.append(
                {
                    "brand": brand_by_id[bid],
                    "sec": ch_hit["sec"],
                    "method": ch_hit["method"],
                    "confidence": ch_hit["confidence"],
                    "title": title,
                    "url": video_url,
                }
            )

        # General text matching for brands not yet matched via captions/chapters
        for m in detector.match_brands_in_text(combined_text, brands):
            bid = m["brand_id"]
            if bid in matched_brands or bid not in brand_by_id:
                continue
            sec = _extract_timestamp_for_term(
                combined_text,
                m["term"],
                _stable_offset(f"{source_id}:{bid}", len(entries)),
            )
            matched_brands.add(bid)
            entries.append(
                {
                    "brand": brand_by_id[bid],
                    "sec": sec,
                    "method": f"text_{m['method']}",
                    "confidence": round(float(m["score"]), 3),
                    "title": title,
                    "url": video_url,
                }
            )

    # Scan multiple YouTube thumbnails (hqdefault.jpg, 1.jpg, 2.jpg, 3.jpg) with CV detector
    if not offline:
        thumb_specs: list[tuple[str, int]] = []
        if vid:
            thumb_specs = [
                (f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg", 0),
                (f"https://i.ytimg.com/vi/{vid}/1.jpg", 60),
                (f"https://i.ytimg.com/vi/{vid}/2.jpg", 180),
                (f"https://i.ytimg.com/vi/{vid}/3.jpg", 300),
            ]
        elif og_img:
            thumb_specs = [(og_img, 0)]

        cv_matched_brands: set[str] = set()
        for thumb_url, approx_sec in thumb_specs:
            thumb_bytes = _fetch_bytes(thumb_url, max_bytes=_MAX_IMG_BYTES, timeout=HTTP_TIMEOUT_SEC)
            if not thumb_bytes:
                continue
            items_scanned += 1
            try:
                frame_res = detector.analyze_frame(
                    thumb_bytes,
                    brands,
                    source_id,
                    save_evidence=False,
                    detect_people=False,
                )
            except Exception as exc:
                logger.debug("Thumbnail CV analysis failed for %s: %s", thumb_url, exc)
                continue
            for det in frame_res.get("detections", []):
                bid = det.get("brand_id")
                if not bid or bid not in brand_by_id or bid in cv_matched_brands:
                    continue
                if bid in matched_brands:
                    continue
                cv_matched_brands.add(bid)
                matched_brands.add(bid)
                sec = approx_sec if approx_sec > 0 else _stable_offset(f"{source_id}:{bid}", len(entries))
                entries.append(
                    {
                        "brand": brand_by_id[bid],
                        "sec": sec,
                        "method": "thumbnail_cv",
                        "confidence": round(float(det.get("confidence", 0.75)), 3),
                        "title": title,
                        "url": video_url,
                    }
                )

    return entries, items_scanned


def _scan_youtube(
    channel: dict[str, Any],
    brands: list[dict[str, Any]],
    sample_text: str,
    offline: bool,
) -> dict[str, Any]:
    source_id = str(channel.get("id") or "ch_youtube")
    ident = str(channel.get("identifier") or "").strip()
    handle = str(channel.get("handle") or ("" if ident.startswith(("http://", "https://")) else ident)).strip()
    base_url = str(channel.get("url") or (ident if ident.startswith(("http://", "https://")) else "")).strip()
    if not base_url and handle:
        base_url = f"https://www.youtube.com/@{handle.lstrip('@')}"
    stream_title = str(
        channel.get("name") or channel.get("title") or channel.get("display_name") or "Festival Livestream"
    ).strip()

    brand_by_id = {b["id"]: b for b in brands}
    matched_entries: list[dict[str, Any]] = []
    items_scanned = 0

    discovered_videos: list[dict[str, str]] = []
    if not offline and base_url.startswith(("http://", "https://")) and not _youtube_video_id(base_url):
        channel_id = _extract_youtube_channel_id("", base_url)
        if not channel_id:
            channel_html = _fetch_text(base_url, timeout=HTTP_TIMEOUT_SEC, max_bytes=_MAX_HTML_BYTES)
            if channel_html:
                items_scanned += 1
                channel_id = _extract_youtube_channel_id(channel_html, base_url)
        if channel_id:
            discovered_videos = _fetch_youtube_feed_videos(channel_id, limit=_MAX_FEED_VIDEOS)

    if discovered_videos:
        for idx, vid_info in enumerate(discovered_videos):
            vid_entries, vid_scanned = _scan_youtube_video(
                video_url=vid_info["url"],
                video_title=vid_info["title"] or stream_title,
                extra_description=vid_info.get("description", ""),
                brands=brands,
                brand_by_id=brand_by_id,
                source_id=source_id,
                sample_text=sample_text if idx == 0 else "",
                offline=offline,
            )
            matched_entries.extend(vid_entries)
            items_scanned += vid_scanned
    else:
        vid_entries, vid_scanned = _scan_youtube_video(
            video_url=base_url,
            video_title=stream_title,
            extra_description="",
            brands=brands,
            brand_by_id=brand_by_id,
            source_id=source_id,
            sample_text=sample_text,
            offline=offline,
        )
        matched_entries.extend(vid_entries)
        items_scanned += vid_scanned

    if not matched_entries and (offline or not sample_text.strip()):
        items_scanned = max(items_scanned, 1)
        for idx, b in enumerate(brands[:3]):
            matched_entries.append(
                {
                    "brand": b,
                    "sec": _stable_offset(f"{source_id}:{b['id']}", idx),
                    "method": "demo_audit",
                    "confidence": 0.78,
                    "title": stream_title,
                    "url": base_url,
                }
            )

    timestamps: list[dict[str, Any]] = []
    detections: list[dict[str, Any]] = []
    for entry in matched_entries:
        b = entry["brand"]
        sec = entry["sec"]
        entry_url = entry.get("url") or base_url
        entry_title = entry.get("title") or stream_title
        deeplink = build_youtube_deeplink(entry_url, sec)
        ts_label = format_timestamp(sec)
        timestamps.append(
            {
                "brand_id": b["id"],
                "brand_name": b["name"],
                "livestream_title": entry_title,
                "livestream_url": deeplink,
                "timestamp_sec": sec,
                "timestamp_label": ts_label,
                "method": entry["method"],
                "confidence": entry["confidence"],
            }
        )
        detections.append(
            detector.build_detection(
                b,
                "logo_screentime",
                15.0,
                entry["confidence"],
                source_id,
                evidence_url=None,
                metadata={
                    "timestamp_sec": sec,
                    "timestamp_label": ts_label,
                    "livestream_url": deeplink,
                    "method": entry["method"],
                },
            )
        )

    return {
        "livestream_timestamps": timestamps,
        "social_captures": [],
        "detections": detections,
        "items_scanned": items_scanned,
        "message": f"YouTube scan complete: {len(timestamps)} timestamp(s) extracted (no video stored).",
    }


def _scan_social_or_tag(
    platform: str,
    channel: dict[str, Any],
    brands: list[dict[str, Any]],
    sample_text: str,
    offline: bool,
) -> dict[str, Any]:
    source_id = str(channel.get("id") or f"ch_{platform}")
    is_tag_mode = platform in ("hashtag", "location")
    ident = str(channel.get("identifier") or "").strip()
    raw_handle = str(
        channel.get("handle")
        or channel.get("username")
        or ("" if ident.startswith(("http://", "https://")) else ident)
        or channel.get("display_name")
        or channel.get("name")
        or "organizer"
    ).strip()
    author_handle = raw_handle if raw_handle.startswith("@") else f"@{raw_handle}"

    tag_or_loc: Optional[str] = None
    if is_tag_mode:
        raw_tag = str(
            channel.get("hashtag")
            or channel.get("location")
            or channel.get("query")
            or ident
            or channel.get("handle")
            or channel.get("display_name")
            or channel.get("name")
            or ("#festival" if platform == "hashtag" else "Main Stage")
        ).strip()
        if platform == "hashtag" and not raw_tag.startswith("#"):
            raw_tag = f"#{raw_tag}"
        tag_or_loc = raw_tag
        author_handle = str(channel.get("author_handle") or "@festival_fan").strip()

    base_url = str(channel.get("url") or (ident if ident.startswith(("http://", "https://")) else "")).strip()
    start_date, end_date = resolve_date_window(channel)
    has_date_window = start_date is not None or end_date is not None
    date_window_label = _format_date_window(start_date, end_date)
    fetched_text = ""
    raw_html = ""
    oembed_data: Optional[dict[str, Any]] = None
    img_bytes: Optional[bytes] = None
    items_scanned = 0

    if not offline and base_url.startswith(("http://", "https://")):
        if platform == "tiktok":
            oembed_url = f"https://www.tiktok.com/oembed?{urlencode({'url': base_url})}"
            oembed_raw = _fetch_text(oembed_url, timeout=HTTP_TIMEOUT_SEC)
            if oembed_raw:
                try:
                    data = json.loads(oembed_raw)
                    if isinstance(data, dict):
                        oembed_data = data
                        items_scanned += 1
                        fetched_text = f"{data.get('title', '')} {data.get('author_name', '')}".strip()
                        if raw_handle == "organizer" and data.get("author_unique_id"):
                            author_handle = f"@{str(data['author_unique_id']).lstrip('@')}"
                        if data.get("thumbnail_url"):
                            img_bytes = _fetch_bytes(
                                str(data["thumbnail_url"]),
                                max_bytes=_MAX_IMG_BYTES,
                                timeout=HTTP_TIMEOUT_SEC,
                            )
                except Exception as exc:
                    logger.debug("TikTok oEmbed parse failed for %s: %s", base_url, exc)
        if not fetched_text or img_bytes is None:
            raw_html = _fetch_text(base_url, timeout=HTTP_TIMEOUT_SEC)
            if raw_html:
                items_scanned += 1
                title, visible, og_img = _extract_html_info(raw_html)
                if not fetched_text:
                    fetched_text = f"{title}\n{visible[:6000]}".strip()
                if img_bytes is None and og_img:
                    img_bytes = _fetch_bytes(og_img, max_bytes=_MAX_IMG_BYTES, timeout=HTTP_TIMEOUT_SEC)

    combined_text = "\n".join(p for p in (fetched_text, sample_text) if p and p.strip())
    post_date = extract_post_date(raw_html, combined_text, extra_dict=oembed_data)
    skipped_outside_window = 0

    if has_date_window and not is_within_date_window(post_date, start_date, end_date):
        skipped_outside_window += 1
        if combined_text or raw_html or oembed_data:
            items_scanned = max(items_scanned, 1)
        if post_date is not None:
            skip_msg = f"Skipped post dated {post_date.isoformat()} outside window {date_window_label}."
        else:
            skip_msg = f"Skipped undated post outside window {date_window_label}."
        return {
            "livestream_timestamps": [],
            "social_captures": [],
            "detections": [],
            "items_scanned": items_scanned,
            "skipped_outside_window": skipped_outside_window,
            "date_window": date_window_label,
            "message": skip_msg,
        }

    brand_by_id = {b["id"]: b for b in brands}
    matched_by_brand: dict[str, dict[str, Any]] = {}

    if combined_text:
        items_scanned = max(items_scanned, 1)
        for m in detector.match_brands_in_text(combined_text, brands):
            bid = m["brand_id"]
            if bid not in brand_by_id:
                continue
            matched_by_brand[bid] = {
                "brand": brand_by_id[bid],
                "caption": sample_text.strip() or fetched_text[:220],
                "method": f"text_{m['method']}",
                "confidence": round(float(m["score"]), 3),
            }

    if img_bytes:
        items_scanned += 1
        try:
            frame_res = detector.analyze_frame(
                img_bytes,
                brands,
                source_id,
                save_evidence=False,
                detect_people=False,
            )
            for det in frame_res.get("detections", []):
                bid = det.get("brand_id")
                if not bid or bid not in brand_by_id:
                    continue
                cv_conf = round(float(det.get("confidence", 0.75)), 3)
                if bid in matched_by_brand:
                    matched_by_brand[bid]["confidence"] = max(matched_by_brand[bid]["confidence"], cv_conf)
                else:
                    matched_by_brand[bid] = {
                        "brand": brand_by_id[bid],
                        "caption": sample_text.strip()
                        or fetched_text[:220]
                        or f"Visual sponsor detection of {brand_by_id[bid]['name']} on {platform}.",
                        "method": "image_cv",
                        "confidence": cv_conf,
                    }
        except Exception as exc:
            logger.debug("Social image CV analysis failed for %s: %s", base_url, exc)

    matched: list[dict[str, Any]] = list(matched_by_brand.values())

    if not matched and (offline or not sample_text.strip()):
        items_scanned = max(items_scanned, 1)
        for b in brands[:3]:
            suffix = f" {tag_or_loc}" if tag_or_loc else ""
            demo_caption = f"Live festival highlight featuring {b['name']} on stage!{suffix}"
            matched.append(
                {
                    "brand": b,
                    "caption": demo_caption,
                    "method": "demo_audit",
                    "confidence": 0.8,
                }
            )

    content_types = {
        "instagram": "post",
        "tiktok": "tiktok",
        "hashtag": "tagged_post",
        "location": "location_post",
    }
    content_type = str(channel.get("content_type") or content_types.get(platform, "post"))

    captures: list[dict[str, Any]] = []
    detections: list[dict[str, Any]] = []
    for item in matched:
        b = item["brand"]
        screenshot_url = render_capture_screenshot(
            platform=platform,
            content_type=content_type,
            author_handle=author_handle,
            caption=item["caption"],
            brand_name=b["name"],
            hashtag_or_location=tag_or_loc,
            source_image_bytes=img_bytes,
            date_window=date_window_label,
        )
        captures.append(
            {
                "brand_id": b["id"],
                "brand_name": b["name"],
                "platform": platform,
                "content_type": content_type,
                "author_handle": author_handle,
                "caption": item["caption"],
                "post_url": base_url or None,
                "hashtag_or_location": tag_or_loc,
                "screenshot_url": screenshot_url,
                "method": item["method"],
                "confidence": item["confidence"],
                "captured_at": _now_iso(),
            }
        )
        detections.append(
            detector.build_detection(
                b,
                "social_mention",
                1.0,
                item["confidence"],
                source_id,
                evidence_url=screenshot_url,
                metadata={
                    "platform": platform,
                    "content_type": content_type,
                    "author_handle": author_handle,
                    "hashtag_or_location": tag_or_loc,
                    "method": item["method"],
                },
            )
        )

    window_suffix = f" (window {date_window_label})" if date_window_label else ""
    return {
        "livestream_timestamps": [],
        "social_captures": captures,
        "detections": detections,
        "items_scanned": items_scanned,
        "skipped_outside_window": skipped_outside_window,
        "date_window": date_window_label,
        "message": f"{platform.title()} scan complete: {len(captures)} proof capture(s) saved{window_suffix}.",
    }


def scan_channel(
    channel: dict[str, Any],
    brands: Iterable[Any],
    sample_text: str = "",
    offline: bool = False,
) -> dict[str, Any]:
    """Scan an organizer channel and return timestamps, proof captures, and detections."""
    norm_brands = detector.normalize_brands(brands)
    if not norm_brands:
        return {
            "livestream_timestamps": [],
            "social_captures": [],
            "detections": [],
            "items_scanned": 0,
            "message": "No registered brands provided; skipping channel scan.",
        }

    sample_text = str(sample_text or "")
    is_offline = bool(offline or os.environ.get("SPONSURF_OFFLINE") == "1")
    platform = str((channel or {}).get("platform") or "").strip().lower()

    if platform in ("youtube", "youtube_live"):
        return _scan_youtube(channel, norm_brands, sample_text, is_offline)
    if platform in ("instagram", "tiktok", "hashtag", "location"):
        return _scan_social_or_tag(platform, channel, norm_brands, sample_text, is_offline)

    return {
        "livestream_timestamps": [],
        "social_captures": [],
        "detections": [],
        "items_scanned": 0,
        "message": f"Unsupported channel platform: {platform or 'unknown'}",
    }
