"""Cross-platform live person detection for SPONSURF Stand Visitors.

Provides fast, accurate person detection on both macOS and Windows — including
environments running OpenCV 5.x where ``cv2.HOGDescriptor`` was removed:

1. **Primary (macOS):** Apple Vision ``VNDetectHumanRectanglesRequest``
   (upper-body mode enabled when supported, so both seated and standing
   attendees at a stand or webcam are detected reliably) via Quartz
   ``CGImageSourceCreateWithData`` and ``Vision.VNImageRequestHandler``.
2. **Fallback (cross-platform):** OpenCV Haar Cascades bundled in
   ``cv2.data.haarcascades`` (``haarcascade_frontalface_default.xml`` and
   ``haarcascade_upperbody.xml``, cached at module load), expanding detected
   faces into realistic upper-body boxes and deduplicating overlapping
   detections via IoU (> 0.45 keeps the higher-confidence box).

All optional dependencies (``numpy``, ``cv2``, ``objc``, ``Quartz``,
``Vision``, ``Foundation``) are imported defensively so this module can always
be imported cleanly on any platform.
"""

from __future__ import annotations

import logging
import math
import sys
import threading
from pathlib import Path
from typing import Any, Optional

logger = logging.getLogger("sponsurf.cv_engine.people")

# --------------------------------------------------------------------------- #
# Optional dependencies (all guarded)
# --------------------------------------------------------------------------- #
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

try:  # pragma: no cover - macOS PyObjC frameworks
    import objc as _objc  # type: ignore[import-not-found]
    import Quartz as _Quartz  # type: ignore[import-not-found]
    import Vision as _Vision  # type: ignore[import-not-found]
    from Foundation import NSData as _NSData  # type: ignore[import-not-found]

    APPLE_VISION_HUMAN_AVAILABLE: bool = bool(
        sys.platform == "darwin"
        and hasattr(_Vision, "VNDetectHumanRectanglesRequest")
        and hasattr(_Vision, "VNImageRequestHandler")
        and hasattr(_Quartz, "CGImageSourceCreateWithData")
        and hasattr(_Quartz, "CGImageSourceCreateImageAtIndex")
    )
except Exception:  # pragma: no cover
    _objc = None
    _Quartz = None
    _Vision = None
    _NSData = None
    APPLE_VISION_HUMAN_AVAILABLE = False

# Runtime failure latch for Apple Vision (e.g. XPC / Neural Engine error)
_APPLE_VISION_HUMAN_FAILED: bool = False

# --------------------------------------------------------------------------- #
# Tunables
# --------------------------------------------------------------------------- #
VISION_MAX_DIM: int = 960
VISION_JPEG_QUALITY: int = 90

HAAR_MAX_WIDTH: int = 640
HAAR_FACE_CONFIDENCE: float = 0.72
HAAR_UPPERBODY_CONFIDENCE: float = 0.58
DEFAULT_IOU_THRESHOLD: float = 0.45

# --------------------------------------------------------------------------- #
# Cached OpenCV Haar Cascades (loaded once at module import)
# --------------------------------------------------------------------------- #
_HAAR_LOCK = threading.Lock()


def _load_haar_cascade(filename: str) -> Any:
    """Load a bundled OpenCV Haar cascade XML, returning None if unavailable."""
    if not CV2_AVAILABLE:
        return None
    data_mod = getattr(cv2, "data", None)
    cascades_dir = getattr(data_mod, "haarcascades", None) if data_mod is not None else None
    if not cascades_dir or not hasattr(cv2, "CascadeClassifier"):
        return None
    cascade_path = Path(cascades_dir) / filename
    if not cascade_path.is_file():
        return None
    try:
        classifier = cv2.CascadeClassifier(str(cascade_path))
        if classifier is not None and not classifier.empty():
            return classifier
    except Exception as exc:  # pragma: no cover - corrupt/missing XML
        logger.debug("Could not load Haar cascade %s: %s", filename, exc)
    return None


_FACE_CASCADE: Any = _load_haar_cascade("haarcascade_frontalface_default.xml")
_UPPERBODY_CASCADE: Any = _load_haar_cascade("haarcascade_upperbody.xml")
HAAR_AVAILABLE: bool = bool(
    CV2_AVAILABLE and (_FACE_CASCADE is not None or _UPPERBODY_CASCADE is not None)
)


# --------------------------------------------------------------------------- #
# Pure geometry & deduplication helpers
# --------------------------------------------------------------------------- #


def _clamp01(value: float) -> float:
    try:
        v = float(value)
    except (TypeError, ValueError):
        return 0.0
    if math.isnan(v) or math.isinf(v):
        return 0.0
    return max(0.0, min(1.0, v))


def vision_bbox_to_pixels(
    bx: float,
    by: float,
    bw: float,
    bh: float,
    frame_w: int,
    frame_h: int,
) -> Optional[dict[str, int]]:
    """Convert an Apple Vision normalized bottom-left bbox to top-left pixels.

    Vision reports ``CGRect(origin=(bx, by), size=(bw, bh))`` in ``[0, 1]``
    with origin at the **bottom-left** of the image. Returns
    ``{"x": int, "y": int, "w": int, "h": int}`` clamped to the frame bounds,
    or ``None`` if the box or frame is degenerate.
    """
    if frame_w <= 0 or frame_h <= 0 or bw <= 0.0 or bh <= 0.0:
        return None

    x0 = float(bx) * frame_w
    x1 = (float(bx) + float(bw)) * frame_w
    y0 = (1.0 - (float(by) + float(bh))) * frame_h
    y1 = (1.0 - float(by)) * frame_h

    ix0 = max(0, min(frame_w, int(round(x0))))
    ix1 = max(0, min(frame_w, int(round(x1))))
    iy0 = max(0, min(frame_h, int(round(y0))))
    iy1 = max(0, min(frame_h, int(round(y1))))

    pw = ix1 - ix0
    ph = iy1 - iy0
    if pw <= 0 or ph <= 0:
        return None
    return {"x": ix0, "y": iy0, "w": pw, "h": ph}


def expand_face_to_upper_body(
    x: int,
    y: int,
    w: int,
    h: int,
    frame_w: int,
    frame_h: int,
) -> dict[str, int]:
    """Expand a frontal face rectangle into a realistic upper-body box."""
    pad_x = 0.75 * w
    pad_top = 0.25 * h
    extend_bottom = 1.6 * h

    x0 = max(0, int(round(x - pad_x)))
    y0 = max(0, int(round(y - pad_top)))
    x1 = min(frame_w, int(round(x + w + pad_x)))
    y1 = min(frame_h, int(round(y + h + extend_bottom)))

    return {
        "x": x0,
        "y": y0,
        "w": max(1, x1 - x0),
        "h": max(1, y1 - y0),
    }


def compute_iou(box_a: dict[str, Any], box_b: dict[str, Any]) -> float:
    """Compute Intersection-over-Union for two ``{x, y, w, h}`` boxes."""
    ax0 = float(box_a["x"])
    ay0 = float(box_a["y"])
    aw = max(0.0, float(box_a["w"]))
    ah = max(0.0, float(box_a["h"]))

    bx0 = float(box_b["x"])
    by0 = float(box_b["y"])
    bw = max(0.0, float(box_b["w"]))
    bh = max(0.0, float(box_b["h"]))

    ix = max(0.0, min(ax0 + aw, bx0 + bw) - max(ax0, bx0))
    iy = max(0.0, min(ay0 + ah, by0 + bh) - max(ay0, by0))
    inter = ix * iy
    union = aw * ah + bw * bh - inter
    return inter / union if union > 0.0 else 0.0


def deduplicate_detections(
    detections: list[dict[str, Any]],
    iou_threshold: float = DEFAULT_IOU_THRESHOLD,
) -> list[dict[str, Any]]:
    """Suppress overlapping detections with IoU > ``iou_threshold``.

    Processes detections from highest to lowest confidence so the
    higher-confidence box is always retained.
    """
    if len(detections) <= 1:
        return list(detections)

    ordered = sorted(
        detections,
        key=lambda d: (
            -float(d.get("confidence", 0.0)),
            -(int(d.get("w", 0)) * int(d.get("h", 0))),
            int(d.get("x", 0)),
            int(d.get("y", 0)),
        ),
    )
    kept: list[dict[str, Any]] = []
    for cand in ordered:
        if all(compute_iou(cand, existing) <= iou_threshold for existing in kept):
            kept.append(cand)
    return kept


# --------------------------------------------------------------------------- #
# Frame normalization
# --------------------------------------------------------------------------- #


def _prepare_bgr_frame(frame_bgr: Any) -> Optional["np.ndarray"]:
    """Validate and coerce an incoming frame into a contiguous uint8 BGR array."""
    if not NUMPY_AVAILABLE or frame_bgr is None:
        return None
    try:
        arr = np.asarray(frame_bgr)
    except Exception:
        return None
    if arr.size == 0 or arr.ndim not in (2, 3):
        return None
    if arr.shape[0] < 2 or arr.shape[1] < 2:
        return None

    if arr.dtype != np.uint8:
        if np.issubdtype(arr.dtype, np.floating) and float(np.nanmax(arr)) <= 1.0:
            arr = arr * 255.0
        elif arr.dtype == np.uint16:
            arr = arr / 257.0
        arr = np.clip(np.nan_to_num(arr), 0, 255).astype(np.uint8)

    if arr.ndim == 2:
        arr = np.stack([arr, arr, arr], axis=-1)
    elif arr.shape[2] == 1:
        arr = np.repeat(arr, 3, axis=2)
    elif arr.shape[2] == 4:
        arr = arr[:, :, :3]
    elif arr.shape[2] != 3:
        return None

    return np.ascontiguousarray(arr)


# --------------------------------------------------------------------------- #
# Backends
# --------------------------------------------------------------------------- #


def _detect_apple_vision(
    frame: "np.ndarray",
    min_confidence: float,
) -> list[dict[str, Any]]:
    """Detect people using macOS Apple Vision ``VNDetectHumanRectanglesRequest``."""
    global _APPLE_VISION_HUMAN_FAILED
    if (
        not (APPLE_VISION_HUMAN_AVAILABLE and CV2_AVAILABLE and NUMPY_AVAILABLE)
        or _APPLE_VISION_HUMAN_FAILED
    ):
        return []

    h, w = frame.shape[:2]
    scale = min(1.0, VISION_MAX_DIM / float(max(h, w)))
    small = (
        frame
        if scale >= 1.0
        else cv2.resize(
            frame,
            (max(1, round(w * scale)), max(1, round(h * scale))),
            interpolation=cv2.INTER_AREA,
        )
    )

    ok, buf = cv2.imencode(
        ".jpg",
        small,
        [int(cv2.IMWRITE_JPEG_QUALITY), VISION_JPEG_QUALITY],
    )
    if not ok:
        return []

    detections: list[dict[str, Any]] = []
    try:
        with _objc.autorelease_pool():
            raw = buf.tobytes()
            ns_data = _NSData.dataWithBytes_length_(raw, len(raw))
            img_source = _Quartz.CGImageSourceCreateWithData(ns_data, None)
            if img_source is None:
                raise RuntimeError("Quartz CGImageSourceCreateWithData returned None")
            cg_image = _Quartz.CGImageSourceCreateImageAtIndex(img_source, 0, None)
            if cg_image is None:
                raise RuntimeError("Quartz CGImageSourceCreateImageAtIndex returned None")

            handler = _Vision.VNImageRequestHandler.alloc().initWithCGImage_options_(
                cg_image, None
            )
            req = _Vision.VNDetectHumanRectanglesRequest.alloc().init()
            if hasattr(req, "setUpperBodyOnly_"):
                req.setUpperBodyOnly_(True)

            success, err = handler.performRequests_error_([req], None)
            if not success:
                raise RuntimeError(f"Apple Vision human detection error: {err}")

            for obs in req.results() or []:
                conf = _clamp01(float(obs.confidence()))
                if conf < min_confidence:
                    continue
                rect = obs.boundingBox()
                px = vision_bbox_to_pixels(
                    float(rect.origin.x),
                    float(rect.origin.y),
                    float(rect.size.width),
                    float(rect.size.height),
                    w,
                    h,
                )
                if px is None:
                    continue
                detections.append(
                    {
                        "x": px["x"],
                        "y": px["y"],
                        "w": px["w"],
                        "h": px["h"],
                        "confidence": round(conf, 4),
                        "detector": "apple_vision",
                    }
                )
    except Exception as exc:  # pragma: no cover - macOS runtime / XPC errors
        logger.warning(
            "Apple Vision human detection failed, falling back to Haar cascades: %s",
            exc,
        )
        _APPLE_VISION_HUMAN_FAILED = True
        return []

    deduped = deduplicate_detections(detections, DEFAULT_IOU_THRESHOLD)
    deduped.sort(key=lambda d: (d["x"], d["y"]))
    return deduped


def _detect_haar(
    frame: "np.ndarray",
    min_confidence: float,
) -> list[dict[str, Any]]:
    """Detect people using cached OpenCV Haar cascades (face + upper-body)."""
    if not (HAAR_AVAILABLE and CV2_AVAILABLE and NUMPY_AVAILABLE):
        return []

    h, w = frame.shape[:2]
    scale = min(1.0, HAAR_MAX_WIDTH / float(w))
    small = (
        frame
        if scale >= 1.0
        else cv2.resize(
            frame,
            (max(1, round(w * scale)), max(1, round(h * scale))),
            interpolation=cv2.INTER_AREA,
        )
    )
    sh, sw = small.shape[:2]
    if sh < 24 or sw < 24:
        return []

    gray = cv2.cvtColor(small, cv2.COLOR_BGR2GRAY)
    try:
        gray = cv2.equalizeHist(gray)
    except Exception:  # pragma: no cover - defensive
        pass

    candidates: list[dict[str, Any]] = []

    if _FACE_CASCADE is not None and HAAR_FACE_CONFIDENCE >= min_confidence:
        try:
            with _HAAR_LOCK:
                faces = _FACE_CASCADE.detectMultiScale(
                    gray,
                    scaleFactor=1.1,
                    minNeighbors=5,
                    minSize=(24, 24),
                )
        except Exception as exc:  # pragma: no cover
            logger.debug("Haar face detection failed: %s", exc)
            faces = ()
        for rect in faces if faces is not None else ():
            fx, fy, fw, fh = (
                int(round(float(rect[0]) / scale)),
                int(round(float(rect[1]) / scale)),
                max(1, int(round(float(rect[2]) / scale))),
                max(1, int(round(float(rect[3]) / scale))),
            )
            body = expand_face_to_upper_body(fx, fy, fw, fh, w, h)
            candidates.append(
                {
                    "x": body["x"],
                    "y": body["y"],
                    "w": body["w"],
                    "h": body["h"],
                    "confidence": round(HAAR_FACE_CONFIDENCE, 4),
                    "detector": "opencv_haar",
                }
            )

    if _UPPERBODY_CASCADE is not None and HAAR_UPPERBODY_CONFIDENCE >= min_confidence:
        try:
            with _HAAR_LOCK:
                bodies = _UPPERBODY_CASCADE.detectMultiScale(
                    gray,
                    scaleFactor=1.1,
                    minNeighbors=4,
                    minSize=(40, 40),
                )
        except Exception as exc:  # pragma: no cover
            logger.debug("Haar upper-body detection failed: %s", exc)
            bodies = ()
        for rect in bodies if bodies is not None else ():
            bx0 = max(0, int(round(float(rect[0]) / scale)))
            by0 = max(0, int(round(float(rect[1]) / scale)))
            bx1 = min(w, int(round((float(rect[0]) + float(rect[2])) / scale)))
            by1 = min(h, int(round((float(rect[1]) + float(rect[3])) / scale)))
            if bx1 - bx0 <= 0 or by1 - by0 <= 0:
                continue
            candidates.append(
                {
                    "x": bx0,
                    "y": by0,
                    "w": bx1 - bx0,
                    "h": by1 - by0,
                    "confidence": round(HAAR_UPPERBODY_CONFIDENCE, 4),
                    "detector": "opencv_haar",
                }
            )

    deduped = deduplicate_detections(candidates, DEFAULT_IOU_THRESHOLD)
    deduped.sort(key=lambda d: (d["x"], d["y"]))
    return deduped


# --------------------------------------------------------------------------- #
# Public API
# --------------------------------------------------------------------------- #


def get_people_detector_name() -> str:
    """Return the active people-detector backend identifier.

    Returns one of ``"apple_vision_human"``, ``"opencv_haar"``, or
    ``"unavailable"``.
    """
    if (
        APPLE_VISION_HUMAN_AVAILABLE
        and CV2_AVAILABLE
        and NUMPY_AVAILABLE
        and not _APPLE_VISION_HUMAN_FAILED
    ):
        return "apple_vision_human"
    if HAAR_AVAILABLE and CV2_AVAILABLE and NUMPY_AVAILABLE:
        return "opencv_haar"
    return "unavailable"


def detect_people(
    frame_bgr: Any,
    min_confidence: float = 0.45,
) -> list[dict[str, Any]]:
    """Detect people in a BGR frame.

    Returns a list of ``{x, y, w, h, confidence, detector}`` dictionaries in
    top-left pixel coordinates. Uses Apple Vision on macOS when available and
    falls back cleanly to OpenCV Haar cascades on Windows or if Vision fails.
    """
    frame = _prepare_bgr_frame(frame_bgr)
    if frame is None:
        return []

    threshold = _clamp01(min_confidence)

    if (
        APPLE_VISION_HUMAN_AVAILABLE
        and CV2_AVAILABLE
        and not _APPLE_VISION_HUMAN_FAILED
    ):
        vision_hits = _detect_apple_vision(frame, threshold)
        if not _APPLE_VISION_HUMAN_FAILED:
            return vision_hits

    if HAAR_AVAILABLE and CV2_AVAILABLE:
        return _detect_haar(frame, threshold)

    return []


__all__ = [
    "APPLE_VISION_HUMAN_AVAILABLE",
    "HAAR_AVAILABLE",
    "compute_iou",
    "deduplicate_detections",
    "detect_people",
    "expand_face_to_upper_body",
    "get_people_detector_name",
    "vision_bbox_to_pixels",
]
