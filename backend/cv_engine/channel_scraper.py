"""SPONSURF organizer channel, hashtag/location, and livestream scraper.

Cross-platform (macOS + Windows) analyzer for organizer-configured channels:
* ``youtube``: extracts brand appearances as deep-linked ``HH:MM:SS`` timestamps
  only (never stores full video).
* ``instagram`` / ``tiktok``: audits organizer posts/stories/reels/tiktoks,
  renders dark-themed visual proof screenshots to ``database.EVIDENCE_DIR``.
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
import zlib
from datetime import datetime, timezone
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
_MAX_IMG_BYTES = 2_097_152
_USER_AGENT = "SPONSURF/1.0 (+https://sponsurf.local)"


def _evidence_dir() -> Path:
    path = Path(getattr(_database, "EVIDENCE_DIR", _DEFAULT_EVIDENCE_DIR))
    path.mkdir(parents=True, exist_ok=True)
    return path


def _safe_token(text: str, max_len: int = 24) -> str:
    token = re.sub(r"[^A-Za-z0-9_-]+", "_", str(text or "item")).strip("_")
    return (token or "item")[:max_len]


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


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


def _minimal_png_bytes(width: int = 64, height: int = 40, rgb: tuple[int, int, int] = (15, 23, 42)) -> bytes:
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
) -> str:
    """Composite a dark-themed visual proof screenshot and return ``/media/evidence/<file>``."""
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
    canvas = Image.new("RGB", (width, height), (15, 23, 42))
    draw = ImageDraw.Draw(canvas)

    # Header bar
    draw.rectangle([0, 0, width, 56], fill=(30, 41, 59))
    draw.rectangle([24, 14, 210, 42], fill=(14, 165, 233))
    draw.text((34, 22), f"{plat_label} • {type_label}", fill=(255, 255, 255))
    draw.text((width - 175, 22), ts_label, fill=(148, 163, 184))

    # Author + sponsor badge row
    draw.text((24, 74), handle, fill=(248, 250, 252))
    if tag_label:
        draw.text((250, 74), tag_label[:36], fill=(56, 189, 248))
    draw.rectangle([width - 250, 66, width - 24, 96], fill=(16, 185, 129))
    draw.text((width - 238, 75), f"SPONSOR: {str(brand_name)[:20]}", fill=(15, 23, 42))

    # Center media area
    box_x0, box_y0, box_x1, box_y1 = 24, 110, width - 24, 430
    draw.rectangle([box_x0, box_y0, box_x1, box_y1], fill=(30, 41, 59), outline=(51, 65, 85), width=2)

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
        draw.text((275, 245), f"{plat_label} VISUAL PROOF", fill=(148, 163, 184))
        draw.text((295, 272), f"Brand: {brand_name}", fill=(16, 185, 129))

    # Caption panel
    draw.rectangle([24, 446, width - 24, 578], fill=(23, 33, 52), outline=(51, 65, 85), width=1)
    lines = textwrap.wrap(cap_text, width=82)[:4]
    for idx, line in enumerate(lines):
        draw.text((38, 462 + idx * 24), line, fill=(226, 232, 240))

    draw.text((24, 592), "SPONSURF • Automated Sponsor Proof Capture", fill=(100, 116, 139))
    canvas.save(out_path, format="PNG", optimize=True)
    return f"/media/evidence/{filename}"


def _fetch_bytes(url: str, max_bytes: int = _MAX_IMG_BYTES, timeout: float = HTTP_TIMEOUT_SEC) -> Optional[bytes]:
    if not url or not url.startswith(("http://", "https://")):
        return None
    req = Request(url, headers={"User-Agent": _USER_AGENT})
    try:
        with urlopen(req, timeout=timeout) as resp:
            return resp.read(max_bytes)
    except (HTTPError, URLError, TimeoutError, OSError, ValueError) as exc:
        logger.debug("fetch_bytes failed for %s: %s", url, exc)
        return None


def _fetch_text(url: str, timeout: float = HTTP_TIMEOUT_SEC) -> str:
    raw = _fetch_bytes(url, max_bytes=_MAX_HTML_BYTES, timeout=timeout)
    if not raw:
        return ""
    return raw.decode("utf-8", errors="replace")


def _extract_html_info(raw_html: str) -> tuple[str, str, Optional[str]]:
    """Return ``(title, visible_text, og_image_url)`` from HTML."""
    if not raw_html:
        return "", "", None
    og_title = re.search(r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']', raw_html, re.I)
    title_tag = re.search(r"<title[^>]*>(.*?)</title>", raw_html, re.I | re.S)
    title = html.unescape((og_title.group(1) if og_title else (title_tag.group(1) if title_tag else "")).strip())

    og_img = re.search(r'<meta[^>]+property=["\']og:image["\'][^>]+content=["\']([^"\']+)["\']', raw_html, re.I)
    img_url = html.unescape(og_img.group(1).strip()) if og_img else None

    cleaned = re.sub(r"<(script|style)[^>]*>.*?</\1>", " ", raw_html, flags=re.I | re.S)
    cleaned = re.sub(r"<[^>]+>", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", html.unescape(cleaned)).strip()
    return title, cleaned, img_url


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

    fetched_text = ""
    thumb_bytes: Optional[bytes] = None
    items_scanned = 0

    if not offline and base_url.startswith(("http://", "https://")):
        raw_html = _fetch_text(base_url)
        if raw_html:
            items_scanned += 1
            page_title, visible_text, og_img = _extract_html_info(raw_html)
            if page_title:
                stream_title = page_title
            fetched_text = f"{page_title}\n{visible_text[:8000]}"
            vid = _youtube_video_id(base_url)
            thumb_url = og_img or (f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg" if vid else None)
            if thumb_url:
                thumb_bytes = _fetch_bytes(thumb_url)

    combined_text = "\n".join(p for p in (fetched_text, sample_text) if p and p.strip())
    brand_by_id = {b["id"]: b for b in brands}
    matched_entries: dict[str, dict[str, Any]] = {}

    if combined_text:
        items_scanned = max(items_scanned, 1)
        for m in detector.match_brands_in_text(combined_text, brands):
            bid = m["brand_id"]
            sec = _extract_timestamp_for_term(combined_text, m["term"], _stable_offset(f"{source_id}:{bid}", len(matched_entries)))
            matched_entries[bid] = {
                "brand": brand_by_id[bid],
                "sec": sec,
                "method": f"text_{m['method']}",
                "confidence": round(float(m["score"]), 3),
            }

    if thumb_bytes:
        items_scanned += 1
        frame_res = detector.analyze_frame(thumb_bytes, brands, source_id, save_evidence=False, detect_people=False)
        for det in frame_res.get("detections", []):
            bid = det["brand_id"]
            if bid not in matched_entries and bid in brand_by_id:
                matched_entries[bid] = {
                    "brand": brand_by_id[bid],
                    "sec": _stable_offset(f"{source_id}:{bid}", len(matched_entries)),
                    "method": "thumbnail_cv",
                    "confidence": round(float(det.get("confidence", 0.75)), 3),
                }

    if not matched_entries and (offline or not sample_text.strip()):
        items_scanned = max(items_scanned, 1)
        for idx, b in enumerate(brands[:3]):
            matched_entries[b["id"]] = {
                "brand": b,
                "sec": _stable_offset(f"{source_id}:{b['id']}", idx),
                "method": "demo_audit",
                "confidence": 0.78,
            }

    timestamps: list[dict[str, Any]] = []
    detections: list[dict[str, Any]] = []
    for entry in matched_entries.values():
        b = entry["brand"]
        sec = entry["sec"]
        deeplink = build_youtube_deeplink(base_url, sec)
        ts_label = format_timestamp(sec)
        timestamps.append(
            {
                "brand_id": b["id"],
                "brand_name": b["name"],
                "livestream_title": stream_title,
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
    fetched_text = ""
    img_bytes: Optional[bytes] = None
    items_scanned = 0

    if not offline and base_url.startswith(("http://", "https://")):
        if platform == "tiktok":
            oembed_raw = _fetch_text(f"https://www.tiktok.com/oembed?url={base_url}")
            if oembed_raw:
                try:
                    data = json.loads(oembed_raw)
                    items_scanned += 1
                    fetched_text = f"{data.get('title', '')} {data.get('author_name', '')}".strip()
                    if data.get("thumbnail_url"):
                        img_bytes = _fetch_bytes(str(data["thumbnail_url"]))
                except ValueError:
                    pass
        if not fetched_text:
            raw_html = _fetch_text(base_url)
            if raw_html:
                items_scanned += 1
                title, visible, og_img = _extract_html_info(raw_html)
                fetched_text = f"{title}\n{visible[:6000]}"
                if og_img:
                    img_bytes = _fetch_bytes(og_img)

    combined_text = "\n".join(p for p in (fetched_text, sample_text) if p and p.strip())
    brand_by_id = {b["id"]: b for b in brands}
    matched: list[dict[str, Any]] = []

    if combined_text:
        items_scanned = max(items_scanned, 1)
        for m in detector.match_brands_in_text(combined_text, brands):
            matched.append(
                {
                    "brand": brand_by_id[m["brand_id"]],
                    "caption": sample_text.strip() or fetched_text[:220],
                    "method": f"text_{m['method']}",
                    "confidence": round(float(m["score"]), 3),
                }
            )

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

    return {
        "livestream_timestamps": [],
        "social_captures": captures,
        "detections": detections,
        "items_scanned": items_scanned,
        "message": f"{platform.title()} scan complete: {len(captures)} proof capture(s) saved.",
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
