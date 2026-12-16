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
from email.utils import parsedate_to_datetime
from pathlib import Path
from typing import Any, Iterable, Optional
from urllib.error import HTTPError, URLError
from urllib.parse import parse_qsl, quote, urlencode, urlsplit, urlunsplit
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
_MAX_CAPTION_BYTES = 1_048_576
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

_MAX_FEED_VIDEOS = 6
_MAX_CAPTION_HITS_PER_BRAND = 8
_CAPTION_DEDUP_WINDOW_SEC = 15
DEFAULT_APIFY_PROXY_URL = "https://sponsurf-apify-proxy.stefanpoenaru111.workers.dev"


def _evidence_dir() -> Path:
    path = _database.media_dir(_database.EVIDENCE_DIR) if _database else _DEFAULT_EVIDENCE_DIR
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
    post_date: Optional[date] = None,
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
    ts_label = (
        f"Published {post_date.isoformat()}"
        if post_date is not None
        else datetime.now(timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
    )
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
            from cv_engine.privacy import blur_faces_pil
            src_img = blur_faces_pil(Image.open(io.BytesIO(source_image_bytes)).convert("RGB"))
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


def _parse_rss_pubdate(pub_raw: str) -> Optional[date]:
    raw = (pub_raw or "").strip()
    if not raw:
        return None
    try:
        return parsedate_to_datetime(raw).date()
    except (TypeError, ValueError, IndexError):
        return parse_iso_date(raw)


def _fetch_google_news_rss(query: str, limit: int = 8) -> list[dict[str, Any]]:
    """Query Google News public RSS search and return parsed items without API keys."""
    q = (query or "").strip()
    if not q or limit <= 0:
        return []
    rss_url = f"https://news.google.com/rss/search?{urlencode({'q': q})}&hl=en-US&gl=US&ceid=US:en"
    xml_text = _fetch_text(rss_url, timeout=4.5, max_bytes=_MAX_HTML_BYTES)
    if not xml_text:
        return []
    try:
        root = ET.fromstring(xml_text)
    except Exception as exc:
        logger.debug("Google News RSS XML parse failed for %r: %s", q, exc)
        return []

    results: list[dict[str, Any]] = []
    seen_links: set[str] = set()
    try:
        for item in root.findall(".//item"):
            title = html.unescape((item.findtext("title") or "").strip())
            link = (item.findtext("link") or "").strip()
            raw_desc = (item.findtext("description") or "").strip()
            desc_stripped = re.sub(r"<[^>]+>", " ", html.unescape(raw_desc))
            description = re.sub(r"\s+", " ", html.unescape(desc_stripped)).strip()
            source = html.unescape((item.findtext("source") or "").strip())
            pub_date = _parse_rss_pubdate(item.findtext("pubDate") or "")
            if not link or link in seen_links:
                continue
            seen_links.add(link)
            results.append(
                {
                    "title": title,
                    "link": link,
                    "description": description,
                    "source": source,
                    "pub_date": pub_date,
                }
            )
            if len(results) >= limit:
                break
    except Exception as exc:
        logger.debug("Google News RSS item iteration failed for %r: %s", q, exc)
    return results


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


def _fetch_youtube_feed_videos(channel_id: str, limit: int = _MAX_FEED_VIDEOS) -> list[dict[str, Any]]:
    """Fetch latest videos/livestreams from YouTube's public Atom XML feed."""
    if not channel_id:
        return []
    feed_url = f"https://www.youtube.com/feeds/videos.xml?channel_id={channel_id}"
    xml_text = _fetch_text(feed_url, timeout=HTTP_TIMEOUT_SEC, max_bytes=_MAX_HTML_BYTES)
    if not xml_text:
        return []

    videos: list[dict[str, Any]] = []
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
            pub_el = entry.find(f"{atom_ns}published")
            if pub_el is None:
                pub_el = entry.find(f"{atom_ns}updated")

            title = (title_el.text or "").strip() if title_el is not None else ""
            vid = (vid_el.text or "").strip() if vid_el is not None else ""
            watch_url = (link_el.attrib.get("href") or "").strip() if link_el is not None else ""
            if not watch_url and vid:
                watch_url = f"https://www.youtube.com/watch?v={vid}"
            if not vid and watch_url:
                vid = _youtube_video_id(watch_url) or ""
            description = (desc_el.text or "").strip() if desc_el is not None else ""
            pub_raw = (pub_el.text or "").strip() if pub_el is not None else ""
            post_date = parse_iso_date(pub_raw)

            if watch_url:
                videos.append(
                    {
                        "title": title or "YouTube Video",
                        "url": watch_url,
                        "description": description,
                        "video_id": vid,
                        "published": pub_raw,
                        "post_date": post_date,
                    }
                )
            if len(videos) >= limit:
                break
    except Exception as exc:
        logger.debug("YouTube Atom entry iteration error for %s: %s", channel_id, exc)
    return videos


def _extract_youtube_watch_links(raw_html: str, limit: int = 5) -> list[dict[str, Any]]:
    """Extract unique ``/watch?v=ID`` links from YouTube channel ``/videos`` or ``/streams`` HTML."""
    if not raw_html or limit <= 0:
        return []
    videos: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for pat in (
        r"/watch\?v=([A-Za-z0-9_-]{11})",
        r'"videoId"\s*:\s*"([A-Za-z0-9_-]{11})"',
    ):
        for m in re.finditer(pat, raw_html):
            vid = m.group(1)
            if vid in seen_ids:
                continue
            seen_ids.add(vid)
            videos.append(
                {
                    "title": "YouTube Video",
                    "url": f"https://www.youtube.com/watch?v={vid}",
                    "description": "",
                    "video_id": vid,
                    "published": "",
                    "post_date": None,
                }
            )
            if len(videos) >= limit:
                return videos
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


def _fetch_youtube_innertube_player(video_id: str) -> Optional[dict[str, Any]]:
    """Fetch player metadata and caption tracks via YouTube's Android Innertube player endpoint."""
    vid = str(video_id or "").strip()
    if not vid:
        return None
    body = json.dumps(
        {
            "context": {"client": {"clientName": "ANDROID", "clientVersion": "20.10.38"}},
            "videoId": vid,
        }
    ).encode("utf-8")
    req = Request(
        "https://www.youtube.com/youtubei/v1/player",
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "User-Agent": "com.google.android.youtube/20.10.38 (Linux; U; Android 14)",
        },
    )
    try:
        with urlopen(req, timeout=6.0) as resp:
            raw = resp.read(_MAX_YT_HTML_BYTES)
        data = json.loads(raw.decode("utf-8", errors="replace"))
        return data if isinstance(data, dict) else None
    except (HTTPError, URLError, TimeoutError, OSError, ValueError) as exc:
        logger.debug("Innertube player fetch failed for %s: %s", vid, exc)
        return None
    except Exception as exc:
        logger.debug("Innertube player unexpected error for %s: %s", vid, exc)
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
    caption_brands: set[str] = set()
    text_brands: set[str] = set()
    visual_brands: set[str] = set()
    items_scanned = 0
    title = video_title
    fetched_text_parts: list[str] = []
    if extra_description:
        fetched_text_parts.append(extra_description)

    raw_html = ""
    og_img: Optional[str] = None
    vid = _youtube_video_id(video_url)
    caption_payload = ""

    if not offline and vid:
        innertube_resp = _fetch_youtube_innertube_player(vid)
        if innertube_resp:
            it_details = innertube_resp.get("videoDetails") or {}
            if isinstance(it_details, dict):
                it_title = str(it_details.get("title") or "").strip()
                if it_title:
                    if not title or title == "Festival Livestream" or title == "YouTube Video":
                        title = it_title
                    fetched_text_parts.append(it_title)
                it_desc = str(it_details.get("shortDescription") or "").strip()
                if it_desc:
                    fetched_text_parts.append(it_desc)

            it_caption_url = _select_caption_track_url(innertube_resp)
            if it_caption_url:
                caption_payload = _fetch_text(
                    it_caption_url,
                    timeout=HTTP_TIMEOUT_SEC,
                    max_bytes=_MAX_CAPTION_BYTES,
                )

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

                if not caption_payload:
                    caption_url = _select_caption_track_url(player_resp)
                    if caption_url:
                        caption_payload = _fetch_text(
                            caption_url,
                            timeout=HTTP_TIMEOUT_SEC,
                            max_bytes=_MAX_CAPTION_BYTES,
                        )

            if visible_text:
                fetched_text_parts.append(visible_text[:8000])

    if caption_payload:
        items_scanned += 1
        segments = _parse_caption_segments(caption_payload)
        caption_counts: dict[str, int] = {}
        last_sec_by_brand: dict[str, int] = {}
        for idx, (seg_sec, seg_text) in enumerate(segments):
            window_candidates: list[str] = [seg_text]
            if idx + 1 < len(segments):
                next_sec, next_text = segments[idx + 1]
                if abs(next_sec - seg_sec) <= 6 and next_text:
                    window_candidates.append(f"{seg_text} {next_text}".strip())
            for window_text in window_candidates:
                for m in detector.match_brands_in_text(window_text, brands):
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
                    caption_brands.add(bid)
                    entries.append(
                        {
                            "brand": brand_by_id[bid],
                            "sec": seg_sec,
                            "method": "youtube_captions",
                            "confidence": round(float(m["score"]), 3),
                            "title": title,
                            "url": video_url,
                            "quote": window_text[:180],
                        }
                    )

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
            text_brands.add(bid)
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
            if bid in caption_brands or bid in text_brands or bid not in brand_by_id:
                continue
            sec = _extract_timestamp_for_term(
                combined_text,
                m["term"],
                _stable_offset(f"{source_id}:{bid}", len(entries)),
            )
            text_brands.add(bid)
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
                if not bid or bid not in brand_by_id or bid in visual_brands:
                    continue
                visual_brands.add(bid)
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

    start_date, end_date = resolve_date_window(channel)
    has_date_window = start_date is not None or end_date is not None
    date_window_label = _format_date_window(start_date, end_date)
    skipped_outside_window = 0

    brand_by_id = {b["id"]: b for b in brands}
    matched_entries: list[dict[str, Any]] = []
    items_scanned = 0

    discovered_videos: list[dict[str, Any]] = []
    if not offline and base_url.startswith(("http://", "https://")) and not _youtube_video_id(base_url):
        channel_base = re.sub(r"/(?:videos|streams|live|featured|shorts)$", "", base_url.rstrip("/"))
        seen_vids: set[str] = set()
        channel_id = _extract_youtube_channel_id("", base_url)
        if not channel_id:
            channel_html = _fetch_text(base_url, timeout=HTTP_TIMEOUT_SEC, max_bytes=_MAX_YT_HTML_BYTES)
            if channel_html:
                items_scanned += 1
                channel_id = _extract_youtube_channel_id(channel_html, base_url)
        if channel_id:
            for vid_item in _fetch_youtube_feed_videos(channel_id, limit=_MAX_FEED_VIDEOS):
                vid = vid_item.get("video_id") or _youtube_video_id(vid_item.get("url", "")) or ""
                if vid and vid not in seen_vids:
                    seen_vids.add(vid)
                    discovered_videos.append(vid_item)

        tabs_to_check = ["streams", "live"]
        if not discovered_videos:
            tabs_to_check.append("videos")
        for tab in tabs_to_check:
            if len(discovered_videos) >= 8:
                break
            tab_url = f"{channel_base}/{tab}"
            tab_html = _fetch_text(tab_url, timeout=HTTP_TIMEOUT_SEC, max_bytes=_MAX_YT_HTML_BYTES)
            if tab_html:
                items_scanned += 1
                for vid_item in _extract_youtube_watch_links(tab_html, limit=8):
                    vid = vid_item.get("video_id") or ""
                    if vid and vid not in seen_vids:
                        seen_vids.add(vid)
                        discovered_videos.append(vid_item)
                        if len(discovered_videos) >= 8:
                            break

    if discovered_videos:
        for idx, vid_info in enumerate(discovered_videos):
            vid_date = vid_info.get("post_date")
            if has_date_window and not is_within_date_window(vid_date, start_date, end_date):
                skipped_outside_window += 1
                items_scanned += 1
                continue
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

    if not matched_entries and offline and not sample_text.strip():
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
        ts_entry: dict[str, Any] = {
            "brand_id": b["id"],
            "brand_name": b["name"],
            "livestream_title": entry_title,
            "livestream_url": deeplink,
            "timestamp_sec": sec,
            "timestamp_label": ts_label,
            "method": entry["method"],
            "confidence": entry["confidence"],
        }
        if entry.get("quote"):
            ts_entry["quote"] = entry["quote"]
        timestamps.append(ts_entry)

        is_caption = entry["method"] == "youtube_captions"
        det_kind = "audio_shoutout" if is_caption else "logo_screentime"
        det_val = 1.0 if is_caption else 15.0
        det_meta: dict[str, Any] = {
            "timestamp_sec": sec,
            "timestamp_label": ts_label,
            "livestream_url": deeplink,
            "livestream_title": entry_title,
            "method": entry["method"],
        }
        if entry.get("quote"):
            det_meta["quote"] = entry["quote"]
        detections.append(
            detector.build_detection(
                b,
                det_kind,
                det_val,
                entry["confidence"],
                source_id,
                evidence_url=None,
                metadata=det_meta,
            )
        )

    if timestamps:
        msg = f"YouTube scan complete: {len(timestamps)} timestamp(s) extracted (no video stored)."
    elif skipped_outside_window > 0 and not offline:
        msg = (
            f"YouTube scan complete: 0 timestamp(s) extracted across {items_scanned} item(s) "
            f"({skipped_outside_window} skipped outside window {date_window_label})."
        )
    else:
        msg = f"YouTube scan complete: 0 timestamp(s) extracted across {items_scanned} item(s) (no video stored)."

    return {
        "livestream_timestamps": timestamps,
        "social_captures": [],
        "detections": detections,
        "items_scanned": items_scanned,
        "skipped_outside_window": skipped_outside_window,
        "date_window": date_window_label,
        "message": msg,
    }


_MAX_SOCIAL_CANDIDATES = 16
_APIFY_ENV_PATH = Path(__file__).resolve().parent.parent / ".env"


def _read_backend_env_file() -> dict[str, str]:
    """Parse ``backend/.env`` with a simple ``KEY=VALUE`` line parser."""
    if not _APIFY_ENV_PATH.is_file():
        return {}
    parsed: dict[str, str] = {}
    try:
        content = _APIFY_ENV_PATH.read_text(encoding="utf-8", errors="replace")
    except OSError:
        return {}
    for raw_line in content.splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("export "):
            line = line[len("export "):].strip()
        if "=" not in line:
            continue
        key, _, val = line.partition("=")
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
            val = val[1:-1]
        if key:
            parsed[key] = val
    return parsed


def _resolve_apify_config(channel: Optional[dict[str, Any]] = None) -> tuple[str, str]:
    """Resolve ``(token, proxy_url)`` from channel dict, environment, ``backend/.env``, or default proxy."""
    ch = channel if isinstance(channel, dict) else {}
    from services.tenancy import tenant
    if tenant.get() != "default":
        proxy = str(ch.get("_apify_proxy_url") or "").strip()
        return str(ch.get("_apify_token") or "").strip(), "" if proxy == "__disabled__" else proxy
    env_file = _read_backend_env_file()

    token = str(
        ch.get("_apify_token")
        or os.environ.get("APIFY_API_TOKEN")
        or env_file.get("APIFY_API_TOKEN")
        or ""
    ).strip()

    ch_proxy = str(ch.get("_apify_proxy_url") or "").strip()
    if ch_proxy == "__disabled__":
        return token, ""

    proxy_url = str(
        ch_proxy
        or os.environ.get("SPONSURF_APIFY_PROXY_URL")
        or env_file.get("SPONSURF_APIFY_PROXY_URL")
        or ""
    ).strip()

    env_proxy_disabled = (
        "SPONSURF_APIFY_PROXY_URL" in os.environ
        and not os.environ["SPONSURF_APIFY_PROXY_URL"].strip()
    )
    if not proxy_url and not token and not env_proxy_disabled:
        proxy_url = DEFAULT_APIFY_PROXY_URL

    return token, proxy_url


def get_apify_status(channel: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    """Return Apify configuration status without exposing any secret token."""
    ch = channel if isinstance(channel, dict) else {}
    token, proxy_url = _resolve_apify_config(ch)
    if proxy_url:
        source = "proxy"
    elif str(ch.get("_apify_token") or "").strip():
        source = "saved"
    elif str(os.environ.get("APIFY_API_TOKEN") or "").strip():
        source = "env"
    elif token:
        source = "saved"
    else:
        source = "none"
    return {
        "apify_configured": bool(token or proxy_url),
        "apify_source": source,
    }


def _call_apify_actor(
    actor_id: str,
    actor_input: dict[str, Any],
    token: str = "",
    proxy_url: str = "",
    timeout_sec: float = 45.0,
) -> list[dict[str, Any]]:
    """Run an Apify actor synchronously via proxy or REST API, returning dataset items."""
    clean_proxy = str(proxy_url or "").strip()
    clean_token = str(token or "").strip()
    if clean_proxy:
        target_url = clean_proxy
        payload: dict[str, Any] = {"actor_id": actor_id, "input": actor_input}
    elif clean_token:
        safe_actor = quote(str(actor_id).strip(), safe="~")
        safe_token = quote(clean_token, safe="")
        target_url = (
            f"https://api.apify.com/v2/acts/{safe_actor}"
            f"/run-sync-get-dataset-items?token={safe_token}&timeout=40"
        )
        payload = actor_input
    else:
        return []

    body = json.dumps(payload).encode("utf-8")
    req = Request(
        target_url,
        data=body,
        method="POST",
        headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": _USER_AGENT,
        },
    )
    try:
        with urlopen(req, timeout=timeout_sec) as resp:
            raw = resp.read(10_485_760)
        data = json.loads(raw.decode("utf-8", errors="replace"))
    except HTTPError as exc:
        logger.debug("Apify actor %s HTTP error: %s", actor_id, exc.code)
        return []
    except Exception as exc:
        logger.debug("Apify actor %s failed: %s", actor_id, type(exc).__name__)
        return []

    if isinstance(data, list):
        return [item for item in data if isinstance(item, dict)]
    if isinstance(data, dict) and isinstance(data.get("items"), list):
        return [item for item in data["items"] if isinstance(item, dict)]
    return []


def _normalize_apify_instagram_item(
    item: dict[str, Any],
    default_author_handle: str,
    tag_or_loc: Optional[str] = None,
) -> dict[str, Any]:
    """Normalize an Apify Instagram scraper item into a candidate post dict."""
    item_url = str(item.get("url") or "").strip()
    short_code = str(item.get("shortCode") or item.get("shortcode") or "").strip()
    if not item_url and short_code:
        item_url = f"https://www.instagram.com/p/{short_code}/"

    cap_parts: list[str] = []
    base_cap = str(item.get("caption") or "").strip()
    if base_cap:
        cap_parts.append(base_cap)
    hashtags_raw = item.get("hashtags")
    if isinstance(hashtags_raw, list):
        tags_str = " ".join(
            f"#{str(h).strip().lstrip('#')}" for h in hashtags_raw if str(h or "").strip()
        )
        if tags_str:
            cap_parts.append(tags_str)
    elif isinstance(hashtags_raw, str) and hashtags_raw.strip():
        cap_parts.append(hashtags_raw.strip())
    loc_name = str(item.get("locationName") or "").strip()
    if loc_name:
        cap_parts.append(loc_name)
    full_caption = "\n".join(cap_parts).strip()

    ts_raw = item.get("timestamp")
    post_date = (
        parse_iso_date(ts_raw)
        or _parse_epoch_date(ts_raw)
        or extract_post_date("", full_caption, extra_dict=item)
    )

    product_type = str(item.get("productType") or "").strip().lower()
    item_type = str(item.get("type") or "").strip()
    if product_type == "clips" or "/reel/" in item_url.lower():
        content_type = "reel"
    elif item_type == "Video":
        content_type = "video"
    else:
        content_type = "post"

    owner = str(item.get("ownerUsername") or "").strip().lstrip("@")
    cand_author = f"@{owner}" if owner else default_author_handle

    img_url = str(item.get("displayUrl") or "").strip() or None
    if not img_url and isinstance(item.get("images"), list) and item["images"]:
        first_img = item["images"][0]
        if isinstance(first_img, str) and first_img.strip():
            img_url = first_img.strip()
        elif isinstance(first_img, dict) and first_img.get("url"):
            img_url = str(first_img["url"]).strip() or None

    return {
        "url": item_url,
        "caption": full_caption,
        "author_handle": cand_author,
        "content_type": content_type,
        "post_date": post_date,
        "raw_html": "",
        "img_url": img_url,
        "img_bytes": None,
        "extra_dict": item,
        "hashtag_or_location": tag_or_loc,
    }


def _normalize_apify_tiktok_item(
    item: dict[str, Any],
    default_author_handle: str,
    tag_or_loc: Optional[str] = None,
) -> dict[str, Any]:
    """Normalize an Apify TikTok scraper item into a candidate post dict."""
    item_url = str(item.get("webVideoUrl") or item.get("url") or "").strip()
    caption = str(item.get("text") or item.get("desc") or "").strip()
    post_date = (
        parse_iso_date(item.get("createTimeISO"))
        or _parse_epoch_date(item.get("createTime"))
        or extract_post_date("", caption, extra_dict=item)
    )

    author_meta = item.get("authorMeta") if isinstance(item.get("authorMeta"), dict) else {}
    tt_name = str(author_meta.get("name") or author_meta.get("nickName") or "").strip().lstrip("@")
    cand_author = f"@{tt_name}" if tt_name else default_author_handle

    video_meta = item.get("videoMeta") if isinstance(item.get("videoMeta"), dict) else {}
    img_url = str(video_meta.get("coverUrl") or "").strip() or None
    if not img_url and isinstance(item.get("covers"), list) and item["covers"]:
        first_cover = str(item["covers"][0] or "").strip()
        if first_cover:
            img_url = first_cover

    return {
        "url": item_url,
        "caption": caption,
        "author_handle": cand_author,
        "content_type": "tiktok",
        "post_date": post_date,
        "raw_html": "",
        "img_url": img_url,
        "img_bytes": None,
        "extra_dict": item,
        "hashtag_or_location": tag_or_loc,
    }


def _collect_apify_candidates(
    platform: str,
    raw_handle: str,
    author_handle: str,
    tag_or_loc: Optional[str],
    start_date: Optional[date],
    end_date: Optional[date],
    token: str = "",
    proxy_url: str = "",
) -> tuple[list[dict[str, Any]], int]:
    """Collect real Instagram/TikTok/hashtag/location candidates via Apify actors."""
    candidates: list[dict[str, Any]] = []
    seen_urls: set[str] = set()

    def _add_candidate(cand: dict[str, Any]) -> None:
        if len(candidates) >= _MAX_SOCIAL_CANDIDATES:
            return
        u = str(cand.get("url") or "").strip()
        if u and u in seen_urls:
            return
        if u:
            seen_urls.add(u)
        candidates.append(cand)

    if platform == "instagram":
        clean_handle = raw_handle.lstrip("@").strip()
        if clean_handle and clean_handle != "organizer":
            ig_input: dict[str, Any] = {
                "directUrls": [f"https://www.instagram.com/{clean_handle}/"],
                "resultsType": "posts",
                "resultsLimit": 12,
            }
            if start_date is not None:
                ig_input["onlyPostsNewerThan"] = start_date.isoformat()
            for item in _call_apify_actor("apify~instagram-scraper", ig_input, token=token, proxy_url=proxy_url):
                _add_candidate(_normalize_apify_instagram_item(item, author_handle, tag_or_loc))

    elif platform == "tiktok":
        clean_handle = raw_handle.lstrip("@").strip()
        if clean_handle and clean_handle != "organizer":
            tt_input: dict[str, Any] = {
                "profiles": [clean_handle],
                "resultsPerPage": 12,
            }
            if start_date is not None:
                tt_input["oldestPostDateUnified"] = start_date.isoformat()
            for item in _call_apify_actor("clockworks~tiktok-scraper", tt_input, token=token, proxy_url=proxy_url):
                _add_candidate(_normalize_apify_tiktok_item(item, author_handle, tag_or_loc))

    elif platform == "hashtag":
        clean_tag = (tag_or_loc or raw_handle or "").lstrip("#@").strip()
        if clean_tag:
            ig_tag_input: dict[str, Any] = {"hashtags": [clean_tag], "resultsLimit": 10}
            for item in _call_apify_actor(
                "apify~instagram-hashtag-scraper", ig_tag_input, token=token, proxy_url=proxy_url
            ):
                _add_candidate(_normalize_apify_instagram_item(item, author_handle, tag_or_loc))

            tt_tag_input: dict[str, Any] = {"hashtags": [clean_tag], "resultsPerPage": 6}
            for item in _call_apify_actor("clockworks~tiktok-scraper", tt_tag_input, token=token, proxy_url=proxy_url):
                _add_candidate(_normalize_apify_tiktok_item(item, author_handle, tag_or_loc))

    elif platform == "location":
        location_str = (tag_or_loc or raw_handle or "").strip()
        if location_str:
            loc_input: dict[str, Any] = {
                "search": location_str,
                "searchType": "place",
                "searchLimit": 3,
                "resultsType": "posts",
                "resultsLimit": 12,
            }
            for item in _call_apify_actor("apify~instagram-scraper", loc_input, token=token, proxy_url=proxy_url):
                _add_candidate(_normalize_apify_instagram_item(item, author_handle, tag_or_loc))

    downloaded = 0
    for cand in candidates:
        if downloaded >= 10:
            break
        img_url = cand.get("img_url")
        if img_url and cand.get("img_bytes") is None:
            raw_img = _fetch_bytes(str(img_url), max_bytes=_MAX_IMG_BYTES, timeout=4.0)
            if raw_img:
                cand["img_bytes"] = raw_img
                downloaded += 1

    return candidates, len(candidates)


def _is_direct_post_url(platform: str, url: str) -> bool:
    if not url or not url.startswith(("http://", "https://")):
        return False
    parts = urlsplit(url)
    path = parts.path.lower()
    netloc = parts.netloc.lower()
    if platform == "instagram":
        return any(seg in path for seg in ("/p/", "/reel/", "/reels/", "/tv/", "/stories/"))
    if platform == "tiktok":
        return "/video/" in path or "/t/" in path or "vm.tiktok.com" in netloc or "vt.tiktok.com" in netloc
    return True


def _fetch_tiktok_oembed(url: str) -> Optional[dict[str, Any]]:
    if not url or not url.startswith(("http://", "https://")):
        return None
    oembed_url = f"https://www.tiktok.com/oembed?{urlencode({'url': url})}"
    oembed_raw = _fetch_text(oembed_url, timeout=HTTP_TIMEOUT_SEC)
    if not oembed_raw:
        return None
    try:
        data = json.loads(oembed_raw)
        return data if isinstance(data, dict) else None
    except Exception as exc:
        logger.debug("TikTok oEmbed parse failed for %s: %s", url, exc)
        return None


def _extract_tiktok_profile_videos(profile_html: str, handle_clean: str, limit: int = 6) -> list[dict[str, Any]]:
    """Extract video items from TikTok ``__UNIVERSAL_DATA_FOR_REHYDRATION__`` or ``SIGI_STATE`` JSON."""
    if not profile_html or limit <= 0:
        return []
    candidates: list[dict[str, Any]] = []
    seen_ids: set[str] = set()

    for script_id in ("__UNIVERSAL_DATA_FOR_REHYDRATION__", "SIGI_STATE"):
        m = re.search(
            rf'<script[^>]+id=["\']{re.escape(script_id)}["\'][^>]*>(.*?)</script>',
            profile_html,
            re.I | re.S,
        )
        if not m:
            continue
        try:
            payload = json.loads(m.group(1).strip())
        except Exception:
            continue

        # Walk JSON recursively for video item dicts containing desc + (video or createTime)
        stack: list[Any] = [payload]
        visited = 0
        while stack and visited < 5000 and len(candidates) < limit:
            node = stack.pop()
            visited += 1
            if isinstance(node, dict):
                vid_id = str(node.get("id") or "").strip()
                desc = node.get("desc")
                if vid_id and isinstance(desc, str) and ("video" in node or "createTime" in node):
                    if vid_id not in seen_ids:
                        seen_ids.add(vid_id)
                        video_obj = node.get("video") if isinstance(node.get("video"), dict) else {}
                        cover = str(
                            video_obj.get("cover")
                            or video_obj.get("originCover")
                            or video_obj.get("dynamicCover")
                            or ""
                        ).strip() or None
                        post_date = _parse_epoch_date(node.get("createTime"))
                        candidates.append(
                            {
                                "url": f"https://www.tiktok.com/@{handle_clean}/video/{vid_id}",
                                "caption": desc.strip(),
                                "author_handle": f"@{handle_clean}",
                                "content_type": "tiktok",
                                "post_date": post_date,
                                "raw_html": "",
                                "img_url": cover,
                                "img_bytes": None,
                                "extra_dict": node,
                            }
                        )
                        continue
                for v in node.values():
                    if isinstance(v, (dict, list)):
                        stack.append(v)
            elif isinstance(node, list):
                for item in node:
                    if isinstance(item, (dict, list)):
                        stack.append(item)
        if candidates:
            break
    return candidates


def _extract_instagram_embed_info(embed_html: str) -> tuple[str, Optional[str], Optional[str]]:
    """Extract ``(caption_text, username, media_img_url)`` from Instagram ``/embed/captioned/`` HTML."""
    if not embed_html:
        return "", None, None

    username: Optional[str] = None
    user_match = re.search(
        r'class=["\'][^"\']*CaptionUsername[^"\']*["\'][^>]*>(.*?)</',
        embed_html,
        re.I | re.S,
    )
    if user_match:
        uname = re.sub(r"<[^>]+>", "", html.unescape(user_match.group(1))).strip().lstrip("@")
        if uname:
            username = f"@{uname}"

    cap_parts: list[str] = []
    cap_match = re.search(
        r'<div[^>]+class=["\'][^"\']*\bCaption\b[^"\']*["\'][^>]*>(.*?)(?:<div[^>]+class=["\'][^"\']*CaptionComments|</div>)',
        embed_html,
        re.I | re.S,
    )
    if cap_match:
        cap_clean = re.sub(r"<[^>]+>", " ", cap_match.group(1))
        cap_clean = re.sub(r"\s+", " ", html.unescape(cap_clean)).strip()
        if cap_clean:
            cap_parts.append(cap_clean)

    og_desc = _extract_meta_content(embed_html, "property", "og:description")
    if og_desc and og_desc not in " ".join(cap_parts):
        cap_parts.append(og_desc)

    img_url: Optional[str] = None
    for pat in (
        r'<img[^>]+class=["\'][^"\']*EmbeddedMediaImage[^"\']*["\'][^>]+src=["\']([^"\']+)["\']',
        r'<img[^>]+src=["\']([^"\']+)["\'][^>]+class=["\'][^"\']*EmbeddedMediaImage[^"\']*["\']',
    ):
        m_img = re.search(pat, embed_html, re.I)
        if m_img:
            candidate_img = html.unescape(m_img.group(1).strip())
            if candidate_img.startswith(("http://", "https://")):
                img_url = candidate_img
                break
    if not img_url:
        img_url = _extract_meta_content(embed_html, "property", "og:image")

    return "\n".join(p for p in cap_parts if p).strip(), username, img_url


def _inspect_direct_url(
    platform: str,
    url: str,
    default_handle: str,
    default_content_type: str,
    timeout: float = HTTP_TIMEOUT_SEC,
) -> tuple[dict[str, Any], int]:
    """Fetch oEmbed, Instagram public embed, and/or HTML OpenGraph metadata for a single post/video URL."""
    fetched_text = ""
    raw_html = ""
    embed_html = ""
    oembed_data: Optional[dict[str, Any]] = None
    img_url: Optional[str] = None
    author_handle = default_handle
    content_type = default_content_type
    items_scanned = 0

    is_tiktok = platform == "tiktok" or "tiktok.com" in url.lower()
    if is_tiktok:
        data = _fetch_tiktok_oembed(url)
        if data:
            oembed_data = data
            items_scanned += 1
            fetched_text = f"{data.get('title', '')} {data.get('author_name', '')}".strip()
            if data.get("author_unique_id"):
                author_handle = f"@{str(data['author_unique_id']).lstrip('@')}"
            if data.get("thumbnail_url"):
                img_url = str(data["thumbnail_url"]).strip() or None

    ig_match = re.search(r"instagram\.com/(p|reel|tv)/([A-Za-z0-9_-]+)", url, re.I)
    if ig_match:
        kind, code = ig_match.group(1).lower(), ig_match.group(2)
        embed_url = f"https://www.instagram.com/{kind}/{code}/embed/captioned/"
        embed_html = _fetch_text(embed_url, timeout=timeout)
        if embed_html:
            items_scanned += 1
            emb_cap, emb_user, emb_img = _extract_instagram_embed_info(embed_html)
            if emb_user and author_handle == default_handle:
                author_handle = emb_user
            if emb_cap:
                fetched_text = f"{fetched_text}\n{emb_cap}".strip() if fetched_text else emb_cap
            if emb_img and not img_url:
                img_url = emb_img

    if not fetched_text or not img_url or not raw_html:
        raw_html = _fetch_text(url, timeout=timeout)
        if raw_html:
            items_scanned += 1
            title, visible, og_img = _extract_html_info(raw_html)
            if not fetched_text:
                fetched_text = f"{title}\n{visible[:6000]}".strip()
            if not img_url and og_img:
                img_url = og_img

    if "/reel/" in url.lower() or (ig_match and ig_match.group(1).lower() == "reel"):
        content_type = "reel"
    elif is_tiktok:
        content_type = "tiktok"

    post_date = extract_post_date(raw_html, fetched_text, extra_dict=oembed_data)
    if post_date is None and embed_html:
        post_date = extract_post_date(embed_html, fetched_text)
    return (
        {
            "url": url,
            "caption": fetched_text,
            "author_handle": author_handle,
            "content_type": content_type,
            "post_date": post_date,
            "raw_html": raw_html or embed_html,
            "img_url": img_url,
            "img_bytes": None,
            "extra_dict": oembed_data,
        },
        items_scanned,
    )


def _collect_rss_candidates(
    target: str,
    brands: Optional[list[dict[str, Any]]],
    default_handle: str,
    default_content_type: str,
    start_date: Optional[date],
    end_date: Optional[date],
    seen_urls: set[str],
    max_total: int = _MAX_SOCIAL_CANDIDATES,
) -> tuple[list[dict[str, Any]], int]:
    """Query Google News RSS per brand for ``target`` without ``site:``/``#`` noise."""
    clean_target = (target or "").lstrip("@#").replace("#", "").strip()
    if not clean_target or not brands or max_total <= 0:
        return [], 0

    fallback_target: Optional[str] = None
    if " " not in clean_target and clean_target.lower().endswith("festival") and len(clean_target) > len("festival"):
        candidate_fb = clean_target[: -len("festival")].strip("_- ")
        if candidate_fb:
            fallback_target = candidate_fb

    date_terms: list[str] = []
    if start_date is not None:
        date_terms.append(f"after:{start_date.isoformat()}")
    if end_date is not None:
        date_terms.append(f"before:{end_date.isoformat()}")
    date_suffix = (" " + " ".join(date_terms)) if date_terms else ""

    collected: list[dict[str, Any]] = []
    items_scanned = 0

    for brand in brands[:4]:
        if len(collected) >= max_total:
            break
        brand_name = str(brand.get("name") or "").strip()
        if not brand_name:
            continue

        query = f'"{clean_target}" "{brand_name}"{date_suffix}'
        rss_items = _fetch_google_news_rss(query, limit=4)
        if not rss_items and fallback_target:
            fb_query = f'"{fallback_target}" "{brand_name}"{date_suffix}'
            rss_items = _fetch_google_news_rss(fb_query, limit=4)
        if rss_items:
            items_scanned += 1

        for item in rss_items:
            if len(collected) >= max_total:
                break
            link = str(item.get("link") or "").strip()
            if not link or link in seen_urls:
                continue
            seen_urls.add(link)

            title = str(item.get("title") or "").strip()
            desc = str(item.get("description") or "").strip()
            source = str(item.get("source") or "").strip()
            head = (
                f"{title} ({source})".strip()
                if (title and source and source.lower() not in title.lower())
                else (title or source)
            )
            caption = f"{head} — {desc}".strip(" —") if desc else head

            cand_handle = source or default_handle
            ctype = default_content_type
            img_url: Optional[str] = None
            extra_dict: Optional[dict[str, Any]] = (
                {"source": source, "from_rss": True} if source else {"from_rss": True}
            )
            link_lower = link.lower()
            if "tiktok.com" in link_lower:
                ctype = "tiktok"
                oembed = _fetch_tiktok_oembed(link)
                if oembed:
                    extra_dict = oembed
                    o_text = f"{oembed.get('title', '')} {oembed.get('author_name', '')}".strip()
                    if o_text:
                        caption = f"{o_text}\n{caption}".strip()
                    if oembed.get("author_unique_id"):
                        cand_handle = f"@{str(oembed['author_unique_id']).lstrip('@')}"
                    if oembed.get("thumbnail_url"):
                        img_url = str(oembed["thumbnail_url"]).strip() or None
            else:
                yt_vid = _youtube_video_id(link)
                if yt_vid:
                    ctype = "youtube"
                    img_url = f"https://i.ytimg.com/vi/{yt_vid}/hqdefault.jpg"
                elif "/reel/" in link_lower:
                    ctype = "reel"

            collected.append(
                {
                    "url": link,
                    "caption": caption,
                    "author_handle": cand_handle,
                    "content_type": ctype,
                    "post_date": item.get("pub_date"),
                    "raw_html": "",
                    "img_url": img_url,
                    "img_bytes": None,
                    "extra_dict": extra_dict,
                }
            )

    return collected, items_scanned


def _collect_social_candidates(
    platform: str,
    base_url: str,
    raw_handle: str,
    author_handle: str,
    tag_or_loc: Optional[str],
    default_content_type: str,
    brands: Optional[list[dict[str, Any]]] = None,
    start_date: Optional[date] = None,
    end_date: Optional[date] = None,
) -> tuple[list[dict[str, Any]], int]:
    """Collect up to ``_MAX_SOCIAL_CANDIDATES`` real public posts when ``offline=False``."""
    candidates: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    items_scanned = 0

    def _add_candidate(cand: dict[str, Any]) -> None:
        u = str(cand.get("url") or "").strip()
        if u and u in seen_urls:
            return
        if u:
            seen_urls.add(u)
        candidates.append(cand)

    if base_url and _is_direct_post_url(platform, base_url):
        cand, scanned = _inspect_direct_url(platform, base_url, author_handle, default_content_type)
        _add_candidate(cand)
        return candidates, scanned

    handle_clean = raw_handle.lstrip("@").strip()

    if platform == "tiktok" and handle_clean:
        profile_url = base_url or f"https://www.tiktok.com/@{handle_clean}"
        profile_html = _fetch_text(profile_url, timeout=HTTP_TIMEOUT_SEC, max_bytes=_MAX_YT_HTML_BYTES)
        if profile_html:
            items_scanned += 1
            for cand in _extract_tiktok_profile_videos(profile_html, handle_clean, limit=_MAX_SOCIAL_CANDIDATES):
                _add_candidate(cand)
        if len(candidates) < _MAX_SOCIAL_CANDIDATES:
            rss_cands, rss_scanned = _collect_rss_candidates(
                target=handle_clean,
                brands=brands,
                default_handle=author_handle,
                default_content_type="tiktok",
                start_date=start_date,
                end_date=end_date,
                seen_urls=seen_urls,
                max_total=_MAX_SOCIAL_CANDIDATES - len(candidates),
            )
            items_scanned += rss_scanned
            candidates.extend(rss_cands)
        return candidates[:_MAX_SOCIAL_CANDIDATES], items_scanned

    if platform == "instagram" and handle_clean:
        profile_url = base_url or f"https://www.instagram.com/{handle_clean}/"
        profile_html = _fetch_text(profile_url, timeout=HTTP_TIMEOUT_SEC)
        if profile_html:
            items_scanned += 1
            title, visible, og_img = _extract_html_info(profile_html)
            profile_caption = f"{title}\n{visible[:4000]}".strip()
            if profile_caption or og_img:
                _add_candidate(
                    {
                        "url": profile_url,
                        "caption": profile_caption,
                        "author_handle": f"@{handle_clean}",
                        "content_type": default_content_type,
                        "post_date": extract_post_date(profile_html, profile_caption),
                        "raw_html": profile_html,
                        "img_url": og_img,
                        "img_bytes": None,
                        "extra_dict": None,
                    }
                )
        if len(candidates) < _MAX_SOCIAL_CANDIDATES:
            rss_cands, rss_scanned = _collect_rss_candidates(
                target=handle_clean,
                brands=brands,
                default_handle=f"@{handle_clean}",
                default_content_type=default_content_type,
                start_date=start_date,
                end_date=end_date,
                seen_urls=seen_urls,
                max_total=_MAX_SOCIAL_CANDIDATES - len(candidates),
            )
            items_scanned += rss_scanned
            candidates.extend(rss_cands)
        return candidates[:_MAX_SOCIAL_CANDIDATES], items_scanned

    # Hashtag or location discovery via clean brand-targeted Google News RSS
    query_term = (tag_or_loc or raw_handle or "").strip()
    if query_term:
        rss_cands, rss_scanned = _collect_rss_candidates(
            target=query_term,
            brands=brands,
            default_handle=author_handle,
            default_content_type=default_content_type,
            start_date=start_date,
            end_date=end_date,
            seen_urls=seen_urls,
            max_total=_MAX_SOCIAL_CANDIDATES,
        )
        items_scanned += rss_scanned
        candidates.extend(rss_cands)

    return candidates[:_MAX_SOCIAL_CANDIDATES], items_scanned


def _evaluate_candidate_post(
    platform: str,
    source_id: str,
    cand: dict[str, Any],
    brands: list[dict[str, Any]],
    brand_by_id: dict[str, dict[str, Any]],
    extra_text: str,
    tag_or_loc: Optional[str],
    date_window_label: Optional[str],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], int]:
    """Run text + CV matching on a single candidate post and render proof screenshots."""
    captures: list[dict[str, Any]] = []
    detections: list[dict[str, Any]] = []
    scanned_delta = 0

    cand_caption = str(cand.get("caption") or "").strip()
    combined_text = "\n".join(p for p in (cand_caption, extra_text) if p and p.strip())
    img_bytes: Optional[bytes] = cand.get("img_bytes")
    if img_bytes is None and cand.get("img_url"):
        img_bytes = _fetch_bytes(str(cand["img_url"]), max_bytes=_MAX_IMG_BYTES, timeout=HTTP_TIMEOUT_SEC)

    matched_by_brand: dict[str, dict[str, Any]] = {}
    if combined_text:
        scanned_delta = max(scanned_delta, 1)
        for m in detector.match_brands_in_text(combined_text, brands):
            bid = m["brand_id"]
            if bid not in brand_by_id:
                continue
            matched_by_brand[bid] = {
                "brand": brand_by_id[bid],
                "caption": extra_text.strip() or cand_caption[:220],
                "method": f"text_{m['method']}",
                "confidence": round(float(m["score"]), 3),
            }

    if img_bytes:
        scanned_delta += 1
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
                        "caption": extra_text.strip()
                        or cand_caption[:220]
                        or f"Visual sponsor detection of {brand_by_id[bid]['name']} on {platform}.",
                        "method": "image_cv",
                        "confidence": cv_conf,
                    }
        except Exception as exc:
            logger.debug("Social image CV analysis failed for %s: %s", cand.get("url"), exc)

    cand_handle = str(cand.get("author_handle") or "@organizer")
    cand_type = str(cand.get("content_type") or "post")
    cand_url = str(cand.get("url") or "").strip() or None
    cand_post_date = cand.get("post_date")

    for item in matched_by_brand.values():
        b = item["brand"]
        screenshot_url = render_capture_screenshot(
            platform=platform,
            content_type=cand_type,
            author_handle=cand_handle,
            caption=item["caption"],
            brand_name=b["name"],
            hashtag_or_location=tag_or_loc,
            source_image_bytes=img_bytes,
            date_window=date_window_label,
            post_date=cand_post_date,
        )
        captures.append(
            {
                "brand_id": b["id"],
                "brand_name": b["name"],
                "platform": platform,
                "content_type": cand_type,
                "author_handle": cand_handle,
                "caption": item["caption"],
                "post_url": cand_url,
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
                    "content_type": cand_type,
                    "author_handle": cand_handle,
                    "hashtag_or_location": tag_or_loc,
                    "method": item["method"],
                },
            )
        )

    return captures, detections, scanned_delta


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
    handle_clean = raw_handle.lstrip("@").strip()
    if not base_url and not is_tag_mode and handle_clean and raw_handle != "organizer":
        if platform == "instagram":
            base_url = f"https://www.instagram.com/{handle_clean}/"
        elif platform == "tiktok":
            base_url = f"https://www.tiktok.com/@{handle_clean}"

    content_types = {
        "instagram": "post",
        "tiktok": "tiktok",
        "hashtag": "tagged_post",
        "location": "location_post",
    }
    content_type = str(channel.get("content_type") or content_types.get(platform, "post"))

    start_date, end_date = resolve_date_window(channel)
    has_date_window = start_date is not None or end_date is not None
    date_window_label = _format_date_window(start_date, end_date)
    items_scanned = 0
    skipped_outside_window = 0
    last_skipped_date: Optional[date] = None

    if offline:
        candidates = [
            {
                "url": base_url,
                "caption": "",
                "author_handle": author_handle,
                "content_type": content_type,
                "post_date": None,
                "raw_html": "",
                "img_url": None,
                "img_bytes": None,
                "extra_dict": None,
            }
        ]
    else:
        candidates = []
        is_direct = bool(base_url and _is_direct_post_url(platform, base_url))
        token, proxy_url = _resolve_apify_config(channel)
        if not is_direct and (token or proxy_url):
            candidates, items_scanned = _collect_apify_candidates(
                platform=platform,
                raw_handle=raw_handle,
                author_handle=author_handle,
                tag_or_loc=tag_or_loc,
                start_date=start_date,
                end_date=end_date,
                token=token,
                proxy_url=proxy_url,
            )
        if not candidates:
            candidates, fallback_scanned = _collect_social_candidates(
                platform=platform,
                base_url=base_url,
                raw_handle=raw_handle,
                author_handle=author_handle,
                tag_or_loc=tag_or_loc,
                default_content_type=content_type,
                brands=brands,
                start_date=start_date,
                end_date=end_date,
            )
            items_scanned += fallback_scanned
        if not candidates and sample_text.strip():
            candidates = [
                {
                    "url": base_url,
                    "caption": "",
                    "author_handle": author_handle,
                    "content_type": content_type,
                    "post_date": None,
                    "raw_html": "",
                    "img_url": None,
                    "img_bytes": None,
                    "extra_dict": None,
                }
            ]

    brand_by_id = {b["id"]: b for b in brands}
    captures: list[dict[str, Any]] = []
    detections: list[dict[str, Any]] = []

    for idx, cand in enumerate(candidates[:_MAX_SOCIAL_CANDIDATES]):
        extra_text = sample_text if idx == 0 else ""
        combined_for_date = "\n".join(
            p for p in (str(cand.get("caption") or ""), extra_text) if p and p.strip()
        )
        post_date = cand.get("post_date") or extract_post_date(
            str(cand.get("raw_html") or ""),
            combined_for_date,
            extra_dict=cand.get("extra_dict"),
        )
        if has_date_window and not is_within_date_window(post_date, start_date, end_date):
            skipped_outside_window += 1
            last_skipped_date = post_date
            if combined_for_date or cand.get("raw_html") or cand.get("extra_dict"):
                items_scanned = max(items_scanned, 1)
            continue

        cand_caps, cand_dets, scanned_delta = _evaluate_candidate_post(
            platform=platform,
            source_id=source_id,
            cand=cand,
            brands=brands,
            brand_by_id=brand_by_id,
            extra_text=extra_text,
            tag_or_loc=tag_or_loc,
            date_window_label=date_window_label,
        )
        items_scanned += scanned_delta
        captures.extend(cand_caps)
        detections.extend(cand_dets)

    if not captures and skipped_outside_window > 0 and (offline or len(candidates) <= skipped_outside_window):
        if last_skipped_date is not None:
            skip_msg = f"Skipped post dated {last_skipped_date.isoformat()} outside window {date_window_label}."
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

    if not captures and offline and skipped_outside_window == 0:
        items_scanned = max(items_scanned, 1)
        for b in brands[:3]:
            suffix = f" {tag_or_loc}" if tag_or_loc else ""
            demo_caption = f"Live festival highlight featuring {b['name']} on stage!{suffix}"
            screenshot_url = render_capture_screenshot(
                platform=platform,
                content_type=content_type,
                author_handle=author_handle,
                caption=demo_caption,
                brand_name=b["name"],
                hashtag_or_location=tag_or_loc,
                source_image_bytes=None,
                date_window=date_window_label,
            )
            captures.append(
                {
                    "brand_id": b["id"],
                    "brand_name": b["name"],
                    "platform": platform,
                    "content_type": content_type,
                    "author_handle": author_handle,
                    "caption": demo_caption,
                    "post_url": base_url or None,
                    "hashtag_or_location": tag_or_loc,
                    "screenshot_url": screenshot_url,
                    "method": "demo_audit",
                    "confidence": 0.8,
                    "captured_at": _now_iso(),
                }
            )
            detections.append(
                detector.build_detection(
                    b,
                    "social_mention",
                    1.0,
                    0.8,
                    source_id,
                    evidence_url=screenshot_url,
                    metadata={
                        "platform": platform,
                        "content_type": content_type,
                        "author_handle": author_handle,
                        "hashtag_or_location": tag_or_loc,
                        "method": "demo_audit",
                    },
                )
            )

    window_suffix = f" (window {date_window_label})" if date_window_label else ""
    if captures:
        msg = f"{platform.title()} scan complete: {len(captures)} proof capture(s) saved{window_suffix}."
    else:
        skip_note = f", {skipped_outside_window} skipped outside window" if skipped_outside_window else ""
        msg = (
            f"{platform.title()} scan complete: 0 brand matches across {items_scanned} item(s) scanned"
            f"{skip_note}{window_suffix}."
        )

    return {
        "livestream_timestamps": [],
        "social_captures": captures,
        "detections": detections,
        "items_scanned": items_scanned,
        "skipped_outside_window": skipped_outside_window,
        "date_window": date_window_label,
        "message": msg,
    }


def analyze_single_post(
    channel: dict[str, Any],
    brands: Iterable[Any],
    post_url: str = "",
    caption: str = "",
    post_date: str = "",
    image_bytes: Optional[bytes] = None,
    offline: bool = False,
) -> dict[str, Any]:
    """Analyze a single social post/URL/image with text + CV matching and proof rendering."""
    norm_brands = detector.normalize_brands(brands)
    start_date, end_date = resolve_date_window(channel)
    has_date_window = start_date is not None or end_date is not None
    date_window_label = _format_date_window(start_date, end_date)

    if not norm_brands:
        return {
            "livestream_timestamps": [],
            "social_captures": [],
            "detections": [],
            "items_scanned": 0,
            "skipped_outside_window": 0,
            "date_window": date_window_label,
            "message": "No registered brands provided; skipping post analysis.",
        }

    is_offline = bool(offline or os.environ.get("SPONSURF_OFFLINE") == "1")
    platform = str((channel or {}).get("platform") or "instagram").strip().lower()
    source_id = str((channel or {}).get("id") or f"ch_{platform}")
    clean_url = str(post_url or "").strip()
    clean_caption = str(caption or "").strip()

    raw_handle = str(
        (channel or {}).get("handle")
        or (channel or {}).get("username")
        or (channel or {}).get("display_name")
        or (channel or {}).get("name")
        or "organizer"
    ).strip()
    author_handle = raw_handle if raw_handle.startswith("@") else f"@{raw_handle}"
    tag_or_loc = (
        str((channel or {}).get("hashtag") or (channel or {}).get("location") or "").strip() or None
    )
    content_type = str((channel or {}).get("content_type") or ("tiktok" if platform == "tiktok" else "post"))

    items_scanned = 0
    cand: dict[str, Any] = {
        "url": clean_url,
        "caption": "",
        "author_handle": author_handle,
        "content_type": content_type,
        "post_date": None,
        "raw_html": "",
        "img_url": None,
        "img_bytes": image_bytes,
        "extra_dict": None,
    }

    if not is_offline and clean_url.startswith(("http://", "https://")):
        fetched_cand, scanned = _inspect_direct_url(platform, clean_url, author_handle, content_type)
        items_scanned += scanned
        cand["caption"] = fetched_cand.get("caption", "")
        cand["author_handle"] = fetched_cand.get("author_handle", author_handle)
        cand["content_type"] = fetched_cand.get("content_type", content_type)
        cand["post_date"] = fetched_cand.get("post_date")
        cand["raw_html"] = fetched_cand.get("raw_html", "")
        cand["img_url"] = fetched_cand.get("img_url")
        cand["extra_dict"] = fetched_cand.get("extra_dict")

    # Prefer uploaded image_bytes over fetched og:image/thumbnail
    if image_bytes is not None:
        cand["img_bytes"] = image_bytes

    combined_text = "\n".join(p for p in (clean_caption, str(cand.get("caption") or "")) if p and p.strip())
    effective_date = (
        parse_iso_date(post_date)
        or cand.get("post_date")
        or extract_post_date(str(cand.get("raw_html") or ""), combined_text, extra_dict=cand.get("extra_dict"))
    )

    if has_date_window and not is_within_date_window(effective_date, start_date, end_date):
        if combined_text or cand.get("raw_html") or cand.get("extra_dict") or cand.get("img_bytes"):
            items_scanned = max(items_scanned, 1)
        skip_msg = (
            f"Skipped post dated {effective_date.isoformat()} outside window {date_window_label}."
            if effective_date is not None
            else f"Skipped undated post outside window {date_window_label}."
        )
        return {
            "livestream_timestamps": [],
            "social_captures": [],
            "detections": [],
            "items_scanned": items_scanned,
            "skipped_outside_window": 1,
            "date_window": date_window_label,
            "message": skip_msg,
        }

    brand_by_id = {b["id"]: b for b in norm_brands}
    captures, detections, scanned_delta = _evaluate_candidate_post(
        platform=platform,
        source_id=source_id,
        cand=cand,
        brands=norm_brands,
        brand_by_id=brand_by_id,
        extra_text=clean_caption,
        tag_or_loc=tag_or_loc,
        date_window_label=date_window_label,
    )
    items_scanned += scanned_delta

    window_suffix = f" (window {date_window_label})" if date_window_label else ""
    msg = (
        f"Single post analysis complete: {len(captures)} proof capture(s) saved{window_suffix}."
        if captures
        else f"Single post analysis complete: 0 brand matches across {items_scanned} item(s) scanned{window_suffix}."
    )
    return {
        "livestream_timestamps": [],
        "social_captures": captures,
        "detections": detections,
        "items_scanned": items_scanned,
        "skipped_outside_window": 0,
        "date_window": date_window_label,
        "message": msg,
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
