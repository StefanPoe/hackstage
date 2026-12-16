"""SPONSURF computer-vision detector.

Cross-platform (macOS + Windows) frame / video analysis for sponsor intelligence:

* **Logo matching** - uploaded brand logos (``database.LOGOS_DIR``) are matched
  against frames with OpenCV ORB features, Lowe's ratio test and a RANSAC
  homography. Logo descriptors are cached (keyed by path + mtime + size).
* **OCR keywords** - optional ``rapidocr_onnxruntime`` text recognition, fuzzy
  matched against brand names / keywords with ``rapidfuzz`` (regex fallback).
* **Stand visitors** - OpenCV HOG pedestrian detector counts people.
* **Evidence** - an annotated JPEG copy of the frame is written to
  ``database.EVIDENCE_DIR`` and exposed as ``/media/evidence/<filename>``.

Every third-party dependency (numpy, cv2, Pillow, rapidfuzz, rapidocr) is
optional: importing this module never fails, features simply degrade and the
active capabilities are reported in ``engine_info``.
"""

from __future__ import annotations

import importlib.util
import io
import json
import logging
import math
import os
import re
import sqlite3
import sys
import threading
import time
import unicodedata
import uuid
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
from typing import Any, Iterable, Optional
from urllib.parse import unquote, urlparse

try:
    from cv_engine import learning as _learning
except Exception:  # pragma: no cover
    _learning = None  # type: ignore[assignment]

try:
    from cv_engine import people as _people_mod
except Exception:  # pragma: no cover
    _people_mod = None  # type: ignore[assignment]

from cv_engine import privacy as _privacy
from services.tenancy import tenant

logger = logging.getLogger("sponsurf.cv_engine.detector")

# --------------------------------------------------------------------------- #
# Optional dependencies (all guarded)
# --------------------------------------------------------------------------- #
try:  # pragma: no cover - availability depends on the environment
    import numpy as np

    NUMPY_AVAILABLE = True
except Exception:  # pragma: no cover
    np = None  # type: ignore[assignment]
    NUMPY_AVAILABLE = False

try:  # pragma: no cover
    import cv2

    CV2_AVAILABLE = NUMPY_AVAILABLE
except Exception:  # pragma: no cover
    cv2 = None  # type: ignore[assignment]
    CV2_AVAILABLE = False

# OpenCV 5.x moved HOGDescriptor out of the main wheel (opencv-contrib
# "xobjdetect"); people counting needs opencv-python(-headless) 4.x.
HOG_AVAILABLE = bool(CV2_AVAILABLE and hasattr(cv2, "HOGDescriptor"))

try:  # pragma: no cover
    from PIL import Image, ImageDraw

    PIL_AVAILABLE = True
except Exception:  # pragma: no cover
    Image = None  # type: ignore[assignment]
    ImageDraw = None  # type: ignore[assignment]
    PIL_AVAILABLE = False

try:  # pragma: no cover
    from rapidfuzz import fuzz

    RAPIDFUZZ_AVAILABLE = True
except Exception:  # pragma: no cover
    fuzz = None  # type: ignore[assignment]
    RAPIDFUZZ_AVAILABLE = False

try:  # pragma: no cover
    from rapidocr_onnxruntime import RapidOCR

    RAPIDOCR_AVAILABLE = True
except Exception:  # pragma: no cover
    RapidOCR = None  # type: ignore[assignment]
    RAPIDOCR_AVAILABLE = False

try:  # pragma: no cover
    import objc as _objc  # type: ignore[import-not-found]
    import Vision as _Vision  # type: ignore[import-not-found]
    from Foundation import NSData as _NSData  # type: ignore[import-not-found]

    APPLE_VISION_AVAILABLE = sys.platform == "darwin"
except Exception:  # pragma: no cover
    _objc = None
    _Vision = None
    _NSData = None
    APPLE_VISION_AVAILABLE = False

_TORCH_AVAILABLE = importlib.util.find_spec("torch") is not None
OPEN_CLIP_AVAILABLE = bool(
    _TORCH_AVAILABLE and importlib.util.find_spec("open_clip") is not None
)
TRANSFORMERS_AVAILABLE = bool(
    _TORCH_AVAILABLE and importlib.util.find_spec("transformers") is not None
)
SIGLIP_AVAILABLE = OPEN_CLIP_AVAILABLE or TRANSFORMERS_AVAILABLE

# ``database`` lives in backend/ which is the app's working directory. Fall back
# to adding it to sys.path when imported as ``backend.cv_engine.detector``.
try:
    import database as _database  # type: ignore[import-not-found]
except Exception:  # pragma: no cover - depends on how the module is imported
    _backend_dir = str(Path(__file__).resolve().parent.parent)
    if _backend_dir not in sys.path:
        sys.path.insert(0, _backend_dir)
    try:
        import database as _database  # type: ignore[import-not-found,no-redef]
    except Exception:
        _database = None  # type: ignore[assignment]

_DEFAULT_DATA_DIR = Path(__file__).resolve().parent.parent / "data"

# --------------------------------------------------------------------------- #
# Tunables
# --------------------------------------------------------------------------- #
DETECTION_KINDS = ("logo_screentime", "audio_shoutout", "stand_people", "social_mention")

ORB_FRAME_FEATURES = 2000
ORB_LOGO_FEATURES = 1000
ORB_MAX_FRAME_DIM = 1280
LOGO_MAX_DIM = 600
LOGO_MIN_DIM = 200
LOGO_PAD = 16
LOWE_RATIO = 0.75
MIN_GOOD_MATCHES = 10
MIN_INLIERS = 12
MIN_INLIER_RATIO = 0.4
MIN_INLIERS_NON_GEOMETRIC = 25  # accept a degenerate homography only with strong support
MIN_LOGO_CONFIDENCE = 0.35

SIGLIP_MIN_CONF = 0.35
SIGLIP_MAX_CONF = 0.75
SIGLIP_IMAGE_SIM_THRESHOLD = 0.55
SIGLIP_TEXT_SIM_THRESHOLD = 0.20

HOG_MAX_WIDTH = 640
HOG_MIN_WEIGHT = 0.5
HOG_NMS_OVERLAP = 0.45

OCR_MAX_DIM = 960
OCR_MIN_SCORE = 0.5

TEXT_MATCH_THRESHOLD = 88  # rapidfuzz partial_ratio cut-off (0-100)
JPEG_QUALITY = 85

_LOGO_EXTS = (".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff")

# BGR colours for annotations
_BOX_COLORS = {
    "logo": (94, 214, 72),  # green
    "text": (0, 190, 255),  # amber
    "person": (255, 160, 50),  # blue
}

# --------------------------------------------------------------------------- #
# Small helpers
# --------------------------------------------------------------------------- #


def _logos_dir() -> Path:
    return _database.media_dir(_database.LOGOS_DIR) if _database else _DEFAULT_DATA_DIR / "logos"


def _evidence_dir() -> Path:
    return _database.media_dir(_database.EVIDENCE_DIR) if _database else _DEFAULT_DATA_DIR / "evidence"


def _clamp01(value: float) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return 0.0
    if math.isnan(v):
        return 0.0
    return max(0.0, min(1.0, v))


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _ascii(text: str) -> str:
    """OpenCV's Hershey fonts are ASCII-only."""
    norm = unicodedata.normalize("NFKD", str(text))
    return norm.encode("ascii", "ignore").decode("ascii") or "?"


def _safe_token(text: str, max_len: int = 40) -> str:
    token = re.sub(r"[^A-Za-z0-9_-]+", "_", str(text or "source")).strip("_")
    return (token or "source")[:max_len]


def engine_capabilities() -> dict[str, Any]:
    """Which optional backends are active in this process."""
    ocr_disabled = os.environ.get("SPONSURF_DISABLE_OCR", "") == "1"
    apple_ok = APPLE_VISION_AVAILABLE and CV2_AVAILABLE and not ocr_disabled and not _APPLE_VISION_FAILED
    rapid_ok = RAPIDOCR_AVAILABLE and not ocr_disabled and not _OCR_FAILED
    ocr_backend = "apple_vision" if apple_ok else ("rapidocr" if rapid_ok else "none")
    return {
        "numpy": NUMPY_AVAILABLE,
        "opencv": getattr(cv2, "__version__", None) if CV2_AVAILABLE else None,
        "pillow": PIL_AVAILABLE,
        "rapidfuzz": RAPIDFUZZ_AVAILABLE,
        "ocr": apple_ok or rapid_ok,
        "ocr_backend": ocr_backend,
        "apple_vision_ocr": apple_ok,
        "rapidocr_ocr": rapid_ok,
        "orb_logo_matching": CV2_AVAILABLE,
        "hog_people": HOG_AVAILABLE,
        "siglip_verifier": _SIGLIP_VERIFIER.is_enabled(),
        "siglip_backend": _SIGLIP_VERIFIER.backend_name,
        "temporal_smoothing": True,
    }


def _base_engine_info() -> dict[str, Any]:
    return {"engine": "sponsurf-cv", "version": "2.0", "capabilities": engine_capabilities()}


# --------------------------------------------------------------------------- #
# Brands
# --------------------------------------------------------------------------- #


def _parse_keywords(raw: Any) -> list[str]:
    if raw is None:
        return []
    if isinstance(raw, (list, tuple, set)):
        items = list(raw)
    elif isinstance(raw, str):
        raw = raw.strip()
        if not raw:
            return []
        try:
            parsed = json.loads(raw)
        except (ValueError, TypeError):
            parsed = raw.split(",")
        if isinstance(parsed, str):
            parsed = [parsed]
        items = parsed if isinstance(parsed, list) else []
    else:
        return []
    out: list[str] = []
    seen: set[str] = set()
    for item in items:
        if not isinstance(item, str):
            continue
        kw = item.strip()
        if kw and kw.lower() not in seen:
            seen.add(kw.lower())
            out.append(kw)
    return out


def normalize_brand(brand: Any) -> Optional[dict[str, Any]]:
    """Coerce a dict / ``sqlite3.Row`` into ``{id, name, logo_url, keywords}``."""
    if brand is None:
        return None
    if not isinstance(brand, dict):
        try:
            brand = dict(brand)
        except Exception:
            return None
    brand_id = brand.get("id")
    if brand_id is None or str(brand_id).strip() == "":
        return None
    name = brand.get("name") or str(brand_id)
    keywords = brand.get("keywords")
    if keywords is None:
        keywords = brand.get("keywords_json")
    out: dict[str, Any] = {
        "id": str(brand_id),
        "name": str(name),
        "logo_url": brand.get("logo_url") or None,
        "keywords": _parse_keywords(keywords),
    }
    if brand.get("logo_path"):
        out["logo_path"] = str(brand["logo_path"])
    return out


def normalize_brands(brands: Optional[Iterable[Any]]) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for raw in brands or []:
        b = normalize_brand(raw)
        if b and b["id"] not in seen:
            seen.add(b["id"])
            out.append(b)
    return out


def load_brands_from_db() -> list[dict[str, Any]]:
    """Read ``id, name, logo_url, keywords_json`` from the ``brands`` table."""
    if _database is None:
        logger.warning("database module unavailable; no brands loaded")
        return []
    try:
        conn = _database.get_connection()
    except Exception as exc:  # pragma: no cover - filesystem issues
        logger.warning("could not open database: %s", exc)
        return []
    try:
        rows = conn.execute(
            "SELECT id, name, logo_url, keywords_json FROM brands ORDER BY LOWER(name)"
        ).fetchall()
    except sqlite3.Error as exc:
        logger.warning("could not read brands: %s", exc)
        return []
    finally:
        conn.close()
    return normalize_brands(rows)


def build_detection(
    brand: dict[str, Any],
    kind: str,
    value: float,
    confidence: float,
    source_id: str,
    evidence_url: Optional[str] = None,
    metadata: Optional[dict[str, Any]] = None,
) -> dict[str, Any]:
    """Detection dict compatible with ``schemas.DetectionEvent``."""
    return {
        "id": uuid.uuid4().hex,
        "source_id": str(source_id),
        "brand_id": str(brand["id"]),
        "brand_name": brand.get("name"),
        "kind": kind,
        "value": float(value),
        "confidence": round(_clamp01(confidence), 4),
        "evidence_url": evidence_url,
        "metadata": dict(metadata or {}),
        "created_at": _now_iso(),
    }


# --------------------------------------------------------------------------- #
# Text / keyword matching (shared with media_ingest)
# --------------------------------------------------------------------------- #


def compact_text(text: str) -> str:
    """Lower-case and strip everything that is not a letter or digit."""
    return re.sub(r"[\W_]+", "", str(text or "").lower())


def brand_terms(brand: dict[str, Any]) -> list[str]:
    terms: list[str] = []
    seen: set[str] = set()
    for term in [brand.get("name") or ""] + list(brand.get("keywords") or []):
        t = str(term).strip()
        if len(compact_text(t)) >= 2 and t.lower() not in seen:
            seen.add(t.lower())
            terms.append(t)
    return terms


@lru_cache(maxsize=1024)
def _term_pattern(term: str) -> "re.Pattern[str]":
    parts = [p for p in re.split(r"[\s_\-.]+", term.strip()) if p]
    body = r"[\s_\-.]*".join(re.escape(p) for p in parts) or re.escape(term)
    return re.compile(r"(?<!\w)" + body + r"(?!\w)", re.IGNORECASE)


def _merge_spans(spans: list[tuple[int, int]]) -> list[tuple[int, int]]:
    merged: list[tuple[int, int]] = []
    for start, end in sorted(spans):
        if merged and start < merged[-1][1]:
            merged[-1] = (merged[-1][0], max(end, merged[-1][1]))
        else:
            merged.append((start, end))
    return merged


def match_brands_in_text(
    text: str,
    brands: Iterable[Any],
    threshold: int = TEXT_MATCH_THRESHOLD,
) -> list[dict[str, Any]]:
    """Find brand names / keywords in free text.

    Matching order per term: word-boundary regex (tolerates ``red-bull`` /
    ``RedBull``), compact substring (terms >= 5 chars), then rapidfuzz
    ``partial_ratio`` (terms >= 5 chars, when installed).

    Returns one entry per brand: ``{brand_id, brand_name, term, score, count, method}``.
    """
    if not text or not str(text).strip():
        return []
    text = str(text)
    text_l = text.lower()
    text_c = compact_text(text)
    results: list[dict[str, Any]] = []
    for brand in normalize_brands(brands):
        spans: list[tuple[int, int]] = []
        compact_hits = 0
        best: Optional[tuple[str, float, str]] = None
        for term in brand_terms(brand):
            hits = [(m.start(), m.end()) for m in _term_pattern(term).finditer(text)]
            if hits:
                spans.extend(hits)
                if best is None or best[1] < 1.0:
                    best = (term, 1.0, "exact")
                continue
            term_c = compact_text(term)
            if len(term_c) >= 5 and term_c in text_c:
                compact_hits = max(compact_hits, text_c.count(term_c))
                if best is None or best[1] < 0.95:
                    best = (term, 0.95, "compact")
                continue
            if RAPIDFUZZ_AVAILABLE and len(term_c) >= 5:
                score = fuzz.partial_ratio(term.lower(), text_l, score_cutoff=threshold)
                if score and (best is None or best[1] < score / 100.0):
                    best = (term, round(score / 100.0, 4), "fuzzy")
        if best is None:
            continue
        count = len(_merge_spans(spans)) if spans else max(compact_hits, 1)
        results.append(
            {
                "brand_id": brand["id"],
                "brand_name": brand["name"],
                "term": best[0],
                "score": best[1],
                "count": count,
                "method": best[2],
            }
        )
    results.sort(key=lambda r: (-r["score"], -r["count"]))
    return results


# --------------------------------------------------------------------------- #
# Frame decoding
# --------------------------------------------------------------------------- #


def _to_bgr(arr: Any) -> Optional["np.ndarray"]:
    if not NUMPY_AVAILABLE:
        return None
    arr = np.asarray(arr)
    if arr.size == 0 or arr.ndim not in (2, 3):
        return None
    if arr.dtype != np.uint8:
        if np.issubdtype(arr.dtype, np.floating) and float(np.nanmax(arr)) <= 1.0:
            arr = arr * 255.0
        elif arr.dtype == np.uint16:
            arr = arr / 257.0
        arr = np.clip(np.nan_to_num(arr), 0, 255).astype(np.uint8)
    if arr.ndim == 2:
        arr = np.stack([arr] * 3, axis=-1)
    elif arr.shape[2] == 1:
        arr = np.repeat(arr, 3, axis=2)
    elif arr.shape[2] == 4:
        arr = arr[:, :, :3]
    elif arr.shape[2] != 3:
        return None
    return np.ascontiguousarray(arr)


def decode_frame(frame_input: Any) -> Optional["np.ndarray"]:
    """Decode bytes / numpy array / PIL image / file path into a BGR uint8 array."""
    if not NUMPY_AVAILABLE or frame_input is None:
        return None
    if isinstance(frame_input, np.ndarray):
        return _to_bgr(frame_input)
    if PIL_AVAILABLE and isinstance(frame_input, Image.Image):
        rgb = np.asarray(frame_input.convert("RGB"))
        return np.ascontiguousarray(rgb[:, :, ::-1])
    if isinstance(frame_input, (str, Path)):
        try:
            frame_input = Path(frame_input).read_bytes()
        except OSError:
            return None
    if isinstance(frame_input, (bytes, bytearray, memoryview)):
        data = bytes(frame_input)
        if not data:
            return None
        if CV2_AVAILABLE:
            try:
                img = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
                if img is not None:
                    return img
            except Exception:  # pragma: no cover - corrupt data
                pass
        if PIL_AVAILABLE:
            try:
                with Image.open(io.BytesIO(data)) as im:
                    rgb = np.asarray(im.convert("RGB"))
                return np.ascontiguousarray(rgb[:, :, ::-1])
            except Exception:
                return None
    return None


def _read_image_unchanged(path: Path) -> Optional["np.ndarray"]:
    """Unicode-path-safe image read that keeps alpha (composited onto white)."""
    try:
        data = path.read_bytes()
    except OSError:
        return None
    img = None
    if CV2_AVAILABLE:
        try:
            img = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_UNCHANGED)
        except Exception:
            img = None
    if img is None and PIL_AVAILABLE:
        try:
            with Image.open(io.BytesIO(data)) as im:
                rgba = np.asarray(im.convert("RGBA"))
            img = np.ascontiguousarray(rgba[:, :, [2, 1, 0, 3]])
        except Exception:
            img = None
    if img is None:
        return None
    if img.dtype == np.uint16:
        img = (img / 257.0).astype(np.uint8)
    if img.ndim == 3 and img.shape[2] == 4:
        alpha = img[:, :, 3:4].astype(np.float32) / 255.0
        img = (img[:, :, :3].astype(np.float32) * alpha + 255.0 * (1.0 - alpha)).astype(np.uint8)
    return _to_bgr(img)


# --------------------------------------------------------------------------- #
# Logo matching (ORB + Lowe ratio + RANSAC) with descriptor cache
# --------------------------------------------------------------------------- #

_LOGO_CACHE: dict[str, dict[str, Any]] = {}
_LOGO_CACHE_LOCK = threading.Lock()


def clear_logo_cache() -> None:
    with _LOGO_CACHE_LOCK:
        _LOGO_CACHE.clear()


def _resolve_logo_path(brand: dict[str, Any]) -> Optional[Path]:
    explicit = brand.get("logo_path")
    if explicit and Path(explicit).is_file():
        return Path(explicit)
    logos_dir = _logos_dir()
    logo_url = brand.get("logo_url")
    if logo_url:
        parsed = urlparse(str(logo_url))
        if parsed.scheme in ("", "file"):
            name = Path(unquote(parsed.path)).name
            if name:
                candidate = logos_dir / name
                if candidate.is_file():
                    return candidate
            direct = Path(unquote(parsed.path))
            if direct.is_absolute() and direct.is_file():
                return direct
    # Fallback: <LOGOS_DIR>/<brand_id>.<ext>
    for ext in _LOGO_EXTS:
        candidate = logos_dir / f"{brand['id']}{ext}"
        if candidate.is_file():
            return candidate
    return None


def _build_logo_entry(path: Path) -> dict[str, Any]:
    """Compute ORB keypoints/descriptors for a logo image (uncached)."""
    img = _read_image_unchanged(path)
    if img is None:
        return {"ok": False, "reason": "unreadable"}
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    h, w = gray.shape[:2]
    longest = max(h, w)
    scale = 1.0
    if longest > LOGO_MAX_DIM:
        scale = LOGO_MAX_DIM / longest
    elif longest < LOGO_MIN_DIM:
        scale = LOGO_MIN_DIM / longest
    if scale != 1.0:
        interp = cv2.INTER_AREA if scale < 1 else cv2.INTER_CUBIC
        gray = cv2.resize(gray, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=interp)
    h, w = gray.shape[:2]
    padded = cv2.copyMakeBorder(gray, LOGO_PAD, LOGO_PAD, LOGO_PAD, LOGO_PAD, cv2.BORDER_CONSTANT, value=255)
    orb = cv2.ORB_create(nfeatures=ORB_LOGO_FEATURES)
    keypoints, descriptors = orb.detectAndCompute(padded, None)
    if descriptors is None or len(keypoints) < MIN_GOOD_MATCHES:
        return {"ok": False, "reason": "too_few_features", "keypoints": len(keypoints or [])}
    p = LOGO_PAD
    return {
        "ok": True,
        "pts": np.float32([kp.pt for kp in keypoints]),
        "des": descriptors,
        "corners": np.float32([[p, p], [p + w, p], [p + w, p + h], [p, p + h]]),
        "keypoints": len(keypoints),
    }


def _load_logo_features(path: Path) -> Optional[dict[str, Any]]:
    try:
        st = path.stat()
    except OSError:
        return None
    key = str(path.resolve())
    sig = (st.st_mtime_ns, st.st_size)
    with _LOGO_CACHE_LOCK:
        entry = _LOGO_CACHE.get(key)
    if entry is None or entry.get("sig") != sig:
        try:
            entry = _build_logo_entry(path)
        except Exception as exc:  # pragma: no cover - defensive
            logger.warning("logo feature extraction failed for %s: %s", path, exc)
            entry = {"ok": False, "reason": "error"}
        entry["sig"] = sig
        with _LOGO_CACHE_LOCK:
            if len(_LOGO_CACHE) >= 128:
                _LOGO_CACHE.pop(next(iter(_LOGO_CACHE)))
            _LOGO_CACHE[key] = entry
    return entry if entry.get("ok") else None


def _frame_features(frame: "np.ndarray") -> tuple[Optional["np.ndarray"], Optional["np.ndarray"]]:
    h, w = frame.shape[:2]
    scale = min(1.0, ORB_MAX_FRAME_DIM / float(max(h, w)))
    small = frame if scale >= 1.0 else cv2.resize(
        frame, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA
    )
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    orb = cv2.ORB_create(nfeatures=ORB_FRAME_FEATURES)
    keypoints, descriptors = orb.detectAndCompute(gray, None)
    if descriptors is None or not keypoints:
        return None, None
    pts = np.float32([kp.pt for kp in keypoints]) / scale
    return pts, descriptors


def _match_logo(
    entry: dict[str, Any],
    frame_pts: Optional["np.ndarray"],
    frame_des: Optional["np.ndarray"],
    frame_shape: tuple[int, ...],
) -> Optional[dict[str, Any]]:
    if frame_des is None or frame_pts is None or len(frame_des) < 2:
        return None
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=False)
    try:
        knn = matcher.knnMatch(entry["des"], frame_des, k=2)
    except cv2.error:
        return None
    good = [pair[0] for pair in knn if len(pair) == 2 and pair[0].distance < LOWE_RATIO * pair[1].distance]
    if len(good) < MIN_GOOD_MATCHES:
        return None
    src = entry["pts"][[m.queryIdx for m in good]].reshape(-1, 1, 2)
    dst = frame_pts[[m.trainIdx for m in good]].reshape(-1, 1, 2)
    homography, mask = cv2.findHomography(src, dst, cv2.RANSAC, 5.0)
    if homography is None or mask is None:
        return None
    inlier_mask = mask.ravel().astype(bool)
    inliers = int(inlier_mask.sum())
    inlier_ratio = inliers / float(len(good))
    if inliers < MIN_INLIERS or inlier_ratio < MIN_INLIER_RATIO:
        return None

    fh, fw = frame_shape[:2]
    corners = entry["corners"]
    proj = cv2.perspectiveTransform(corners.reshape(-1, 1, 2), homography).reshape(-1, 2)
    area = float(cv2.contourArea(proj.astype(np.float32)))
    logo_aspect = float(corners[1][0] - corners[0][0]) / max(1.0, float(corners[2][1] - corners[1][1]))
    span = proj.max(axis=0) - proj.min(axis=0)
    aspect_change = (float(span[0]) / max(1.0, float(span[1]))) / max(1e-6, logo_aspect)
    orientation = float(homography[0, 0] * homography[1, 1] - homography[0, 1] * homography[1, 0])
    geometric_ok = (
        bool(cv2.isContourConvex(proj.reshape(-1, 1, 2).astype(np.float32)))
        and 16.0 < area < 4.0 * fw * fh
        and orientation > 0  # no mirrored projections
        and 1 / 3.0 <= aspect_change <= 3.0
    )
    if not geometric_ok and inliers < MIN_INLIERS_NON_GEOMETRIC:
        return None
    if geometric_ok:
        x0, y0 = proj.min(axis=0)
        x1, y1 = proj.max(axis=0)
    else:
        pts = dst.reshape(-1, 2)[inlier_mask]
        x0, y0 = pts.min(axis=0)
        x1, y1 = pts.max(axis=0)
    x0, x1 = int(max(0, math.floor(x0))), int(min(fw, math.ceil(x1)))
    y0, y1 = int(max(0, math.floor(y0))), int(min(fh, math.ceil(y1)))
    if x1 - x0 < 4 or y1 - y0 < 4:
        return None

    strength = min(1.0, inliers / 40.0)
    confidence = 0.5 * inlier_ratio + 0.5 * strength
    if not geometric_ok:
        confidence *= 0.8
    if confidence < MIN_LOGO_CONFIDENCE:
        return None
    return {
        "box": {"x": x0, "y": y0, "w": x1 - x0, "h": y1 - y0},
        "confidence": round(_clamp01(confidence), 4),
        "good_matches": len(good),
        "inliers": inliers,
        "geometric_ok": geometric_ok,
    }


# --------------------------------------------------------------------------- #
# OCR (macOS Apple Vision Neural Engine primary, RapidOCR fallback)
# --------------------------------------------------------------------------- #

_OCR_ENGINE: Any = None
_OCR_FAILED = False
_APPLE_VISION_FAILED = False
_APPLE_VISION_USE_FAST = False
_APPLE_VISION_LOCK = threading.Lock()
_OCR_LOCK = threading.Lock()


def _run_apple_vision_ocr(frame: "np.ndarray") -> list[dict[str, Any]]:
    """Run macOS native Apple Vision text recognition (Neural Engine, Fast CPU fallback)."""
    global _APPLE_VISION_FAILED, _APPLE_VISION_USE_FAST
    if not (APPLE_VISION_AVAILABLE and CV2_AVAILABLE and NUMPY_AVAILABLE) or _APPLE_VISION_FAILED:
        return []
    h, w = frame.shape[:2]
    scale = min(1.0, OCR_MAX_DIM / float(max(h, w)))
    small = frame
    if scale < 1.0:
        small = cv2.resize(
            frame,
            (max(1, round(w * scale)), max(1, round(h * scale))),
            interpolation=cv2.INTER_AREA,
        )
    ok, buf = cv2.imencode(".jpg", small, [int(cv2.IMWRITE_JPEG_QUALITY), 92])
    if not ok:
        return []
    items: list[dict[str, Any]] = []
    use_fast = (
        _APPLE_VISION_USE_FAST
        or os.environ.get("SPONSURF_APPLE_VISION_FAST", "").strip().lower() in ("1", "true", "yes")
    )
    try:
        with _APPLE_VISION_LOCK, _objc.autorelease_pool():
            raw = buf.tobytes()
            data = _NSData.dataWithBytes_length_(raw, len(raw))

            def _perform(level: int, cpu_only: bool):
                handler = _Vision.VNImageRequestHandler.alloc().initWithData_options_(data, None)
                req = _Vision.VNRecognizeTextRequest.alloc().init()
                req.setRecognitionLevel_(level)
                if cpu_only and hasattr(req, "setUsesCPUOnly_"):
                    req.setUsesCPUOnly_(True)
                req.setUsesLanguageCorrection_(False)
                req.setMinimumTextHeight_(0.012)
                ok_req, err_req = handler.performRequests_error_([req], None)
                return ok_req, err_req, req

            success, err, req = _perform(1 if use_fast else 0, use_fast)
            if not success and not use_fast:
                logger.warning("Apple Vision Accurate OCR failed (%s), switching to Fast CPU mode", err)
                _APPLE_VISION_USE_FAST = True
                success, err, req = _perform(1, True)
            if not success:
                raise RuntimeError(f"Apple Vision OCR error: {err}")
            for obs in req.results() or []:
                cands = obs.topCandidates_(1)
                if not cands:
                    continue
                cand = cands[0]
                text = str(cand.string()).strip()
                score = float(cand.confidence())
                if not text or score < OCR_MIN_SCORE:
                    continue
                r = obs.boundingBox()
                # Vision boundingBox uses normalized bottom-left origin -> top-left pixels
                x0 = float(r.origin.x) * w
                y0 = (1.0 - float(r.origin.y + r.size.height)) * h
                bw = float(r.size.width) * w
                bh = float(r.size.height) * h
                items.append(
                    {
                        "text": text,
                        "score": score,
                        "box": {
                            "x": int(max(0, round(x0))),
                            "y": int(max(0, round(y0))),
                            "w": int(max(1, round(bw))),
                            "h": int(max(1, round(bh))),
                        },
                    }
                )
    except Exception as exc:  # pragma: no cover
        logger.warning("Apple Vision OCR failed, falling back to RapidOCR: %s", exc)
        _APPLE_VISION_FAILED = True
        return []
    return items


def _get_ocr_engine() -> Any:
    global _OCR_ENGINE, _OCR_FAILED
    if not RAPIDOCR_AVAILABLE or _OCR_FAILED or os.environ.get("SPONSURF_DISABLE_OCR", "") == "1":
        return None
    with _OCR_LOCK:
        if _OCR_ENGINE is None and not _OCR_FAILED:
            try:
                _OCR_ENGINE = RapidOCR()
            except Exception as exc:  # pragma: no cover - model download / onnx issues
                logger.warning("RapidOCR init failed, OCR disabled: %s", exc)
                _OCR_FAILED = True
    return _OCR_ENGINE


def _run_ocr(frame: "np.ndarray") -> list[dict[str, Any]]:
    """Return ``[{text, score, box:{x,y,w,h}}]`` using Apple Vision (macOS) or RapidOCR."""
    if os.environ.get("SPONSURF_DISABLE_OCR", "") == "1" or not NUMPY_AVAILABLE:
        return []
    if APPLE_VISION_AVAILABLE and not _APPLE_VISION_FAILED:
        apple_items = _run_apple_vision_ocr(frame)
        if not _APPLE_VISION_FAILED:
            return apple_items
    engine = _get_ocr_engine()
    if engine is None:
        return []
    h, w = frame.shape[:2]
    scale = min(1.0, OCR_MAX_DIM / float(max(h, w)))
    small = frame
    if scale < 1.0 and CV2_AVAILABLE:
        small = cv2.resize(frame, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA)
    else:
        scale = 1.0
    try:
        with _OCR_LOCK:
            output = engine(small)
    except Exception as exc:  # pragma: no cover
        logger.debug("OCR failed: %s", exc)
        return []
    result = output[0] if isinstance(output, tuple) else output
    if result is None and hasattr(output, "txts") and hasattr(output, "boxes"):
        txts = getattr(output, "txts", None) or ()
        boxes_attr = getattr(output, "boxes", None) or ()
        scores_attr = getattr(output, "scores", None) or ()
        result = [
            [b, t, scores_attr[idx] if idx < len(scores_attr) else 1.0]
            for idx, (b, t) in enumerate(zip(boxes_attr, txts))
        ]
    items: list[dict[str, Any]] = []
    for item in result or []:
        try:
            box, text, raw_score = item[0], str(item[1]), item[2]
            score = float(raw_score)
            pts = np.asarray(box, dtype=np.float32).reshape(-1, 2) / scale
        except Exception:
            continue
        if not text.strip() or not math.isfinite(score) or score < OCR_MIN_SCORE:
            continue
        x0, y0 = pts.min(axis=0)
        x1, y1 = pts.max(axis=0)
        ix0 = max(0, min(w, int(round(float(x0)))))
        iy0 = max(0, min(h, int(round(float(y0)))))
        ix1 = max(ix0 + 1, min(w, int(round(float(x1)))))
        iy1 = max(iy0 + 1, min(h, int(round(float(y1)))))
        items.append(
            {
                "text": text.strip(),
                "score": score,
                "box": {"x": ix0, "y": iy0, "w": ix1 - ix0, "h": iy1 - iy0},
            }
        )
    return items


# --------------------------------------------------------------------------- #
# Stage-2 SigLIP Crop Verifier & 2-Hit Temporal Smoothing
# --------------------------------------------------------------------------- #


def _crop_with_padding(
    frame: "np.ndarray",
    box: dict[str, Any],
    pad_ratio: float = 0.10,
) -> Optional["np.ndarray"]:
    if frame is None or not isinstance(box, dict):
        return None
    fh, fw = frame.shape[:2]
    try:
        bx = float(box.get("x", 0))
        by = float(box.get("y", 0))
        bw = float(box.get("w", 0))
        bh = float(box.get("h", 0))
    except (TypeError, ValueError):
        return None
    if bw <= 0 or bh <= 0:
        return None
    pad_x = bw * pad_ratio
    pad_y = bh * pad_ratio
    x1 = max(0, min(fw, int(round(bx - pad_x))))
    y1 = max(0, min(fh, int(round(by - pad_y))))
    x2 = max(0, min(fw, int(round(bx + bw + pad_x))))
    y2 = max(0, min(fh, int(round(by + bh + pad_y))))
    if x2 - x1 < 4 or y2 - y1 < 4:
        return None
    crop = frame[y1:y2, x1:x2]
    return crop if crop.size > 0 else None


class SigLIPCropVerifier:
    """Optional Stage-2 SigLIP embedding verifier for borderline logo hits."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._model: Any = None
        self._preprocess: Any = None
        self._tokenizer: Any = None
        self._processor: Any = None
        self._torch: Any = None
        self._device: str = "cpu"
        self._backend: str = "none"
        self._failed: bool = False
        self._ref_cache: dict[str, Any] = {}

    @property
    def backend_name(self) -> str:
        if self._backend != "none":
            return self._backend
        if OPEN_CLIP_AVAILABLE:
            return "open_clip"
        if TRANSFORMERS_AVAILABLE:
            return "transformers"
        return "none"

    def is_enabled(self) -> bool:
        raw = os.environ.get("SPONSURF_SIGLIP_ENABLED", "true").strip().lower()
        if raw in ("0", "false", "no", "off"):
            return False
        if self._failed:
            return False
        return bool(SIGLIP_AVAILABLE and PIL_AVAILABLE and NUMPY_AVAILABLE)

    def _ensure_model(self) -> bool:
        if self._model is not None:
            return True
        if not self.is_enabled():
            return False
        with self._lock:
            if self._model is not None:
                return True
            if self._failed:
                return False
            try:
                import torch  # type: ignore[import-not-found]

                self._torch = torch
                self._device = "cuda" if torch.cuda.is_available() else "cpu"
                if OPEN_CLIP_AVAILABLE:
                    import open_clip  # type: ignore[import-not-found]

                    model_name = os.environ.get("SPONSURF_SIGLIP_MODEL", "ViT-B-16-SigLIP")
                    pretrained = os.environ.get("SPONSURF_SIGLIP_PRETRAINED", "webli")
                    model, _, preprocess = open_clip.create_model_and_transforms(
                        model_name, pretrained=pretrained, device=self._device
                    )
                    model.eval()
                    self._model = model
                    self._preprocess = preprocess
                    self._tokenizer = open_clip.get_tokenizer(model_name)
                    self._backend = "open_clip"
                    return True
                if TRANSFORMERS_AVAILABLE:
                    from transformers import AutoModel, AutoProcessor  # type: ignore[import-not-found]

                    model_id = os.environ.get(
                        "SPONSURF_SIGLIP_MODEL", "google/siglip-base-patch16-224"
                    )
                    local_only = os.environ.get("SPONSURF_OFFLINE", "") == "1"
                    processor = AutoProcessor.from_pretrained(model_id, local_files_only=local_only)
                    model = AutoModel.from_pretrained(model_id, local_files_only=local_only)
                    model.to(self._device)
                    model.eval()
                    self._processor = processor
                    self._model = model
                    self._backend = "transformers"
                    return True
            except Exception as exc:
                logger.warning("SigLIP verifier unavailable, disabling Stage-2 check: %s", exc)
                self._failed = True
                return False
        return False

    def _encode_image(self, crop_bgr: "np.ndarray") -> Optional[Any]:
        if not PIL_AVAILABLE or crop_bgr is None or crop_bgr.size == 0:
            return None
        pil_img = Image.fromarray(np.ascontiguousarray(crop_bgr[:, :, ::-1]))
        torch = self._torch
        with torch.no_grad():
            if self._backend == "open_clip":
                tensor = self._preprocess(pil_img).unsqueeze(0).to(self._device)
                feats = self._model.encode_image(tensor)
            elif self._backend == "transformers":
                inputs = self._processor(images=pil_img, return_tensors="pt").to(self._device)
                feats = self._model.get_image_features(**inputs)
            else:
                return None
            feats = feats / feats.norm(dim=-1, keepdim=True).clamp(min=1e-6)
            return feats[0].detach().cpu().numpy()

    def _encode_text(self, prompt: str) -> Optional[Any]:
        torch = self._torch
        with torch.no_grad():
            if self._backend == "open_clip":
                tokens = self._tokenizer([prompt]).to(self._device)
                feats = self._model.encode_text(tokens)
            elif self._backend == "transformers":
                inputs = self._processor(text=[prompt], padding="max_length", return_tensors="pt").to(self._device)
                feats = self._model.get_text_features(**inputs)
            else:
                return None
            feats = feats / feats.norm(dim=-1, keepdim=True).clamp(min=1e-6)
            return feats[0].detach().cpu().numpy()

    def _cache_reference(self, key, value):
        with self._lock:
            if len(self._ref_cache) >= 256:
                self._ref_cache.pop(next(iter(self._ref_cache)))
            self._ref_cache[key] = value

    def verify_crop(
        self,
        crop_bgr: Optional["np.ndarray"],
        brand: dict[str, Any],
        reference_logo_path: Optional[Path] = None,
    ) -> dict[str, Any]:
        """Verify a borderline logo crop via SigLIP similarity. Graceful no-op if disabled."""
        if not self.is_enabled() or crop_bgr is None:
            return {"verified": True, "score": 0.0, "backend": "none", "skipped": True}
        if not self._ensure_model():
            return {"verified": True, "score": 0.0, "backend": "none", "skipped": True}

        try:
            crop_emb = self._encode_image(crop_bgr)
            if crop_emb is None:
                return {"verified": True, "score": 0.0, "backend": self._backend, "skipped": True}

            ref_emb = None
            threshold = SIGLIP_TEXT_SIM_THRESHOLD
            if reference_logo_path is not None and reference_logo_path.is_file():
                cache_key = str(reference_logo_path.resolve())
                ref_emb = self._ref_cache.get(cache_key)
                if ref_emb is None:
                    ref_bgr = _read_image_unchanged(reference_logo_path)
                    if ref_bgr is not None:
                        ref_emb = self._encode_image(ref_bgr)
                        if ref_emb is not None:
                            self._cache_reference(cache_key, ref_emb)
                if ref_emb is not None:
                    threshold = SIGLIP_IMAGE_SIM_THRESHOLD

            if ref_emb is None:
                brand_name = str(brand.get("name") or brand.get("id") or "sponsor")
                prompt_key = f"text:{brand_name.lower()}"
                ref_emb = self._ref_cache.get(prompt_key)
                if ref_emb is None:
                    ref_emb = self._encode_text(f"a logo of {brand_name}")
                    if ref_emb is not None:
                        self._cache_reference(prompt_key, ref_emb)

            if ref_emb is None:
                return {"verified": True, "score": 0.0, "backend": self._backend, "skipped": True}

            sim = float(np.dot(crop_emb, ref_emb))
            return {
                "verified": sim >= threshold,
                "score": round(_clamp01(sim), 4),
                "backend": self._backend,
                "skipped": False,
            }
        except Exception as exc:  # pragma: no cover - runtime safety
            logger.warning("SigLIP crop verification failed, skipping: %s", exc)
            self._failed = True
            return {"verified": True, "score": 0.0, "backend": "none", "skipped": True}


_SIGLIP_VERIFIER = SigLIPCropVerifier()


class TemporalDetectionSmoother:
    """Thread-safe consecutive-hit temporal smoother to eliminate strobe flicker."""

    def __init__(self, min_hits: int = 2, window_sec: float = 5.0) -> None:
        self._lock = threading.Lock()
        self._min_hits = max(1, int(min_hits))
        self._window_sec = float(window_sec)
        self._sources: dict[tuple[str, str], dict[str, Any]] = {}

    def reset_source(self, source_id: str) -> None:
        with self._lock:
            self._sources.pop((tenant.get(), str(source_id)), None)

    def reset_all(self) -> None:
        with self._lock:
            self._sources.clear()

    def filter_hits(
        self,
        source_id: str,
        hits: dict[str, dict[str, Any]],
        *,
        now_ts: Optional[float] = None,
        min_hits: Optional[int] = None,
    ) -> tuple[dict[str, dict[str, Any]], list[str]]:
        target_hits = max(1, int(min_hits if min_hits is not None else self._min_hits))
        if target_hits <= 1:
            return dict(hits), []

        now = time.monotonic() if now_ts is None else float(now_ts)
        src_key = (tenant.get(), str(source_id))
        with self._lock:
            if src_key not in self._sources and len(self._sources) >= 1024:
                self._sources.pop(next(iter(self._sources)))
            state = self._sources.setdefault(src_key, {"frame_seq": 0, "brands": {}})
            state["frame_seq"] += 1
            seq = state["frame_seq"]
            brand_states: dict[str, dict[str, Any]] = state["brands"]

            confirmed: dict[str, dict[str, Any]] = {}
            suppressed: list[str] = []

            # Reset brands absent on this frame so [hit, miss, hit] never triggers
            for bid in list(brand_states.keys()):
                if bid not in hits:
                    del brand_states[bid]

            for bid, entry in hits.items():
                prev = brand_states.get(bid)
                if (
                    prev is not None
                    and prev["last_seq"] == seq - 1
                    and (now - prev["last_ts"]) <= self._window_sec
                ):
                    streak = prev["streak"] + 1
                else:
                    streak = 1
                brand_states[bid] = {"streak": streak, "last_seq": seq, "last_ts": now}
                if streak >= target_hits:
                    confirmed[bid] = entry
                else:
                    suppressed.append(bid)

            return confirmed, suppressed


temporal_smoother = TemporalDetectionSmoother(min_hits=2)


def reset_temporal_smoother(source_id: Optional[str] = None) -> None:
    """Reset temporal smoothing state for ``source_id`` or all sources."""
    if source_id is None:
        temporal_smoother.reset_all()
    else:
        temporal_smoother.reset_source(source_id)


# --------------------------------------------------------------------------- #
# People detection (HOG)
# --------------------------------------------------------------------------- #

_TLS = threading.local()


def _get_hog() -> Any:
    hog = getattr(_TLS, "hog", None)
    if hog is None:
        hog = cv2.HOGDescriptor()
        getter = getattr(cv2, "HOGDescriptor_getDefaultPeopleDetector", None) or cv2.HOGDescriptor.getDefaultPeopleDetector
        hog.setSVMDetector(getter())
        _TLS.hog = hog
    return hog


def _iou(a: tuple[float, float, float, float], b: tuple[float, float, float, float]) -> float:
    ax0, ay0, aw, ah = a
    bx0, by0, bw, bh = b
    ix = max(0.0, min(ax0 + aw, bx0 + bw) - max(ax0, bx0))
    iy = max(0.0, min(ay0 + ah, by0 + bh) - max(ay0, by0))
    inter = ix * iy
    union = aw * ah + bw * bh - inter
    return inter / union if union > 0 else 0.0


def _nms(rects: list[tuple[float, float, float, float]], scores: list[float], overlap: float) -> list[int]:
    order = sorted(range(len(rects)), key=lambda i: -scores[i])
    keep: list[int] = []
    for i in order:
        if all(_iou(rects[i], rects[j]) <= overlap for j in keep):
            keep.append(i)
    return keep


def _detect_people(frame: "np.ndarray") -> list[dict[str, Any]]:
    """Detect people using Apple Vision (macOS) / OpenCV Haar / HOG fallback."""
    if _people_mod is not None:
        try:
            detected = _people_mod.detect_people(frame)
            if detected:
                return detected
        except Exception as exc:  # pragma: no cover
            logger.debug("people module failed: %s", exc)
    if not HOG_AVAILABLE:
        return []
    h, w = frame.shape[:2]
    scale = min(1.0, HOG_MAX_WIDTH / float(w))
    small = frame if scale >= 1.0 else cv2.resize(
        frame, (max(1, round(w * scale)), max(1, round(h * scale))), interpolation=cv2.INTER_AREA
    )
    if small.shape[0] < 128 or small.shape[1] < 64:
        return []
    try:
        rects, weights = _get_hog().detectMultiScale(small, winStride=(8, 8), padding=(8, 8), scale=1.05)
        _TLS.used_hog = True
    except Exception as exc:  # pragma: no cover
        logger.debug("HOG failed: %s", exc)
        return []
    rects = np.asarray(rects, dtype=np.float32).reshape(-1, 4)
    weights = np.asarray(weights, dtype=np.float32).ravel()
    cand = [(tuple(map(float, r)), float(wt)) for r, wt in zip(rects, weights) if wt >= HOG_MIN_WEIGHT]
    if not cand:
        return []
    keep = _nms([c[0] for c in cand], [c[1] for c in cand], HOG_NMS_OVERLAP)
    people: list[dict[str, Any]] = []
    for i in keep:
        (x, y, bw, bh), weight = cand[i]
        x0, y0 = max(0, int(x / scale)), max(0, int(y / scale))
        x1, y1 = min(w, int((x + bw) / scale)), min(h, int((y + bh) / scale))
        people.append(
            {
                "x": x0,
                "y": y0,
                "w": max(1, x1 - x0),
                "h": max(1, y1 - y0),
                "confidence": round(_clamp01(1.0 - math.exp(-weight)), 4),
            }
        )
    people.sort(key=lambda p: (p["x"], p["y"]))
    return people


# --------------------------------------------------------------------------- #
# Evidence rendering
# --------------------------------------------------------------------------- #


def _annotate(frame: "np.ndarray", boxes: list[dict[str, Any]], header: str) -> "np.ndarray":
    if not CV2_AVAILABLE:
        return _annotate_pil(frame, boxes, header)
    img = frame.copy()
    h, w = img.shape[:2]
    thickness = max(2, round(min(h, w) / 360))
    font = cv2.FONT_HERSHEY_SIMPLEX
    font_scale = max(0.45, min(h, w) / 900.0)
    text_th = max(1, thickness - 1)

    for box in boxes:
        color = _BOX_COLORS.get(box.get("kind", ""), (255, 255, 255))
        x, y, bw, bh = int(box["x"]), int(box["y"]), int(box["w"]), int(box["h"])
        cv2.rectangle(img, (x, y), (x + bw, y + bh), color, thickness, cv2.LINE_AA)
        label = _ascii(f"{box.get('label', box.get('kind', ''))} {float(box.get('confidence', 0.0)):.0%}")
        (tw, th), base = cv2.getTextSize(label, font, font_scale, text_th)
        ly = y - 4 if y - th - base - 6 > 0 else y + th + base + 4
        cv2.rectangle(img, (x, ly - th - base - 2), (x + tw + 6, ly + 2), color, -1)
        cv2.putText(img, label, (x + 3, ly - base), font, font_scale, (20, 20, 20), text_th, cv2.LINE_AA)

    # Header bar
    header = _ascii(header)
    (tw, th), base = cv2.getTextSize(header, font, font_scale, text_th)
    bar_h = th + base + 12
    overlay = img.copy()
    cv2.rectangle(overlay, (0, 0), (w, bar_h), (20, 22, 23), -1)
    img = cv2.addWeighted(overlay, 0.72, img, 0.28, 0)
    cv2.putText(img, header, (8, bar_h - base - 6), font, font_scale, (240, 240, 240), text_th, cv2.LINE_AA)
    return img


def _annotate_pil(frame: "np.ndarray", boxes: list[dict[str, Any]], header: str) -> "np.ndarray":
    if not PIL_AVAILABLE:
        return frame.copy()
    im = Image.fromarray(np.ascontiguousarray(frame[:, :, ::-1]))
    draw = ImageDraw.Draw(im)
    for box in boxes:
        b, g, r = _BOX_COLORS.get(box.get("kind", ""), (255, 255, 255))
        x, y, bw, bh = int(box["x"]), int(box["y"]), int(box["w"]), int(box["h"])
        draw.rectangle([x, y, x + bw, y + bh], outline=(r, g, b), width=3)
        draw.text((x + 3, max(0, y - 12)), _ascii(str(box.get("label", ""))), fill=(r, g, b))
    draw.rectangle([0, 0, im.width, 18], fill=(23, 22, 20))
    draw.text((6, 3), _ascii(header), fill=(240, 240, 240))
    return np.ascontiguousarray(np.asarray(im)[:, :, ::-1])


def _save_protected_evidence(frame, boxes, header, source_id) -> Optional[str]:
    try:
        protected = _privacy.blur_faces_and_heads(frame, boxes)
        if protected is not None:
            return _save_evidence(_annotate(protected, boxes, header), source_id)
    except Exception:
        logger.warning("Evidence redaction or encoding failed")
    return None


def _save_evidence(image: "np.ndarray", source_id: str) -> Optional[str]:
    try:
        out_dir = _evidence_dir()
        out_dir.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
        filename = f"{_safe_token(source_id)}_{stamp}_{uuid.uuid4().hex[:8]}.jpg"
        path = out_dir / filename
        if CV2_AVAILABLE:
            ok, buf = cv2.imencode(".jpg", image, [int(cv2.IMWRITE_JPEG_QUALITY), JPEG_QUALITY])
            if not ok:
                return None
            path.write_bytes(buf.tobytes())
        elif PIL_AVAILABLE:
            Image.fromarray(np.ascontiguousarray(image[:, :, ::-1])).save(path, "JPEG", quality=JPEG_QUALITY)
        else:
            return None
        return f"/media/evidence/{filename}"
    except Exception as exc:
        logger.warning("could not save evidence: %s", exc)
        return None


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #


def _resolve_template_path(url_or_path: str) -> Optional[Path]:
    raw = str(url_or_path or "").strip()
    if not raw:
        return None
    if raw.startswith("/media/logos/"):
        p = _logos_dir() / Path(unquote(raw.split("/media/logos/", 1)[1])).name
        return p if p.is_file() else None
    if raw.startswith("/media/evidence/"):
        p = _evidence_dir() / Path(unquote(raw.split("/media/evidence/", 1)[1])).name
        return p if p.is_file() else None
    p = Path(raw)
    return p if p.is_file() else None


def _empty_result(info: dict[str, Any]) -> dict[str, Any]:
    return {
        "detections": [],
        "uncertain": [],
        "boxes": [],
        "people_count": 0,
        "evidence_url": None,
        "engine_info": info,
    }


def analyze_frame(
    frame_input: Any,
    brands: Optional[Iterable[Any]],
    source_id: str,
    save_evidence: bool = True,
    *,
    stand_brand_id: Optional[str] = None,
    frame_duration_sec: float = 1.0,
    run_logos: bool = True,
    run_ocr: bool = True,
    detect_people: bool = True,
    evidence_only_on_hits: bool = False,
    band_uncertain: bool = False,
    temporal_smoothing: Optional[bool] = None,
    min_temporal_hits: int = 2,
    now_ts: Optional[float] = None,
) -> dict[str, Any]:
    """Analyse a single frame (encoded image bytes or a BGR numpy array).

    Returns ``{detections, boxes, people_count, evidence_url, engine_info}``.
    ``logo_screentime`` detections carry ``frame_duration_sec`` as value;
    ``stand_people`` detections are attributed to ``stand_brand_id`` if given,
    else to brands visible in the frame, else to the only brand passed in.
    """
    t_start = time.perf_counter()
    info = _base_engine_info()
    result = _empty_result(info)
    norm = normalize_brands(brands)
    brand_by_id = {b["id"]: b for b in norm}

    frame = decode_frame(frame_input)
    if frame is None:
        info["error"] = "could not decode frame" if NUMPY_AVAILABLE else "numpy is not installed"
        return result
    fh, fw = frame.shape[:2]
    info["frame_size"] = {"width": int(fw), "height": int(fh)}
    timings: dict[str, float] = {}

    boxes: list[dict[str, Any]] = []
    uncertain: list[dict[str, Any]] = []
    hits: dict[str, dict[str, Any]] = {}

    rules_by_brand: dict[str, dict[str, list[str]]] = {}
    if _learning is not None:
        try:
            rules_by_brand = _learning.load_brand_learning_rules()
        except Exception:
            rules_by_brand = {}

    # Enrich normalized brands with learned positive OCR keywords
    if rules_by_brand and norm:
        for b in norm:
            extra_kw = rules_by_brand.get(b["id"], {}).get("positive_keywords") or []
            if extra_kw:
                existing_l = {str(k).lower() for k in b.get("keywords", [])}
                b["keywords"] = list(b.get("keywords", [])) + [
                    k for k in extra_kw if str(k).lower() not in existing_l
                ]

    def _hit(brand: dict[str, Any], confidence: float, method: str) -> dict[str, Any]:
        entry = hits.setdefault(brand["id"], {"brand": brand, "confidence": 0.0, "methods": [], "meta": {}})
        entry["confidence"] = max(entry["confidence"], confidence)
        if method not in entry["methods"]:
            entry["methods"].append(method)
        return entry

    def _norm_bbox(box_dict: dict[str, Any]) -> list[float]:
        bx = max(0.0, min(1.0, float(box_dict.get("x", 0)) / max(1.0, float(fw))))
        by = max(0.0, min(1.0, float(box_dict.get("y", 0)) / max(1.0, float(fh))))
        bw = max(0.0, min(1.0 - bx, float(box_dict.get("w", 0)) / max(1.0, float(fw))))
        bh = max(0.0, min(1.0 - by, float(box_dict.get("h", 0)) / max(1.0, float(fh))))
        return [round(bx, 4), round(by, 4), round(bw, 4), round(bh, 4)]

    # 1) Logo matching (primary logo + learned positive templates) ----------
    t = time.perf_counter()
    logos_checked, logos_missing = 0, []
    siglip_rejected = 0
    if run_logos and CV2_AVAILABLE and norm:
        logo_jobs: list[tuple[dict[str, Any], list[tuple[dict[str, Any], bool, Optional[Path]]]]] = []
        for brand in norm:
            brand_entries: list[tuple[dict[str, Any], bool, Optional[Path]]] = []
            primary_path = _resolve_logo_path(brand)
            if primary_path is not None:
                primary_entry = _load_logo_features(primary_path)
                if primary_entry is not None:
                    brand_entries.append((primary_entry, False, primary_path))
            learned_urls = (rules_by_brand.get(brand["id"], {}).get("positive_templates") or [])[:12]
            for tmpl_url in learned_urls:
                tmpl_path = _resolve_template_path(tmpl_url)
                if tmpl_path is not None:
                    tmpl_entry = _load_logo_features(tmpl_path)
                    if tmpl_entry is not None:
                        brand_entries.append((tmpl_entry, True, tmpl_path))
            if not brand_entries:
                logos_missing.append(brand["id"])
            else:
                logo_jobs.append((brand, brand_entries))

        if logo_jobs:
            frame_pts, frame_des = _frame_features(frame)
            for brand, entries in logo_jobs:
                logos_checked += 1
                best_match: Optional[dict[str, Any]] = None
                best_is_learned = False
                best_logo_path: Optional[Path] = None
                for entry, is_learned, entry_path in entries:
                    match = _match_logo(entry, frame_pts, frame_des, frame.shape)
                    if not match:
                        continue
                    eff_conf = min(
                        1.0,
                        match["confidence"] + (_learning.LEARNED_TEMPLATE_BOOST if (is_learned and _learning) else 0.0),
                    )
                    if best_match is None or eff_conf > best_match["confidence"]:
                        best_match = {**match, "confidence": round(eff_conf, 4)}
                        best_is_learned = is_learned
                        best_logo_path = entry_path
                if not best_match:
                    continue

                neg_hashes = rules_by_brand.get(brand["id"], {}).get("negative_hashes") or []
                if _learning is not None and neg_hashes:
                    cand_crop = _learning.crop_region(frame, best_match["box"])
                    if _learning.is_visually_suppressed(cand_crop, neg_hashes):
                        continue

                siglip_meta: Optional[dict[str, Any]] = None
                if (
                    SIGLIP_MIN_CONF <= best_match["confidence"] <= SIGLIP_MAX_CONF
                    and _SIGLIP_VERIFIER.is_enabled()
                ):
                    crop = _crop_with_padding(frame, best_match["box"])
                    verdict = _SIGLIP_VERIFIER.verify_crop(
                        crop, brand, reference_logo_path=best_logo_path
                    )
                    if not verdict.get("skipped", True):
                        if not verdict.get("verified", True):
                            siglip_rejected += 1
                            continue
                        s_score = float(verdict.get("score", 0.0))
                        best_match["confidence"] = round(
                            _clamp01(
                                max(
                                    best_match["confidence"],
                                    0.5 * best_match["confidence"] + 0.5 * s_score,
                                )
                            ),
                            4,
                        )
                        siglip_meta = {
                            "verified": True,
                            "score": round(s_score, 4),
                            "backend": verdict.get("backend", "siglip"),
                        }

                band = (
                    _learning.classify_confidence(best_match["confidence"], is_learned_template=False)
                    if (_learning is not None and band_uncertain)
                    else "accept"
                )
                if band == "uncertain":
                    crop_url = _learning.save_detection_crop(frame, best_match["box"]) if _learning else None
                    uncertain.append(
                        {
                            "brand_id": brand["id"],
                            "brand_name": brand["name"],
                            "kind": "logo_screentime",
                            "value": max(0.5, float(frame_duration_sec)),
                            "confidence": best_match["confidence"],
                            "method": "orb",
                            "matched_text": None,
                            "box": best_match["box"],
                            "bbox": _norm_bbox(best_match["box"]),
                            "crop_url": crop_url,
                        }
                    )
                    boxes.append(
                        {
                            "kind": "uncertain",
                            "label": f"{brand['name']} (?)",
                            "brand_id": brand["id"],
                            **best_match["box"],
                            "confidence": best_match["confidence"],
                        }
                    )
                elif band == "accept":
                    boxes.append(
                        {
                            "kind": "logo",
                            "label": brand["name"],
                            "brand_id": brand["id"],
                            **best_match["box"],
                            "confidence": best_match["confidence"],
                        }
                    )
                    h = _hit(brand, best_match["confidence"], "orb_learned" if best_is_learned else "orb")
                    h["meta"]["orb"] = {
                        "good_matches": best_match["good_matches"],
                        "inliers": best_match["inliers"],
                        "learned_template": best_is_learned,
                    }
                    if siglip_meta is not None:
                        h["meta"]["siglip"] = siglip_meta
    info["logos_checked"] = logos_checked
    info["logos_missing"] = logos_missing
    if siglip_rejected:
        info["siglip_rejected"] = siglip_rejected
    timings["logo_ms"] = round((time.perf_counter() - t) * 1000, 2)

    # 2) OCR keyword matching -----------------------------------------------
    t = time.perf_counter()
    ocr_texts: list[str] = []
    if run_ocr and norm:
        ocr_thresh = 72 if band_uncertain else TEXT_MATCH_THRESHOLD
        for item in _run_ocr(frame):
            ocr_texts.append(item["text"])
            for m in match_brands_in_text(item["text"], norm, threshold=ocr_thresh):
                brand = brand_by_id[m["brand_id"]]
                b_rules = rules_by_brand.get(brand["id"], {})
                neg_kw = b_rules.get("negative_keywords") or []
                neg_hashes = b_rules.get("negative_hashes") or []
                if _learning is not None and neg_kw and _learning.is_text_suppressed(item["text"], neg_kw):
                    continue
                if _learning is not None and neg_hashes:
                    cand_crop = _learning.crop_region(frame, item["box"])
                    if _learning.is_visually_suppressed(cand_crop, neg_hashes):
                        continue

                conf = round(_clamp01(m["score"] * float(item.get("score", 1.0))), 4)
                band = (
                    _learning.classify_confidence(conf, is_learned_template=False)
                    if (_learning is not None and band_uncertain)
                    else "accept"
                )
                if band == "uncertain":
                    crop_url = _learning.save_detection_crop(frame, item["box"]) if _learning else None
                    uncertain.append(
                        {
                            "brand_id": brand["id"],
                            "brand_name": brand["name"],
                            "kind": "logo_screentime",
                            "value": max(0.5, float(frame_duration_sec)),
                            "confidence": conf,
                            "method": "ocr",
                            "matched_text": item["text"],
                            "box": item["box"],
                            "bbox": _norm_bbox(item["box"]),
                            "crop_url": crop_url,
                        }
                    )
                    boxes.append(
                        {
                            "kind": "uncertain",
                            "label": f"{brand['name']} (?)",
                            "brand_id": brand["id"],
                            **item["box"],
                            "confidence": conf,
                        }
                    )
                elif band == "accept":
                    boxes.append(
                        {"kind": "text", "label": f"{brand['name']} (text)", "brand_id": brand["id"],
                         **item["box"], "confidence": conf}
                    )
                    h = _hit(brand, conf, "ocr")
                    h["meta"].setdefault("ocr_terms", []).append(item["text"])
    info["ocr_texts"] = ocr_texts[:50]
    timings["ocr_ms"] = round((time.perf_counter() - t) * 1000, 2)

    # 2b) Optional 2-hit temporal smoothing to eliminate strobe flicker -----
    use_smoothing = (
        bool(temporal_smoothing)
        if temporal_smoothing is not None
        else os.environ.get("SPONSURF_TEMPORAL_SMOOTHING", "0").strip().lower()
        in ("1", "true", "yes", "on")
    )
    if use_smoothing:
        hits, suppressed_brands = temporal_smoother.filter_hits(
            source_id, hits, now_ts=now_ts, min_hits=min_temporal_hits
        )
        if suppressed_brands:
            suppressed_set = set(suppressed_brands)
            boxes = [
                bx
                for bx in boxes
                if not (
                    bx.get("kind") in ("logo", "text")
                    and bx.get("brand_id") in suppressed_set
                )
            ]
        info["temporal_smoothing"] = {
            "enabled": True,
            "min_hits": max(1, int(min_temporal_hits)),
            "suppressed_brands": suppressed_brands,
        }

    # 3) People ---------------------------------------------------------------
    t = time.perf_counter()
    _TLS.used_hog = False
    people = _detect_people(frame) if detect_people else []
    for p in people:
        boxes.append({"kind": "person", "label": "person", "brand_id": None, **p})
    result["people_count"] = len(people)
    people_backend = "disabled" if not detect_people else (
        _people_mod.get_people_detector_name()
        if _people_mod is not None
        else ("hog" if HOG_AVAILABLE else "unavailable")
    )
    info["people_detector"] = "hog" if _TLS.used_hog else people_backend
    timings["people_ms"] = round((time.perf_counter() - t) * 1000, 2)

    # 4) Detections -------------------------------------------------------------
    detections: list[dict[str, Any]] = []
    for entry in hits.values():
        meta = {"methods": entry["methods"], "frame_size": info["frame_size"], **entry["meta"]}
        detections.append(
            build_detection(entry["brand"], "logo_screentime", max(0.0, float(frame_duration_sec)),
                            entry["confidence"], source_id, metadata=meta)
        )
    if people:
        if stand_brand_id:
            targets = [brand_by_id.get(str(stand_brand_id)) or {"id": str(stand_brand_id), "name": None}]
        elif hits:
            targets = [e["brand"] for e in hits.values()]
        elif len(norm) == 1:
            targets = norm
        else:
            targets = []
        avg_conf = sum(p["confidence"] for p in people) / len(people)
        for brand in targets:
            detections.append(
                build_detection(brand, "stand_people", len(people), avg_conf, source_id,
                                metadata={"method": people_backend, "boxes": len(people)})
            )

    # 5) Evidence ------------------------------------------------------------------
    if save_evidence and (not evidence_only_on_hits or detections or boxes or uncertain):
        t = time.perf_counter()
        header = f"SPONSURF | {source_id} | logos: {len(hits)} | people: {len(people)}"
        url = _save_protected_evidence(frame, boxes, header, source_id)
        result["evidence_url"] = url
        for det in detections:
            det["evidence_url"] = url
        for unc in uncertain:
            unc["evidence_url"] = url
        timings["evidence_ms"] = round((time.perf_counter() - t) * 1000, 2)

    timings["total_ms"] = round((time.perf_counter() - t_start) * 1000, 2)
    info["timings_ms"] = timings
    result["detections"] = detections
    result["uncertain"] = uncertain
    result["boxes"] = boxes
    return result


def analyze_video_file(
    video_path: Any,
    brands: Optional[Iterable[Any]],
    source_id: str,
    sample_every_sec: float = 2.0,
    max_frames: int = 20,
    *,
    save_evidence: bool = True,
    stand_brand_id: Optional[str] = None,
    run_ocr: bool = True,
) -> dict[str, Any]:
    """Sample a video file and aggregate logo screentime + stand visitors.

    Each sampled frame stands for ``sample_every_sec`` seconds of footage, so a
    brand's ``logo_screentime`` value is the sum of intervals where it was seen.
    ``stand_people`` reports the peak visitor count (average in metadata).
    One evidence JPEG is saved for the most informative sampled frame.
    """
    t_start = time.perf_counter()
    info = _base_engine_info()
    result = _empty_result(info)
    result["timeline"] = []
    if not CV2_AVAILABLE:
        info["error"] = "opencv is not installed"
        return result
    path = Path(str(video_path))
    if not path.is_file():
        info["error"] = f"video not found: {path.name}"
        return result
    norm = normalize_brands(brands)

    cap = cv2.VideoCapture(str(path))

    logo_agg: dict[str, dict[str, Any]] = {}
    people_agg: dict[str, dict[str, Any]] = {}
    best: Optional[tuple[float, Any, list[dict[str, Any]], int]] = None
    sampled = 0
    try:
        if not cap.isOpened():
            info["error"] = "could not open video"
            return result
        fps = float(cap.get(cv2.CAP_PROP_FPS) or 0.0)
        if not fps or math.isnan(fps) or fps <= 0 or fps > 1000:
            fps = 25.0
            info["fps_assumed"] = True
        total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
        step = max(1, int(round(fps * max(0.05, float(sample_every_sec)))))
        interval = step / fps
        max_frames = max(1, int(max_frames))
        info.update({"fps": round(fps, 3), "total_frames": total_frames, "sample_interval_sec": round(interval, 3)})
        if total_frames > 0:
            info["duration_sec"] = round(total_frames / fps, 3)

        idx = 0
        while sampled < max_frames:
            if idx % step == 0:
                ok, frame = cap.read()
                if not ok or frame is None:
                    break
                t_sec = idx / fps
                fr = analyze_frame(
                    frame, norm, source_id, save_evidence=False, stand_brand_id=stand_brand_id,
                    frame_duration_sec=interval, run_ocr=run_ocr,
                )
                sampled += 1
                seen: list[str] = []
                for det in fr["detections"]:
                    bid = det["brand_id"]
                    if det["kind"] == "logo_screentime":
                        agg = logo_agg.setdefault(
                            bid, {"brand": {"id": bid, "name": det["brand_name"]}, "seconds": 0.0, "frames": 0,
                                  "conf_sum": 0.0, "first": t_sec, "last": t_sec, "methods": set()}
                        )
                        agg["seconds"] += interval
                        agg["frames"] += 1
                        agg["conf_sum"] += det["confidence"]
                        agg["last"] = t_sec
                        agg["methods"].update(det["metadata"].get("methods", []))
                        seen.append(bid)
                    elif det["kind"] == "stand_people":
                        agg = people_agg.setdefault(
                            bid, {"brand": {"id": bid, "name": det["brand_name"]}, "peak": 0, "sum": 0,
                                  "frames": 0, "conf_sum": 0.0}
                        )
                        agg["peak"] = max(agg["peak"], int(det["value"]))
                        agg["sum"] += int(det["value"])
                        agg["frames"] += 1
                        agg["conf_sum"] += det["confidence"]
                result["people_count"] = max(result["people_count"], fr["people_count"])
                result["timeline"].append(
                    {"t_sec": round(t_sec, 3), "people_count": fr["people_count"], "brands": seen}
                )
                score = sum(d["confidence"] for d in fr["detections"] if d["kind"] == "logo_screentime") \
                    + 0.1 * fr["people_count"]
                if fr["boxes"] and (best is None or score > best[0]):
                    best = (score, frame.copy(), fr["boxes"], fr["people_count"])
            elif not cap.grab():
                break
            idx += 1
    finally:
        cap.release()

    info["frames_sampled"] = sampled
    duration = info.get("duration_sec")
    detections: list[dict[str, Any]] = []
    for agg in logo_agg.values():
        seconds = agg["seconds"] if not duration else min(agg["seconds"], float(duration))
        detections.append(
            build_detection(
                agg["brand"], "logo_screentime", round(seconds, 3), agg["conf_sum"] / agg["frames"], source_id,
                metadata={"method": "video_sampling", "methods": sorted(agg["methods"]),
                          "frames_detected": agg["frames"], "frames_sampled": sampled,
                          "first_seen_sec": round(agg["first"], 3), "last_seen_sec": round(agg["last"], 3),
                          "sample_interval_sec": info["sample_interval_sec"]},
            )
        )
    for agg in people_agg.values():
        detections.append(
            build_detection(
                agg["brand"], "stand_people", agg["peak"], agg["conf_sum"] / agg["frames"], source_id,
                metadata={"method": "hog_video", "peak_people": agg["peak"],
                          "avg_people": round(agg["sum"] / agg["frames"], 2),
                          "frames_with_people": agg["frames"], "frames_sampled": sampled},
            )
        )

    if save_evidence and best is not None:
        _, frame, boxes, people_n = best
        header = f"SPONSURF | {source_id} | video best frame | people: {people_n}"
        url = _save_protected_evidence(frame, boxes, header, source_id)
        result["evidence_url"] = url
        result["boxes"] = boxes
        for det in detections:
            det["evidence_url"] = url
    elif best is not None:
        result["boxes"] = best[2]

    result["detections"] = detections
    info["timings_ms"] = {"total_ms": round((time.perf_counter() - t_start) * 1000, 2)}
    return result


__all__ = [
    "CV2_AVAILABLE",
    "DETECTION_KINDS",
    "HOG_AVAILABLE",
    "OPEN_CLIP_AVAILABLE",
    "PIL_AVAILABLE",
    "RAPIDFUZZ_AVAILABLE",
    "RAPIDOCR_AVAILABLE",
    "SIGLIP_AVAILABLE",
    "SIGLIP_MAX_CONF",
    "SIGLIP_MIN_CONF",
    "SigLIPCropVerifier",
    "TRANSFORMERS_AVAILABLE",
    "TemporalDetectionSmoother",
    "analyze_frame",
    "analyze_video_file",
    "brand_terms",
    "build_detection",
    "clear_logo_cache",
    "compact_text",
    "decode_frame",
    "engine_capabilities",
    "load_brands_from_db",
    "match_brands_in_text",
    "normalize_brand",
    "normalize_brands",
    "reset_temporal_smoother",
    "temporal_smoother",
]
