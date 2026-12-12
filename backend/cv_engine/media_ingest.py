"""SPONSURF media ingest: YouTube and social-post intelligence.

* ``analyze_youtube_url`` - video-ID extraction, oEmbed metadata (stdlib
  ``urllib``, 5 s timeout, offline-safe), title/author scan for
  ``social_mention``, caption/transcript scan for ``audio_shoutout`` and the
  ``hqdefault.jpg`` thumbnail pushed through ``detector.analyze_frame``.
* ``analyze_social_url`` - URL handles, caption hashtags/mentions and optional
  OpenGraph ``og:title`` / ``og:description`` / ``og:image`` scanning.
* ``generate_simulated_detections`` - realistic demo detections, strictly for
  the brands passed in.

Network access is best-effort: every remote call fails soft and returns
``None``. Set ``SPONSURF_OFFLINE=1`` to disable outbound requests entirely.
"""

from __future__ import annotations

import json
import logging
import os
import random
import re
from html.parser import HTMLParser
from typing import Any, Iterable, Optional
from urllib.parse import parse_qs, quote, unquote, urljoin, urlparse
from urllib.request import Request, urlopen

try:
    from . import detector
except ImportError:  # pragma: no cover - imported as a top-level module
    from cv_engine import detector  # type: ignore[no-redef]

logger = logging.getLogger("sponsurf.cv_engine.media_ingest")

HTTP_TIMEOUT_SEC = 5.0
MAX_HTML_BYTES = 1_500_000
MAX_IMAGE_BYTES = 8_000_000
USER_AGENT = (
    "Mozilla/5.0 (compatible; SponsurfBot/2.0; +https://github.com/StefanPoe/hackstage) "
    "AppleWebKit/537.36 (KHTML, like Gecko)"
)

SOCIAL_SOURCE_TYPES = ("social_post", "tiktok", "tagged_post")
ALL_SOURCE_TYPES = ("cctv", "youtube_live") + SOCIAL_SOURCE_TYPES

_YOUTUBE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
_HASHTAG_RE = re.compile(r"(?<![\w&#])#(\w{2,100})", re.UNICODE)
_MENTION_RE = re.compile(r"(?<![\w.@])@(\w(?:[\w.]{0,98}\w)?)", re.UNICODE)

# URL path segments that never carry brand information
_IGNORED_SEGMENTS = {
    "p", "reel", "reels", "tv", "status", "statuses", "video", "videos", "photo", "photos",
    "posts", "post", "story", "stories", "watch", "share", "s", "i", "web", "explore",
    "tags", "tag", "hashtag", "feed", "update", "activity", "permalink", "media", "en",
    "www", "m", "comments", "pin", "pins", "t", "in", "company", "profile",
}

_PLATFORMS = {
    "instagram.com": "instagram",
    "tiktok.com": "tiktok",
    "x.com": "x",
    "twitter.com": "x",
    "facebook.com": "facebook",
    "fb.com": "facebook",
    "linkedin.com": "linkedin",
    "youtube.com": "youtube",
    "youtu.be": "youtube",
    "threads.net": "threads",
    "reddit.com": "reddit",
    "pinterest.com": "pinterest",
    "snapchat.com": "snapchat",
}


# --------------------------------------------------------------------------- #
# Networking (stdlib only, fail-soft)
# --------------------------------------------------------------------------- #


def _offline() -> bool:
    return os.environ.get("SPONSURF_OFFLINE", "").strip().lower() in ("1", "true", "yes", "on")


def _http_get(
    url: str,
    timeout: float = HTTP_TIMEOUT_SEC,
    max_bytes: int = MAX_HTML_BYTES,
    allow_truncate: bool = True,
) -> Optional[bytes]:
    """GET ``url`` with a short timeout. Returns ``None`` on any failure."""
    if not url or _offline():
        return None
    if urlparse(url).scheme not in ("http", "https"):
        return None
    req = Request(url, headers={"User-Agent": USER_AGENT, "Accept-Language": "en-US,en;q=0.8"})
    try:
        with urlopen(req, timeout=timeout) as resp:  # noqa: S310 - scheme checked above
            status = getattr(resp, "status", 200) or 200
            if status >= 400:
                return None
            data = resp.read(max_bytes + 1)
    except Exception as exc:
        logger.debug("GET %s failed: %s", url, exc)
        return None
    if len(data) > max_bytes:
        if not allow_truncate:
            return None
        data = data[:max_bytes]
    return data or None


def _decode_text(data: Optional[bytes]) -> str:
    if not data:
        return ""
    for enc in ("utf-8", "cp1252", "latin-1"):
        try:
            return data.decode(enc)
        except UnicodeDecodeError:
            continue
    return data.decode("utf-8", "replace")  # pragma: no cover


# --------------------------------------------------------------------------- #
# Parsing helpers
# --------------------------------------------------------------------------- #


def extract_youtube_id(url: Optional[str]) -> Optional[str]:
    """Extract the 11-char video id from watch/live/shorts/embed/youtu.be URLs."""
    if not url or not str(url).strip():
        return None
    raw = str(url).strip()
    if _YOUTUBE_ID_RE.match(raw):
        return raw
    if "://" not in raw:
        raw = "https://" + raw
    parsed = urlparse(raw)
    host = (parsed.hostname or "").lower()
    for prefix in ("www.", "m.", "music.", "gaming."):
        if host.startswith(prefix):
            host = host[len(prefix):]
    segments = [s for s in parsed.path.split("/") if s]
    candidate: Optional[str] = None
    if host == "youtu.be":
        candidate = segments[0] if segments else None
    elif host in ("youtube.com", "youtube-nocookie.com") or host.endswith(".youtube.com"):
        qs = parse_qs(parsed.query)
        if qs.get("v"):
            candidate = qs["v"][0]
        elif len(segments) >= 2 and segments[0] in ("live", "shorts", "embed", "v", "e"):
            candidate = segments[1]
    if candidate and _YOUTUBE_ID_RE.match(candidate):
        return candidate
    return None


def detect_platform(url: Optional[str]) -> str:
    host = (urlparse(str(url or "")).hostname or "").lower()
    for domain, name in _PLATFORMS.items():
        if host == domain or host.endswith("." + domain):
            return name
    return "web" if host else "unknown"


def _unique(items: Iterable[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for item in items:
        if item.lower() not in seen:
            seen.add(item.lower())
            out.append(item)
    return out


def extract_hashtags(text: Optional[str]) -> list[str]:
    return _unique(_HASHTAG_RE.findall(text or ""))


def extract_mentions(text: Optional[str]) -> list[str]:
    return _unique(_MENTION_RE.findall(text or ""))


def _strip_tags_and_mentions(text: str) -> str:
    return _MENTION_RE.sub(" ", _HASHTAG_RE.sub(" ", text or ""))


def url_handles(url: Optional[str]) -> list[str]:
    """Meaningful path segments of a social URL (``tiktok.com/@acme/video/1`` -> ``['acme']``)."""
    if not url:
        return []
    parsed = urlparse(str(url) if "://" in str(url) else "https://" + str(url))
    handles: list[str] = []
    for seg in parsed.path.split("/"):
        seg = unquote(seg).strip().lstrip("@")
        if not seg or seg.lower() in _IGNORED_SEGMENTS or seg.isdigit() or len(seg) > 80:
            continue
        # skip opaque ids such as Instagram shortcodes ("Cx1AbC9dEfG")
        if re.fullmatch(r"[A-Za-z0-9_-]{9,}", seg) and re.search(r"\d", seg) and re.search(r"[A-Z]", seg):
            continue
        handles.append(seg)
    return _unique(handles)


class _MetaParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.meta: dict[str, str] = {}
        self.title = ""
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, Optional[str]]]) -> None:
        if tag == "meta":
            a = {k.lower(): (v or "") for k, v in attrs}
            key = (a.get("property") or a.get("name") or a.get("itemprop") or "").strip().lower()
            content = a.get("content", "").strip()
            if key and content and key not in self.meta:
                self.meta[key] = content
        elif tag == "title":
            self._in_title = True

    def handle_endtag(self, tag: str) -> None:
        if tag == "title":
            self._in_title = False

    def handle_data(self, data: str) -> None:
        if self._in_title and len(self.title) < 500:
            self.title += data


def parse_opengraph(html_text: str, base_url: str = "") -> dict[str, Optional[str]]:
    parser = _MetaParser()
    try:
        parser.feed(html_text or "")
        parser.close()
    except Exception:  # pragma: no cover - malformed html
        pass
    m = parser.meta

    def first(*keys: str) -> Optional[str]:
        for k in keys:
            if m.get(k):
                return m[k]
        return None

    image = first("og:image:secure_url", "og:image", "og:image:url", "twitter:image", "twitter:image:src")
    return {
        "title": first("og:title", "twitter:title") or (parser.title.strip() or None),
        "description": first("og:description", "twitter:description", "description"),
        "image": urljoin(base_url, image) if image else None,
        "site_name": first("og:site_name"),
    }


def fetch_opengraph(url: str) -> Optional[dict[str, Optional[str]]]:
    data = _http_get(url, max_bytes=MAX_HTML_BYTES, allow_truncate=True)
    if not data:
        return None
    og = parse_opengraph(_decode_text(data), base_url=url)
    return og if any(og.values()) else None


def fetch_youtube_oembed(video_id: str) -> Optional[dict[str, Any]]:
    watch = f"https://www.youtube.com/watch?v={video_id}"
    data = _http_get(f"https://www.youtube.com/oembed?url={quote(watch, safe='')}&format=json")
    if not data:
        return None
    try:
        payload = json.loads(_decode_text(data))
    except ValueError:
        return None
    return payload if isinstance(payload, dict) else None


# --------------------------------------------------------------------------- #
# Hit aggregation
# --------------------------------------------------------------------------- #


class _HitBook:
    """Collect text/tag hits and fold them into one detection per (brand, kind)."""

    def __init__(self, brands: list[dict[str, Any]]) -> None:
        self.brands = {b["id"]: b for b in brands}
        self.hits: dict[tuple[str, str], list[dict[str, Any]]] = {}

    def add(self, kind: str, brand_id: str, field: str, term: str, score: float, count: int = 1) -> None:
        if brand_id not in self.brands:
            return
        self.hits.setdefault((brand_id, kind), []).append(
            {"field": field, "term": term, "score": round(float(score), 4), "count": max(1, int(count))}
        )

    def add_text(self, kind: str, field: str, text: Optional[str]) -> None:
        for m in detector.match_brands_in_text(text or "", list(self.brands.values())):
            self.add(kind, m["brand_id"], field, m["term"], m["score"], m["count"])

    def add_tags(self, kind: str, field: str, tags: Iterable[str]) -> None:
        for tag in tags:
            for brand_id, term, score in _match_tag(tag, list(self.brands.values())):
                self.add(kind, brand_id, field, f"{'#' if field.endswith('hashtag') else '@'}{tag}", score)

    def to_detections(self, source_id: str, base_meta: Optional[dict[str, Any]] = None) -> list[dict[str, Any]]:
        out: list[dict[str, Any]] = []
        for (brand_id, kind), hits in self.hits.items():
            meta = dict(base_meta or {})
            meta.update(
                {
                    "method": "text_match",
                    "fields": sorted({h["field"] for h in hits}),
                    "terms": _unique(h["term"] for h in hits),
                    "hits": hits[:25],
                }
            )
            out.append(
                detector.build_detection(
                    self.brands[brand_id], kind, sum(h["count"] for h in hits),
                    max(h["score"] for h in hits), source_id, metadata=meta,
                )
            )
        return out


def _match_tag(tag: str, brands: list[dict[str, Any]]) -> list[tuple[str, str, float]]:
    """Match a hashtag / handle (``RedBullRacing``) against brand terms (``Red Bull``)."""
    tag_c = detector.compact_text(tag)
    if not tag_c:
        return []
    out: list[tuple[str, str, float]] = []
    for brand in brands:
        best: Optional[tuple[str, float]] = None
        for term in detector.brand_terms(brand):
            term_c = detector.compact_text(term)
            if len(term_c) < 3:
                continue
            if tag_c == term_c:
                score = 1.0
            elif len(term_c) >= 4 and (tag_c.startswith(term_c) or tag_c.endswith(term_c)):
                score = 0.92
            elif len(term_c) >= 5 and term_c in tag_c:
                score = 0.88
            elif detector.RAPIDFUZZ_AVAILABLE and len(term_c) >= 5:
                ratio = detector.fuzz.ratio(term_c, tag_c, score_cutoff=detector.TEXT_MATCH_THRESHOLD)
                score = ratio / 100.0 if ratio else 0.0
            else:
                score = 0.0
            if score and (best is None or score > best[1]):
                best = (term, score)
        if best:
            out.append((brand["id"], best[0], best[1]))
    return out


def _visual_from_image(
    image_bytes: Optional[bytes], brands: list[dict[str, Any]], source_id: str, origin: str
) -> dict[str, Any]:
    """Run an image through the detector and keep only visual logo detections."""
    if not image_bytes:
        return {}
    fr = detector.analyze_frame(image_bytes, brands, source_id, save_evidence=True, detect_people=True)
    dets = []
    for det in fr.get("detections", []):
        if det.get("kind") != "logo_screentime":
            continue
        det.setdefault("metadata", {})["origin"] = origin
        dets.append(det)
    return {**fr, "detections": dets}


def _base_result(source_type: str, url: Optional[str]) -> dict[str, Any]:
    return {
        "source_type": source_type,
        "url": url,
        "online": False,
        "detections": [],
        "boxes": [],
        "people_count": 0,
        "evidence_url": None,
        "engine_info": {"engine": "sponsurf-media-ingest", "version": "2.0",
                        "capabilities": detector.engine_capabilities(), "offline_mode": _offline()},
    }


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #


def analyze_youtube_url(
    url: str,
    brands: Optional[Iterable[Any]],
    source_id: str,
    caption_text: str = "",
    *,
    fetch_remote: bool = True,
) -> dict[str, Any]:
    """Analyse a YouTube video / livestream URL.

    * title + channel name (oEmbed)  -> ``social_mention``
    * ``caption_text`` (captions / transcript) -> ``audio_shoutout``
    * ``hqdefault.jpg`` thumbnail -> ``detector.analyze_frame`` logo matches
    """
    norm = detector.normalize_brands(brands)
    result = _base_result("youtube_live", url)
    video_id = extract_youtube_id(url)
    result["video_id"] = video_id
    result["metadata"] = {}
    book = _HitBook(norm)
    base_meta: dict[str, Any] = {"platform": "youtube", "video_id": video_id}

    if caption_text:
        book.add_text("audio_shoutout", "caption", caption_text)

    if not video_id:
        result["error"] = "could not extract a YouTube video id"
        result["detections"] = book.to_detections(source_id, base_meta)
        return result

    meta = fetch_youtube_oembed(video_id) if fetch_remote else None
    if meta:
        result["online"] = True
        result["metadata"] = {
            "title": meta.get("title"),
            "author_name": meta.get("author_name"),
            "author_url": meta.get("author_url"),
            "thumbnail_url": meta.get("thumbnail_url"),
            "provider": meta.get("provider_name", "YouTube"),
        }
        title = str(meta.get("title") or "")
        author = str(meta.get("author_name") or "")
        book.add_text("social_mention", "title", _strip_tags_and_mentions(title))
        book.add_tags("social_mention", "title_hashtag", extract_hashtags(title))
        book.add_text("social_mention", "author", author)
        handle = urlparse(str(meta.get("author_url") or "")).path.strip("/").lstrip("@")
        if handle and detector.compact_text(handle) != detector.compact_text(author):
            book.add_tags("social_mention", "author_handle", [handle])

    detections = book.to_detections(source_id, base_meta)

    if fetch_remote:
        thumb_url = f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
        thumb = _http_get(thumb_url, max_bytes=MAX_IMAGE_BYTES, allow_truncate=False)
        if thumb:
            result["online"] = True
            result["metadata"]["thumbnail_analyzed"] = thumb_url
            visual = _visual_from_image(thumb, norm, source_id, origin="youtube_thumbnail")
            for det in visual.get("detections", []):
                det["metadata"].update(base_meta)
            detections.extend(visual.get("detections", []))
            result["boxes"] = visual.get("boxes", [])
            result["people_count"] = visual.get("people_count", 0)
            result["evidence_url"] = visual.get("evidence_url")
            result["engine_info"]["frame"] = visual.get("engine_info")

    if result["evidence_url"]:
        for det in detections:
            det["evidence_url"] = det.get("evidence_url") or result["evidence_url"]
    result["detections"] = detections
    return result


def analyze_social_url(
    url: str,
    source_type: str,
    brands: Optional[Iterable[Any]],
    source_id: str,
    caption_text: str = "",
    *,
    fetch_remote: bool = True,
) -> dict[str, Any]:
    """Analyse an Instagram / TikTok / X / tagged post.

    Scans URL handles, the caption (``#brand`` / ``@brand`` + free text) and,
    when reachable, OpenGraph title/description for ``social_mention`` hits;
    ``og:image`` is run through the logo detector for visual matches.
    """
    if source_type == "youtube_live" or (source_type not in SOCIAL_SOURCE_TYPES and extract_youtube_id(url)):
        return analyze_youtube_url(url, brands, source_id, caption_text, fetch_remote=fetch_remote)
    if source_type not in SOCIAL_SOURCE_TYPES:
        source_type = "social_post"

    norm = detector.normalize_brands(brands)
    result = _base_result(source_type, url)
    platform = detect_platform(url)
    hashtags = extract_hashtags(caption_text)
    mentions = extract_mentions(caption_text)
    result.update({"platform": platform, "hashtags": hashtags, "mentions": mentions, "og": None})
    book = _HitBook(norm)

    # URL: count once per brand
    handles = url_handles(url)
    url_hits: dict[str, tuple[str, float]] = {}
    for handle in handles:
        for brand_id, term, score in _match_tag(handle, norm):
            if brand_id not in url_hits or score > url_hits[brand_id][1]:
                url_hits[brand_id] = (handle, score)
    for m in detector.match_brands_in_text(" ".join(re.split(r"[-_+.]", " ".join(handles))), norm):
        if m["brand_id"] not in url_hits:
            url_hits[m["brand_id"]] = (m["term"], m["score"])
    for brand_id, (term, score) in url_hits.items():
        book.add("social_mention", brand_id, "url", term, score)

    # Caption
    book.add_tags("social_mention", "hashtag", hashtags)
    book.add_tags("social_mention", "mention", mentions)
    book.add_text("social_mention", "caption", _strip_tags_and_mentions(caption_text))

    # OpenGraph
    visual: dict[str, Any] = {}
    og = fetch_opengraph(url) if fetch_remote and urlparse(str(url or "")).scheme in ("http", "https") else None
    if og:
        result["online"] = True
        result["og"] = og
        for field, text in (("og_title", og.get("title")), ("og_description", og.get("description"))):
            if not text:
                continue
            book.add_text("social_mention", field, _strip_tags_and_mentions(text))
            book.add_tags("social_mention", f"{field}_hashtag", extract_hashtags(text))
        if og.get("image"):
            image = _http_get(og["image"], max_bytes=MAX_IMAGE_BYTES, allow_truncate=False)
            visual = _visual_from_image(image, norm, source_id, origin="og_image")

    base_meta = {"platform": platform, "source_type": source_type}
    detections = book.to_detections(source_id, base_meta)
    for det in visual.get("detections", []):
        det["metadata"].update(base_meta)
        detections.append(det)
    if visual:
        result["boxes"] = visual.get("boxes", [])
        result["people_count"] = visual.get("people_count", 0)
        result["evidence_url"] = visual.get("evidence_url")
        result["engine_info"]["frame"] = visual.get("engine_info")
        if result["evidence_url"]:
            for det in detections:
                det["evidence_url"] = det.get("evidence_url") or result["evidence_url"]
    result["detections"] = detections
    return result


# (kind, probability, (low, high)) per source type; float bounds -> seconds.
_SIM_PROFILES: dict[str, list[tuple[str, float, tuple[float, float]]]] = {
    "cctv": [("logo_screentime", 0.85, (2.0, 14.0)), ("stand_people", 0.7, (1, 18))],
    "youtube_live": [("logo_screentime", 0.85, (4.0, 40.0)), ("audio_shoutout", 0.45, (1, 3))],
    "social_post": [("social_mention", 0.9, (1, 6)), ("logo_screentime", 0.3, (1.0, 3.0))],
    "tiktok": [("social_mention", 0.85, (1, 5)), ("logo_screentime", 0.5, (1.5, 9.0)),
               ("audio_shoutout", 0.25, (1, 2))],
    "tagged_post": [("social_mention", 0.95, (1, 3))],
}


def generate_simulated_detections(
    brands: Optional[Iterable[Any]],
    source_id: str,
    source_type: str,
    *,
    seed: Optional[int] = None,
) -> list[dict[str, Any]]:
    """Plausible detections for demo mode - only ever for the brands passed in.

    Returns ``[]`` when ``brands`` is empty. Pass ``seed`` for reproducibility.
    """
    norm = detector.normalize_brands(brands)
    if not norm:
        return []
    rng = random.Random(seed)
    profile = _SIM_PROFILES.get(source_type, _SIM_PROFILES["cctv"])

    def _value(bounds: tuple[float, float]) -> float:
        lo, hi = bounds
        if isinstance(lo, int) and isinstance(hi, int):
            return float(rng.randint(lo, hi))
        return round(rng.uniform(lo, hi), 1)

    def _make(brand: dict[str, Any], kind: str, bounds: tuple[float, float]) -> dict[str, Any]:
        return detector.build_detection(
            brand, kind, _value(bounds), rng.uniform(0.62, 0.97), source_id,
            metadata={"simulated": True, "method": "simulator", "source_type": source_type},
        )

    detections = [
        _make(brand, kind, bounds)
        for brand in norm
        for kind, probability, bounds in profile
        if rng.random() < probability
    ]
    if not detections:
        kind, _, bounds = profile[0]
        detections.append(_make(rng.choice(norm), kind, bounds))
    return detections


__all__ = [
    "analyze_social_url",
    "analyze_youtube_url",
    "detect_platform",
    "extract_hashtags",
    "extract_mentions",
    "extract_youtube_id",
    "fetch_opengraph",
    "fetch_youtube_oembed",
    "generate_simulated_detections",
    "parse_opengraph",
    "url_handles",
]
