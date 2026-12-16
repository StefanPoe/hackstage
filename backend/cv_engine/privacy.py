"""GDPR privacy utilities for blurring faces and upper-head regions on saved evidence."""

from __future__ import annotations

import logging
import os
import threading
from pathlib import Path
from typing import Any, Optional, Sequence

logger = logging.getLogger("sponsurf.cv_engine.privacy")

try:  # pragma: no cover - environment-dependent
    import numpy as np

    NUMPY_AVAILABLE = True
except Exception:  # pragma: no cover
    np = None  # type: ignore[assignment]
    NUMPY_AVAILABLE = False

try:  # pragma: no cover - environment-dependent
    import cv2

    CV2_AVAILABLE = NUMPY_AVAILABLE
except Exception:  # pragma: no cover
    cv2 = None  # type: ignore[assignment]
    CV2_AVAILABLE = False

try:  # pragma: no cover - environment-dependent
    from PIL import Image, ImageFilter

    PIL_AVAILABLE = True
except Exception:  # pragma: no cover
    Image = None  # type: ignore[assignment]
    ImageFilter = None  # type: ignore[assignment]
    PIL_AVAILABLE = False

_FACE_LOCK = threading.Lock()
_FACE_CASCADES: Optional[list[Any]] = None


def is_gdpr_face_blur_enabled() -> bool:
    """Return True when ``SPONSURF_GDPR_FACE_BLUR`` is enabled (default ``true``)."""
    raw = os.environ.get("SPONSURF_GDPR_FACE_BLUR", "true").strip().lower()
    return raw not in ("0", "false", "no", "off")


def _load_face_cascades() -> list[Any]:
    global _FACE_CASCADES
    if _FACE_CASCADES is not None:
        return _FACE_CASCADES
    with _FACE_LOCK:
        if _FACE_CASCADES is not None:
            return _FACE_CASCADES
        loaded: list[Any] = []
        if CV2_AVAILABLE:
            data_mod = getattr(cv2, "data", None)
            cascades_dir = getattr(data_mod, "haarcascades", None) if data_mod is not None else None
            if cascades_dir and hasattr(cv2, "CascadeClassifier"):
                for fname in (
                    "haarcascade_frontalface_default.xml",
                    "haarcascade_profileface.xml",
                ):
                    cpath = Path(cascades_dir) / fname
                    if cpath.is_file():
                        try:
                            clf = cv2.CascadeClassifier(str(cpath))
                            if clf is not None and not clf.empty():
                                loaded.append(clf)
                        except Exception as exc:  # pragma: no cover
                            logger.debug("Could not load Haar face cascade %s: %s", fname, exc)
        _FACE_CASCADES = loaded
        return _FACE_CASCADES


def extract_head_regions(
    frame_w: int,
    frame_h: int,
    boxes: Optional[Sequence[dict[str, Any]]] = None,
) -> list[tuple[int, int, int, int]]:
    """Extract upper-head pixel regions ``(x1, y1, x2, y2)`` from person boxes."""
    if frame_w <= 0 or frame_h <= 0 or not boxes:
        return []
    regions: list[tuple[int, int, int, int]] = []
    for box in boxes:
        if not isinstance(box, dict):
            continue
        if box.get("kind") not in ("person", "stand_people"):
            continue

        x1 = y1 = x2 = y2 = 0
        bbox = box.get("bbox")
        if isinstance(bbox, (list, tuple)) and len(bbox) == 4:
            try:
                bx, by, bw, bh = (float(bbox[0]), float(bbox[1]), float(bbox[2]), float(bbox[3]))
                x1 = int(round(bx * frame_w))
                y1 = int(round(by * frame_h))
                x2 = int(round((bx + bw) * frame_w))
                y2 = int(round((by + bh) * frame_h))
            except (TypeError, ValueError):
                continue
        elif all(k in box for k in ("x", "y", "w", "h")):
            try:
                bx, by, bw, bh = (float(box["x"]), float(box["y"]), float(box["w"]), float(box["h"]))
                x1 = int(round(bx))
                y1 = int(round(by))
                x2 = int(round(bx + bw))
                y2 = int(round(by + bh))
            except (TypeError, ValueError):
                continue
        else:
            continue

        x1 = max(0, min(frame_w, x1))
        y1 = max(0, min(frame_h, y1))
        x2 = max(0, min(frame_w, x2))
        y2 = max(0, min(frame_h, y2))
        bw_px = x2 - x1
        bh_px = y2 - y1
        if bw_px < 2 or bh_px < 2:
            continue

        head_h = max(8, int(round(bh_px * 0.35)))
        hy2 = min(y2, y1 + head_h)
        if hy2 - y1 >= 2:
            regions.append((x1, y1, x2, hy2))
    return regions


def detect_face_regions(frame_bgr: "np.ndarray") -> list[tuple[int, int, int, int]]:
    """Detect face rectangles via OpenCV Haar cascades with 15% padding."""
    if not (CV2_AVAILABLE and NUMPY_AVAILABLE) or frame_bgr is None:
        return []
    cascades = _load_face_cascades()
    if not cascades:
        return []
    h, w = frame_bgr.shape[:2]
    if h < 20 or w < 20:
        return []
    scale = min(1.0, 640.0 / float(max(w, h)))
    small = (
        frame_bgr
        if scale >= 1.0
        else cv2.resize(
            frame_bgr,
            (max(1, int(round(w * scale))), max(1, int(round(h * scale)))),
            interpolation=cv2.INTER_AREA,
        )
    )
    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    try:
        gray = cv2.equalizeHist(gray)
    except Exception:
        pass

    regions: list[tuple[int, int, int, int]] = []
    for clf in cascades:
        try:
            with _FACE_LOCK:
                faces = clf.detectMultiScale(
                    gray,
                    scaleFactor=1.1,
                    minNeighbors=5,
                    minSize=(20, 20),
                )
        except Exception:
            faces = ()
        for rect in faces if faces is not None else ():
            fx = float(rect[0]) / scale
            fy = float(rect[1]) / scale
            fw = float(rect[2]) / scale
            fh = float(rect[3]) / scale
            pad_x = fw * 0.15
            pad_y = fh * 0.15
            x1 = max(0, min(w, int(round(fx - pad_x))))
            y1 = max(0, min(h, int(round(fy - pad_y))))
            x2 = max(0, min(w, int(round(fx + fw + pad_x))))
            y2 = max(0, min(h, int(round(fy + fh + pad_y))))
            if x2 - x1 >= 2 and y2 - y1 >= 2:
                regions.append((x1, y1, x2, y2))
    return regions


def blur_faces_and_heads(
    frame_bgr: Any,
    boxes: Optional[Sequence[dict[str, Any]]] = None,
    *,
    force: bool = False,
) -> Any:
    """Return a copy of ``frame_bgr`` with faces and person upper-head regions blurred."""
    if frame_bgr is None:
        return None
    if not force and not is_gdpr_face_blur_enabled():
        return frame_bgr
    if not (CV2_AVAILABLE and NUMPY_AVAILABLE):
        raise RuntimeError("Evidence redaction unavailable")

    h, w = frame_bgr.shape[:2]
    # Detection can miss profiles or small faces. Never leave any region sharp.
    scale = max(8, max(w, h) // 32)
    coarse = cv2.resize(frame_bgr, (max(1, w // scale), max(1, h // scale)), interpolation=cv2.INTER_AREA)
    out = cv2.resize(coarse, (w, h), interpolation=cv2.INTER_NEAREST)
    regions = extract_head_regions(w, h, boxes) + detect_face_regions(frame_bgr)
    for x1, y1, x2, y2 in regions:
        roi = out[y1:y2, x1:x2]
        roi[:] = roi.mean(axis=(0, 1))
    return out


def blur_faces_pil(
    pil_img: Any,
    boxes: Optional[Sequence[dict[str, Any]]] = None,
    *,
    force: bool = False,
) -> Any:
    """Pillow fallback to blur upper-head regions when OpenCV is unavailable."""
    if pil_img is None:
        return None
    if not force and not is_gdpr_face_blur_enabled():
        return pil_img
    if not (PIL_AVAILABLE and ImageFilter is not None):
        raise RuntimeError("Evidence redaction unavailable")

    out = pil_img.filter(ImageFilter.GaussianBlur(radius=max(3.0, max(pil_img.size) / 32)))
    for region in extract_head_regions(*pil_img.size, boxes):
        fill = out.crop(region).resize((1, 1)).getpixel((0, 0))
        out.paste(fill, region)
    return out


__all__ = [
    "blur_faces_and_heads",
    "blur_faces_pil",
    "detect_face_regions",
    "extract_head_regions",
    "is_gdpr_face_blur_enabled",
]
