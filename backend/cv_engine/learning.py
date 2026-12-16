"""Human-in-the-loop Active Learning primitives for SPONSURF CV.

Provides fast, zero-GPU self-improvement building blocks:
- 64-bit perceptual difference hashing (dHash) for hard-negative suppression
- Case-insensitive negative OCR keyword suppression
- Padded detection crop extraction & saving for visual review / template learning
- SQLite ``brand_learning_rules`` loader (positive templates, positive/negative keywords, negative hashes)
- Confidence banding (auto-accept vs uncertain review queue vs ignore) with learned-template boost
"""

from __future__ import annotations

import io
import re
import sqlite3
import uuid
from pathlib import Path
from typing import Any, Literal, Optional

try:
    import numpy as np

    NUMPY_AVAILABLE = True
except Exception:  # pragma: no cover
    np = None  # type: ignore[assignment]
    NUMPY_AVAILABLE = False

try:
    import cv2

    CV2_AVAILABLE = True
except Exception:  # pragma: no cover
    cv2 = None  # type: ignore[assignment]
    CV2_AVAILABLE = False

try:
    from PIL import Image

    PIL_AVAILABLE = True
except Exception:  # pragma: no cover
    Image = None  # type: ignore[assignment]
    PIL_AVAILABLE = False

import database

HIGH_CONFIDENCE_THRESHOLD: float = 0.78
UNCERTAIN_MIN_THRESHOLD: float = 0.38
LEARNED_TEMPLATE_BOOST: float = 0.05
DEFAULT_DHASH_MAX_DIST: int = 8

_WHITESPACE_RE = re.compile(r"\s+")
_ALNUM_RE = re.compile(r"[^a-z0-9]+")


def _normalize_text(text: str) -> str:
    return _WHITESPACE_RE.sub(" ", str(text or "").strip().lower())


def _compact_text(text: str) -> str:
    return _ALNUM_RE.sub("", str(text or "").lower())


def _to_grayscale_9x8(image_or_path: Any) -> Optional["np.ndarray"]:
    """Decode an image (ndarray, PIL Image, bytes, or path) to a (8, 9) uint8 grayscale array."""
    if not NUMPY_AVAILABLE:
        return None

    gray: Optional["np.ndarray"] = None

    if isinstance(image_or_path, (str, Path)):
        p = Path(image_or_path)
        if not p.is_file():
            return None
        if CV2_AVAILABLE:
            img = cv2.imread(str(p), cv2.IMREAD_GRAYSCALE)
            if img is not None and img.size > 0:
                gray = cv2.resize(img, (9, 8), interpolation=cv2.INTER_AREA)
        elif PIL_AVAILABLE:
            try:
                with Image.open(p) as pil:
                    gray = np.asarray(pil.convert("L").resize((9, 8)), dtype=np.uint8)
            except Exception:
                return None
    elif isinstance(image_or_path, (bytes, bytearray, memoryview)):
        raw = bytes(image_or_path)
        if not raw:
            return None
        if CV2_AVAILABLE:
            arr = np.frombuffer(raw, dtype=np.uint8)
            img = cv2.imdecode(arr, cv2.IMREAD_GRAYSCALE)
            if img is not None and img.size > 0:
                gray = cv2.resize(img, (9, 8), interpolation=cv2.INTER_AREA)
        elif PIL_AVAILABLE:
            try:
                with Image.open(io.BytesIO(raw)) as pil:
                    gray = np.asarray(pil.convert("L").resize((9, 8)), dtype=np.uint8)
            except Exception:
                return None
    elif PIL_AVAILABLE and isinstance(image_or_path, Image.Image):
        gray = np.asarray(image_or_path.convert("L").resize((9, 8)), dtype=np.uint8)
    else:
        try:
            arr = np.asarray(image_or_path)
        except Exception:
            return None
        if arr.size == 0 or arr.ndim not in (2, 3):
            return None
        if arr.dtype != np.uint8:
            arr = np.clip(np.nan_to_num(arr), 0, 255).astype(np.uint8)
        if arr.ndim == 3:
            if CV2_AVAILABLE:
                if arr.shape[2] == 4:
                    arr = cv2.cvtColor(arr, cv2.COLOR_BGRA2GRAY)
                elif arr.shape[2] >= 3:
                    arr = cv2.cvtColor(arr[:, :, :3], cv2.COLOR_BGR2GRAY)
                else:
                    arr = arr[:, :, 0]
            else:
                arr = arr[:, :, :3].mean(axis=2).astype(np.uint8)
        if CV2_AVAILABLE:
            gray = cv2.resize(arr, (9, 8), interpolation=cv2.INTER_AREA)
        elif PIL_AVAILABLE:
            gray = np.asarray(Image.fromarray(arr).resize((9, 8)), dtype=np.uint8)

    if gray is None or gray.shape != (8, 9):
        return None
    return gray


def compute_dhash(image_or_path: Any) -> Optional[str]:
    """Compute a 64-bit horizontal difference hash (16-char lowercase hex)."""
    gray = _to_grayscale_9x8(image_or_path)
    if gray is None:
        return None
    diff = gray[:, 1:] > gray[:, :-1]
    bits = 0
    for val in diff.flatten():
        bits = (bits << 1) | (1 if bool(val) else 0)
    return f"{bits:016x}"


def dhash_hamming(h1: str, h2: str) -> int:
    """Bitwise Hamming distance between two 16-char hex dHashes (64 if invalid)."""
    try:
        if not h1 or not h2:
            return 64
        v1 = int(str(h1).strip(), 16)
        v2 = int(str(h2).strip(), 16)
        return (v1 ^ v2).bit_count()
    except Exception:
        return 64


def is_visually_suppressed(
    crop_bgr: Any,
    negative_hashes: list[str],
    max_distance: int = DEFAULT_DHASH_MAX_DIST,
) -> bool:
    """Return True if crop_bgr visually matches any denied hard-negative dHash."""
    if not negative_hashes or crop_bgr is None:
        return False
    candidate = compute_dhash(crop_bgr)
    if not candidate:
        return False
    return any(dhash_hamming(candidate, nh) <= max_distance for nh in negative_hashes if nh)


def is_text_suppressed(text: str, negative_keywords: list[str]) -> bool:
    """Return True if OCR text matches any denied negative keyword for a brand."""
    norm_text = _normalize_text(text)
    compact_t = _compact_text(text)
    if not norm_text or not negative_keywords:
        return False
    for raw_neg in negative_keywords:
        neg = _normalize_text(raw_neg)
        if not neg:
            continue
        if neg == norm_text or neg in norm_text:
            return True
        neg_c = _compact_text(neg)
        if len(neg_c) >= 3 and neg_c == compact_t:
            return True
    return False


def crop_region(
    frame_bgr: Any,
    box: dict[str, Any],
    pad_ratio: float = 0.12,
) -> Optional["np.ndarray"]:
    """Extract a padded crop from frame_bgr using pixel {x,y,w,h} or normalized bbox."""
    if not NUMPY_AVAILABLE or frame_bgr is None:
        return None
    arr = np.asarray(frame_bgr)
    if arr.ndim < 2 or arr.size == 0:
        return None
    fh, fw = int(arr.shape[0]), int(arr.shape[1])
    if fh <= 0 or fw <= 0:
        return None

    x: float
    y: float
    w: float
    h: float
    if isinstance(box.get("bbox"), (list, tuple)) and len(box["bbox"]) == 4:
        nx, ny, nw, nh = [float(v) for v in box["bbox"]]
        x, y, w, h = nx * fw, ny * fh, nw * fw, nh * fh
    elif all(k in box for k in ("x", "y", "w", "h")):
        x, y, w, h = float(box["x"]), float(box["y"]), float(box["w"]), float(box["h"])
    else:
        return None

    if w <= 1 or h <= 1:
        return None

    pad_x = w * max(0.0, float(pad_ratio))
    pad_y = h * max(0.0, float(pad_ratio))
    x1 = max(0, int(round(x - pad_x)))
    y1 = max(0, int(round(y - pad_y)))
    x2 = min(fw, int(round(x + w + pad_x)))
    y2 = min(fh, int(round(y + h + pad_y)))
    if x2 - x1 < 4 or y2 - y1 < 4:
        return None
    return arr[y1:y2, x1:x2].copy()


def save_detection_crop(
    frame_bgr: Any,
    box: dict[str, Any],
    prefix: str = "crop",
) -> Optional[str]:
    """Save a cropped region JPEG into the tenant evidence directory and return /media/evidence/... URL."""
    from cv_engine import privacy

    try:
        protected = privacy.blur_faces_and_heads(frame_bgr, [box])
        crop = crop_region(protected, box)
    except Exception:
        return None
    if crop is None:
        return None
    database.media_dir(database.EVIDENCE_DIR).mkdir(parents=True, exist_ok=True)
    filename = f"{prefix}_{uuid.uuid4().hex[:12]}.jpg"
    out_path = database.media_dir(database.EVIDENCE_DIR) / filename

    if CV2_AVAILABLE:
        try:
            ok = cv2.imwrite(str(out_path), crop, [int(cv2.IMWRITE_JPEG_QUALITY), 88])
            if ok:
                return f"/media/evidence/{filename}"
        except Exception:
            pass

    if PIL_AVAILABLE:
        try:
            rgb = crop[:, :, ::-1] if crop.ndim == 3 and crop.shape[2] >= 3 else crop
            Image.fromarray(rgb).convert("RGB").save(str(out_path), format="JPEG", quality=88)
            return f"/media/evidence/{filename}"
        except Exception:
            pass

    return None


def load_brand_learning_rules(
    db_path: Optional[Path | str] = None,
) -> dict[str, dict[str, list[str]]]:
    """Read brand_learning_rules from the configured database grouped by brand_id.

    Returns ``{brand_id: {positive_templates, positive_keywords, negative_keywords, negative_hashes}}``.
    """
    path = Path(db_path) if db_path is not None else database.DB_PATH
    if db_path is not None and not path.is_file():
        return {}

    grouped: dict[str, dict[str, list[str]]] = {}
    conn = None
    try:
        if db_path is None:
            conn = database.get_connection()
        else:
            conn = sqlite3.connect(str(path), timeout=5.0)
            conn.row_factory = sqlite3.Row
        rows = conn.execute(
            "SELECT brand_id, rule_type, value FROM brand_learning_rules ORDER BY created_at DESC"
        ).fetchall()
    except sqlite3.OperationalError:
        return {}
    finally:
        if conn is not None:
            conn.close()

    key_map = {
        "positive_template": "positive_templates",
        "positive_keyword": "positive_keywords",
        "negative_keyword": "negative_keywords",
        "negative_hash": "negative_hashes",
    }
    for row in rows:
        bucket_key = key_map.get(str(row["rule_type"]))
        if not bucket_key:
            continue
        bid = str(row["brand_id"])
        val = str(row["value"] or "").strip()
        if not val:
            continue
        entry = grouped.setdefault(
            bid,
            {
                "positive_templates": [],
                "positive_keywords": [],
                "negative_keywords": [],
                "negative_hashes": [],
            },
        )
        if val not in entry[bucket_key]:
            entry[bucket_key].append(val)
    return grouped


def classify_confidence(
    confidence: float,
    is_learned_template: bool = False,
) -> Literal["accept", "uncertain", "ignore"]:
    """Band a confidence score into auto-accept, uncertain review queue, or ignore."""
    score = float(confidence or 0.0)
    if is_learned_template:
        score = min(1.0, score + LEARNED_TEMPLATE_BOOST)
    if score >= HIGH_CONFIDENCE_THRESHOLD:
        return "accept"
    if score >= UNCERTAIN_MIN_THRESHOLD:
        return "uncertain"
    return "ignore"
