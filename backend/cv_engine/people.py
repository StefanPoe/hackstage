"""Cross-platform live person detection for SPONSURF Stand Visitors.

Provides fast, accurate person detection on both macOS and Windows — including
environments running OpenCV 5.x where ``cv2.HOGDescriptor`` was removed:

1. **Primary (cross-platform):** YOLO11 ONNX person detector
   (``yolo11s_960.onnx`` or ``yolo11n.onnx`` in ``MODELS_DIR``) via
   ``onnxruntime.InferenceSession`` (CoreML + CPU on macOS, CPU on Windows),
   with 8x4 HSV torso appearance histograms for downstream re-identification.
2. **Fallback 1 (macOS):** Apple Vision ``VNDetectHumanRectanglesRequest``
   (full-body mode) via Quartz ``CGImageSourceCreateWithData`` and
   ``Vision.VNImageRequestHandler``.
3. **Fallback 2 (cross-platform):** OpenCV Haar Cascades bundled in
   ``cv2.data.haarcascades`` (``haarcascade_frontalface_default.xml`` and
   ``haarcascade_upperbody.xml``, cached at module load), expanding detected
   faces into realistic upper-body boxes and deduplicating overlapping
   detections via IoU (> 0.45 keeps the higher-confidence box).

All optional dependencies (``numpy``, ``cv2``, ``onnxruntime``, ``objc``,
``Quartz``, ``Vision``, ``Foundation``) are imported defensively so this module
can always be imported cleanly on any platform.
"""

from __future__ import annotations

import logging
import math
import os
import sys
import threading
from pathlib import Path
from typing import Any, Optional, Sequence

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

try:  # pragma: no cover - environment-dependent
    import onnxruntime as _ort  # type: ignore[import-not-found]

    ONNX_AVAILABLE: bool = True
except Exception:  # pragma: no cover
    _ort = None
    ONNX_AVAILABLE = False

# Runtime failure latch for ONNX Runtime
_ONNX_FAILED: bool = False

try:  # pragma: no cover - database module path depends on cwd / sys.path
    import database as _database  # type: ignore[import-not-found]
except Exception:  # pragma: no cover
    try:
        from .. import database as _database  # type: ignore[import-not-found]
    except Exception:
        _database = None  # type: ignore[assignment]

_DATA_DIR: Path = Path(
    getattr(_database, "DATA_DIR", None)
    or getattr(_database, "DB_DIR", None)
    or (Path(__file__).resolve().parent.parent / "data")
)
MODELS_DIR: Path = _DATA_DIR / "models"
DEFAULT_DETECTOR_MODEL: str = "yolo11n.onnx"
SUPPORTED_DETECTOR_MODELS: tuple[str, ...] = (
    "rtdetr-l-960.onnx",
    "rtdetr-l.onnx",
    "yolo11s.onnx",
    "yolo11m.onnx",
    "yolo11s_960.onnx",
    "yolo11n.onnx",
)
_YOLO_MODEL_FILENAMES: tuple[str, ...] = (
    "yolo11n.onnx",
    "yolo11s_960.onnx",
    "yolo11s.onnx",
    "yolo11m.onnx",
    "rtdetr-l.onnx",
    "rtdetr-l-960.onnx",
)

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


def _appearance_hist(
    frame_bgr: Any,
    x1: int,
    y1: int,
    x2: int,
    y2: int,
) -> Optional[list[float]]:
    """Compute an L2-normalized 8x4 HSV torso appearance histogram (32 floats).

    Crops the central torso region (20..75% height, 20..80% width) of the
    bounding box ``(x1, y1, x2, y2)``. Returns ``None`` if the crop is too
    small or OpenCV/NumPy are unavailable.
    """
    if not (CV2_AVAILABLE and NUMPY_AVAILABLE) or frame_bgr is None:
        return None
    fh, fw = frame_bgr.shape[:2]
    bx1 = max(0, min(fw, int(x1)))
    by1 = max(0, min(fh, int(y1)))
    bx2 = max(0, min(fw, int(x2)))
    by2 = max(0, min(fh, int(y2)))
    bw = bx2 - bx1
    bh = by2 - by1
    if bw <= 0 or bh <= 0:
        return None

    tx1 = max(0, min(fw, int(round(bx1 + 0.20 * bw))))
    tx2 = max(0, min(fw, int(round(bx1 + 0.80 * bw))))
    ty1 = max(0, min(fh, int(round(by1 + 0.20 * bh))))
    ty2 = max(0, min(fh, int(round(by1 + 0.75 * bh))))
    if tx2 - tx1 < 2 or ty2 - ty1 < 2:
        return None

    crop = frame_bgr[ty1:ty2, tx1:tx2]
    if crop.size == 0:
        return None

    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1], None, [8, 4], [0, 180, 0, 256])
    flat = hist.flatten().astype(np.float32)
    norm = float(np.linalg.norm(flat))
    if norm <= 0.0:
        return None
    normalized = flat / norm
    return [float(v) for v in normalized.tolist()]


# --------------------------------------------------------------------------- #
# Backends
# --------------------------------------------------------------------------- #


def is_rtdetr_model_path(path: Optional[Path]) -> bool:
    """Return True if ``path`` refers to an RT-DETR / DETR ONNX model."""
    if path is None:
        return False
    name = path.name.lower()
    return "rtdetr" in name or "detr" in name


def _fallback_detector_model_path() -> Optional[Path]:
    """Return the default ``yolo11n.onnx`` or first available ONNX model in ``MODELS_DIR``."""
    default_candidate = MODELS_DIR / DEFAULT_DETECTOR_MODEL
    if default_candidate.is_file():
        return default_candidate
    for filename in _YOLO_MODEL_FILENAMES:
        candidate = MODELS_DIR / filename
        if candidate.is_file():
            return candidate
    return None


def resolve_detector_model_path(model_spec: Optional[str] = None) -> Optional[Path]:
    """Resolve ``SPONSURF_DETECTOR_MODEL`` (or ``model_spec``) with safe fallback to ``yolo11n.onnx``."""
    raw = (
        model_spec
        if model_spec is not None
        else os.environ.get("SPONSURF_DETECTOR_MODEL", "")
    ).strip()
    if raw:
        direct = Path(raw)
        if direct.is_file():
            return direct
        filename = raw if raw.lower().endswith(".onnx") else f"{raw}.onnx"
        for candidate in (MODELS_DIR / filename, MODELS_DIR / Path(filename).name):
            if candidate.is_file():
                return candidate
        fallback = _fallback_detector_model_path()
        logger.warning(
            "Configured SPONSURF_DETECTOR_MODEL=%s not found in %s; falling back to %s",
            raw,
            MODELS_DIR,
            fallback.name if fallback is not None else "unavailable",
        )
        return fallback
    return _fallback_detector_model_path()


def _find_yolo_onnx_model() -> Optional[Path]:
    """Return the configured or default ONNX model file in ``MODELS_DIR``."""
    return resolve_detector_model_path()


def _sigmoid(x: "np.ndarray") -> "np.ndarray":
    return 1.0 / (1.0 + np.exp(-np.clip(x, -60.0, 60.0)))


def _clip_xyxy_rows(
    x1: "np.ndarray",
    y1: "np.ndarray",
    x2: "np.ndarray",
    y2: "np.ndarray",
    scores: "np.ndarray",
    orig_w: int,
    orig_h: int,
) -> list[tuple[float, float, float, float, float]]:
    cx1 = np.clip(x1, 0.0, float(orig_w))
    cy1 = np.clip(y1, 0.0, float(orig_h))
    cx2 = np.clip(x2, 0.0, float(orig_w))
    cy2 = np.clip(y2, 0.0, float(orig_h))
    rows: list[tuple[float, float, float, float, float]] = []
    for i in range(len(scores)):
        bx1 = float(cx1[i])
        by1 = float(cy1[i])
        bx2 = float(cx2[i])
        by2 = float(cy2[i])
        if bx2 > bx1 and by2 > by1:
            rows.append((bx1, by1, bx2, by2, float(scores[i])))
    return rows


def decode_onnx_person_outputs(
    outputs: Sequence[Any],
    *,
    orig_w: int,
    orig_h: int,
    input_w: int,
    input_h: int,
    scale_x: float,
    scale_y: float,
    pad_left: float = 0.0,
    pad_top: float = 0.0,
    conf_thr: float = 0.20,
    model_format: str = "auto",
    output_names: Optional[Sequence[str]] = None,
    orig_target_sizes_used: bool = False,
) -> tuple[list[tuple[float, float, float, float, float]], str]:
    """Auto-detect RT-DETR vs YOLO ONNX output tensors and decode person boxes.

    Returns ``(boxes_xyxy_score, detected_format)`` where each box is
    ``(x1, y1, x2, y2, score)`` in original image pixels and
    ``detected_format`` is ``"rtdetr"`` or ``"yolo"``.
    """
    if not outputs or not NUMPY_AVAILABLE or orig_w <= 0 or orig_h <= 0:
        return [], "rtdetr" if model_format == "rtdetr" else "yolo"

    sx = max(1e-6, float(scale_x))
    sy = max(1e-6, float(scale_y))
    names_l = [str(n).lower() for n in (output_names or ())]

    # 1) 3-output RT-DETR: (labels, boxes, scores)
    if len(outputs) >= 3:
        arrays = [np.asarray(o) for o in outputs[:3]]
        labels_arr = boxes_arr = scores_arr = None
        for idx, arr in enumerate(arrays):
            name = names_l[idx] if idx < len(names_l) else ""
            if "label" in name:
                labels_arr = arr
            elif "box" in name:
                boxes_arr = arr
            elif "score" in name:
                scores_arr = arr

        if labels_arr is None or boxes_arr is None or scores_arr is None:
            remaining = list(arrays)
            for arr in list(remaining):
                if arr.ndim >= 2 and arr.shape[-1] == 4 and boxes_arr is None:
                    boxes_arr = arr
                    remaining.remove(arr)
            for arr in list(remaining):
                if np.issubdtype(arr.dtype, np.integer) and labels_arr is None:
                    labels_arr = arr
                    remaining.remove(arr)
            for arr in list(remaining):
                if labels_arr is None and arr.size > 0 and float(np.max(arr)) > 1.0:
                    labels_arr = arr
                    remaining.remove(arr)
                elif scores_arr is None:
                    scores_arr = arr
                    remaining.remove(arr)
            if labels_arr is None and remaining:
                labels_arr = remaining.pop(0)
            if scores_arr is None and remaining:
                scores_arr = remaining.pop(0)

        if boxes_arr is not None and scores_arr is not None and labels_arr is not None:
            labels = np.asarray(labels_arr).reshape(-1)
            scores = np.asarray(scores_arr, dtype=np.float32).reshape(-1)
            boxes = np.asarray(boxes_arr, dtype=np.float32).reshape(-1, 4)
            n = min(len(labels), len(scores), len(boxes))
            if n == 0:
                return [], "rtdetr"
            labels = labels[:n]
            scores = scores[:n]
            boxes = boxes[:n]
            mask = (np.rint(labels).astype(np.int64) == 0) & (scores >= conf_thr)
            if not np.any(mask):
                return [], "rtdetr"
            boxes = boxes[mask]
            scores = scores[mask]
            if float(np.max(np.abs(boxes))) <= 2.0:
                x1 = (boxes[:, 0] * float(input_w) - pad_left) / sx
                y1 = (boxes[:, 1] * float(input_h) - pad_top) / sy
                x2 = (boxes[:, 2] * float(input_w) - pad_left) / sx
                y2 = (boxes[:, 3] * float(input_h) - pad_top) / sy
            elif orig_target_sizes_used:
                x1, y1, x2, y2 = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
            else:
                x1 = (boxes[:, 0] - pad_left) / sx
                y1 = (boxes[:, 1] - pad_top) / sy
                x2 = (boxes[:, 2] - pad_left) / sx
                y2 = (boxes[:, 3] - pad_top) / sy
            return _clip_xyxy_rows(x1, y1, x2, y2, scores, orig_w, orig_h), "rtdetr"

    # 2) 2-output RT-DETR (HuggingFace / DETR): (logits, pred_boxes)
    if len(outputs) == 2:
        a0 = np.asarray(outputs[0], dtype=np.float32)
        a1 = np.asarray(outputs[1], dtype=np.float32)
        if a0.ndim >= 2 and a0.shape[-1] == 4 and (a1.ndim < 2 or a1.shape[-1] != 4):
            boxes_arr, logits_arr = a0, a1
        elif a1.ndim >= 2 and a1.shape[-1] == 4:
            logits_arr, boxes_arr = a0, a1
        else:
            logits_arr, boxes_arr = a0, a1

        if boxes_arr.ndim >= 3:
            boxes_arr = np.squeeze(boxes_arr, axis=0)
        if logits_arr.ndim >= 3:
            logits_arr = np.squeeze(logits_arr, axis=0)
        if (
            boxes_arr.ndim == 2
            and boxes_arr.shape[1] == 4
            and logits_arr.ndim == 2
            and logits_arr.shape[0] == boxes_arr.shape[0]
            and logits_arr.shape[1] >= 1
        ):
            probs = (
                _sigmoid(logits_arr)
                if (float(np.min(logits_arr)) < 0.0 or float(np.max(logits_arr)) > 1.0)
                else logits_arr
            )
            if probs.shape[1] > 1:
                cls_ids = np.argmax(probs, axis=1)
                scores = probs[:, 0]
                mask = (cls_ids == 0) & (scores >= conf_thr)
            else:
                scores = probs[:, 0]
                mask = scores >= conf_thr
            if not np.any(mask):
                return [], "rtdetr"
            boxes = boxes_arr[mask]
            scores = scores[mask]
            cx = boxes[:, 0] * float(input_w)
            cy = boxes[:, 1] * float(input_h)
            bw = boxes[:, 2] * float(input_w)
            bh = boxes[:, 3] * float(input_h)
            x1 = (cx - bw / 2.0 - pad_left) / sx
            y1 = (cy - bh / 2.0 - pad_top) / sy
            x2 = (cx + bw / 2.0 - pad_left) / sx
            y2 = (cy + bh / 2.0 - pad_top) / sy
            return _clip_xyxy_rows(x1, y1, x2, y2, scores, orig_w, orig_h), "rtdetr"

    # 3) Single-output tensor: YOLO (1, 84, 8400), RT-DETR (1, 300, 84), or NMS (1, N, 6)
    preds = np.asarray(outputs[0], dtype=np.float32)
    while preds.ndim >= 3 and preds.shape[0] == 1:
        preds = np.squeeze(preds, axis=0)
    if preds.ndim != 2 or preds.shape[0] == 0 or preds.shape[1] < 5:
        return [], "rtdetr" if model_format == "rtdetr" else "yolo"

    # 3a) End-to-end NMS output (N, 6): [x1, y1, x2, y2, score, class_id]
    if preds.shape[1] == 6 and preds.shape[0] != 6:
        cls_col = preds[:, 5]
        is_cls_ids = bool(
            np.all(cls_col >= -1.0)
            and np.all(np.abs(cls_col - np.rint(cls_col)) < 1e-3)
        )
        if is_cls_ids:
            scores = preds[:, 4]
            mask = (np.rint(cls_col).astype(np.int64) == 0) & (scores >= conf_thr)
            fmt = "rtdetr" if model_format == "rtdetr" else "yolo"
            if not np.any(mask):
                return [], fmt
            boxes = preds[mask, :4]
            scores = scores[mask]
            if float(np.max(np.abs(boxes))) <= 2.0:
                if fmt == "rtdetr" or bool(
                    np.any((boxes[:, 2] <= boxes[:, 0]) | (boxes[:, 3] <= boxes[:, 1]))
                ):
                    cx = boxes[:, 0] * float(input_w)
                    cy = boxes[:, 1] * float(input_h)
                    bw = boxes[:, 2] * float(input_w)
                    bh = boxes[:, 3] * float(input_h)
                    x1 = (cx - bw / 2.0 - pad_left) / sx
                    y1 = (cy - bh / 2.0 - pad_top) / sy
                    x2 = (cx + bw / 2.0 - pad_left) / sx
                    y2 = (cy + bh / 2.0 - pad_top) / sy
                else:
                    x1 = (boxes[:, 0] * float(input_w) - pad_left) / sx
                    y1 = (boxes[:, 1] * float(input_h) - pad_top) / sy
                    x2 = (boxes[:, 2] * float(input_w) - pad_left) / sx
                    y2 = (boxes[:, 3] * float(input_h) - pad_top) / sy
            else:
                x1 = (boxes[:, 0] - pad_left) / sx
                y1 = (boxes[:, 1] - pad_top) / sy
                x2 = (boxes[:, 2] - pad_left) / sx
                y2 = (boxes[:, 3] - pad_top) / sy
            return _clip_xyxy_rows(x1, y1, x2, y2, scores, orig_w, orig_h), fmt

    # 3b) Standard YOLO (4+C, N) where rows < cols (e.g. (84, 8400))
    if preds.shape[0] < preds.shape[1]:
        preds = preds.T
        if preds.shape[1] > 5:
            cls_scores = preds[:, 4:]
            cls_ids = np.argmax(cls_scores, axis=1)
            scores = cls_scores[:, 0]
            mask = (cls_ids == 0) & (scores >= conf_thr)
        else:
            scores = preds[:, 4]
            mask = scores >= conf_thr
        if not np.any(mask):
            return [], "yolo"
        preds = preds[mask]
        scores = scores[mask]
        cx, cy, bw, bh = preds[:, 0], preds[:, 1], preds[:, 2], preds[:, 3]
        x1 = (cx - bw / 2.0 - pad_left) / sx
        y1 = (cy - bh / 2.0 - pad_top) / sy
        x2 = (cx + bw / 2.0 - pad_left) / sx
        y2 = (cy + bh / 2.0 - pad_top) / sy
        return _clip_xyxy_rows(x1, y1, x2, y2, scores, orig_w, orig_h), "yolo"

    # 3c) Single-output RT-DETR (Q, 4+C) e.g. (300, 84) or transposed YOLO (N, 4+C)
    is_rtdetr = model_format == "rtdetr" or (
        model_format == "auto"
        and preds.shape[0] <= 1000
        and float(np.max(np.abs(preds[:, :4]))) <= 2.0
    )
    if is_rtdetr:
        cls_raw = preds[:, 4:]
        cls_probs = (
            _sigmoid(cls_raw)
            if (float(np.min(cls_raw)) < 0.0 or float(np.max(cls_raw)) > 1.0)
            else cls_raw
        )
        if cls_probs.shape[1] > 1:
            cls_ids = np.argmax(cls_probs, axis=1)
            scores = cls_probs[:, 0]
            mask = (cls_ids == 0) & (scores >= conf_thr)
        else:
            scores = cls_probs[:, 0]
            mask = scores >= conf_thr
        if not np.any(mask):
            return [], "rtdetr"
        boxes = preds[mask, :4]
        scores = scores[mask]
        if float(np.max(np.abs(boxes))) <= 2.0:
            cx = boxes[:, 0] * float(input_w)
            cy = boxes[:, 1] * float(input_h)
            bw = boxes[:, 2] * float(input_w)
            bh = boxes[:, 3] * float(input_h)
        else:
            cx, cy, bw, bh = boxes[:, 0], boxes[:, 1], boxes[:, 2], boxes[:, 3]
        x1 = (cx - bw / 2.0 - pad_left) / sx
        y1 = (cy - bh / 2.0 - pad_top) / sy
        x2 = (cx + bw / 2.0 - pad_left) / sx
        y2 = (cy + bh / 2.0 - pad_top) / sy
        return _clip_xyxy_rows(x1, y1, x2, y2, scores, orig_w, orig_h), "rtdetr"

    # Fallback: already-transposed YOLO (N, 4+C) in pixel coordinates
    if preds.shape[1] > 5:
        cls_scores = preds[:, 4:]
        cls_ids = np.argmax(cls_scores, axis=1)
        scores = cls_scores[:, 0]
        mask = (cls_ids == 0) & (scores >= conf_thr)
    else:
        scores = preds[:, 4]
        mask = scores >= conf_thr
    if not np.any(mask):
        return [], "yolo"
    preds = preds[mask]
    scores = scores[mask]
    cx, cy, bw, bh = preds[:, 0], preds[:, 1], preds[:, 2], preds[:, 3]
    x1 = (cx - bw / 2.0 - pad_left) / sx
    y1 = (cy - bh / 2.0 - pad_top) / sy
    x2 = (cx + bw / 2.0 - pad_left) / sx
    y2 = (cy + bh / 2.0 - pad_top) / sy
    return _clip_xyxy_rows(x1, y1, x2, y2, scores, orig_w, orig_h), "yolo"


def _select_ort_providers() -> list[str]:
    preferred = ["CUDAExecutionProvider", "CoreMLExecutionProvider", "CPUExecutionProvider"]
    if _ort is not None and hasattr(_ort, "get_available_providers"):
        try:
            avail = set(_ort.get_available_providers())
            selected = [p for p in preferred if p in avail]
            if selected:
                return selected
        except Exception:
            pass
    return ["CoreMLExecutionProvider", "CPUExecutionProvider"]


class OnnxYoloPersonDetector:
    """Thread-safe lazy ONNX person detector (RT-DETR-L / YOLO11s / YOLO11m / YOLO11n)."""

    def __init__(self, model_path: Optional[Path] = None) -> None:
        self._model_path = model_path
        self._resolved_model_path: Optional[Path] = None
        self._session: Any = None
        self._input_name: str = ""
        self._orig_target_sizes_input: Optional[str] = None
        self._output_names: list[str] = []
        self._model_format: str = "auto"
        self._input_h: int = 640
        self._input_w: int = 640
        self._lock = threading.Lock()

    def _ensure_session(self) -> Any:
        global _ONNX_FAILED
        if self._session is not None:
            return self._session
        with self._lock:
            if self._session is not None:
                return self._session
            if not (ONNX_AVAILABLE and CV2_AVAILABLE and NUMPY_AVAILABLE) or _ONNX_FAILED:
                return None
            model_path = self._model_path or _find_yolo_onnx_model()
            if model_path is None or not model_path.is_file():
                return None

            try:
                sess_opts = (
                    _ort.SessionOptions() if hasattr(_ort, "SessionOptions") else None
                )
                providers = _select_ort_providers()
                try:
                    kwargs: dict[str, Any] = {"providers": providers}
                    if sess_opts is not None:
                        kwargs["sess_options"] = sess_opts
                    sess = _ort.InferenceSession(str(model_path), **kwargs)
                except Exception:
                    kwargs = {"providers": ["CPUExecutionProvider"]}
                    if sess_opts is not None:
                        kwargs["sess_options"] = sess_opts
                    sess = _ort.InferenceSession(str(model_path), **kwargs)

                inputs = sess.get_inputs()
                inp = inputs[0]
                self._input_name = str(inp.name)
                self._orig_target_sizes_input = None
                for extra_inp in inputs[1:]:
                    ename = str(getattr(extra_inp, "name", ""))
                    if "size" in ename.lower() or len(inputs) == 2:
                        self._orig_target_sizes_input = ename
                        break

                outputs_meta = sess.get_outputs() if hasattr(sess, "get_outputs") else []
                self._output_names = [str(getattr(o, "name", "")) for o in outputs_meta]

                default_dim = 960 if "960" in model_path.name else 640
                self._input_h = default_dim
                self._input_w = default_dim
                shape = getattr(inp, "shape", None) or ()
                if len(shape) >= 4:
                    ih, iw = shape[2], shape[3]
                    if isinstance(ih, int) and ih > 0:
                        self._input_h = ih
                    if isinstance(iw, int) and iw > 0:
                        self._input_w = iw

                rtdetr_by_shape = False
                if len(outputs_meta) == 1:
                    oshape = getattr(outputs_meta[0], "shape", None) or ()
                    if len(oshape) >= 3 and isinstance(oshape[1], int) and isinstance(oshape[2], int):
                        if 0 < oshape[1] <= 1000 and oshape[1] > oshape[2]:
                            rtdetr_by_shape = True

                if (
                    is_rtdetr_model_path(model_path)
                    or len(inputs) >= 2
                    or len(outputs_meta) in (2, 3)
                    or rtdetr_by_shape
                ):
                    self._model_format = "rtdetr"
                else:
                    self._model_format = "yolo"

                self._resolved_model_path = model_path
                self._session = sess
                return self._session
            except Exception as exc:  # pragma: no cover - runtime / corrupt model
                logger.warning(
                    "ONNX person model load failed (%s), falling back: %s",
                    model_path,
                    exc,
                )
                _ONNX_FAILED = True
                return None

    def detect(
        self,
        frame_bgr: "np.ndarray",
        conf_thr: float = 0.20,
    ) -> list[dict[str, Any]]:
        """Detect people in ``frame_bgr`` using RT-DETR or YOLO11 ONNX."""
        if not (ONNX_AVAILABLE and CV2_AVAILABLE and NUMPY_AVAILABLE) or _ONNX_FAILED:
            return []

        sess = self._ensure_session()
        if sess is None:
            return []

        h0, w0 = frame_bgr.shape[:2]
        in_h, in_w = self._input_h, self._input_w
        if self._model_format == "rtdetr":
            resized = (
                frame_bgr
                if (in_w, in_h) == (w0, h0)
                else cv2.resize(frame_bgr, (in_w, in_h), interpolation=cv2.INTER_LINEAR)
            )
            scale_x = in_w / float(w0)
            scale_y = in_h / float(h0)
            pad_left = 0.0
            pad_top = 0.0
            rgb = cv2.cvtColor(resized, cv2.COLOR_BGR2RGB)
        else:
            scale = min(in_w / float(w0), in_h / float(h0))
            new_w = max(1, int(round(w0 * scale)))
            new_h = max(1, int(round(h0 * scale)))
            pad_w = (in_w - new_w) / 2.0
            pad_h = (in_h - new_h) / 2.0
            top = int(round(pad_h - 0.1))
            bottom = int(round(pad_h + 0.1))
            left = int(round(pad_w - 0.1))
            right = int(round(pad_w + 0.1))

            resized = (
                frame_bgr
                if (new_w, new_h) == (w0, h0)
                else cv2.resize(frame_bgr, (new_w, new_h), interpolation=cv2.INTER_LINEAR)
            )
            padded = cv2.copyMakeBorder(
                resized,
                top,
                bottom,
                left,
                right,
                cv2.BORDER_CONSTANT,
                value=(114, 114, 114),
            )
            scale_x = scale
            scale_y = scale
            pad_left = float(left)
            pad_top = float(top)
            rgb = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB)

        blob = np.ascontiguousarray(
            np.transpose(rgb.astype(np.float32) / 255.0, (2, 0, 1))[None, ...]
        )
        feed: dict[str, Any] = {self._input_name: blob}
        if self._orig_target_sizes_input:
            feed[self._orig_target_sizes_input] = np.array([[w0, h0]], dtype=np.int64)

        try:
            with self._lock:
                outputs = sess.run(None, feed)
        except Exception as exc:  # pragma: no cover - runtime inference failure
            logger.warning("ONNX person inference failed, falling back: %s", exc)
            # A single failed frame must not disable inference for every camera.
            return []

        decoded, detected_fmt = decode_onnx_person_outputs(
            outputs,
            orig_w=w0,
            orig_h=h0,
            input_w=in_w,
            input_h=in_h,
            scale_x=scale_x,
            scale_y=scale_y,
            pad_left=pad_left,
            pad_top=pad_top,
            conf_thr=conf_thr,
            model_format=self._model_format,
            output_names=self._output_names,
            orig_target_sizes_used=bool(self._orig_target_sizes_input),
        )
        if not decoded:
            return []

        boxes_xywh = [
            [x1, y1, x2 - x1, y2 - y1]
            for x1, y1, x2, y2, _ in decoded
        ]
        confs = [score for _, _, _, _, score in decoded]
        indices = cv2.dnn.NMSBoxes(boxes_xywh, confs, float(conf_thr), 0.45)
        if indices is None or len(indices) == 0:
            return []

        detector_tag = "rtdetr-onnx" if detected_fmt == "rtdetr" else "yolo11-onnx"
        flat_indices = np.asarray(indices, dtype=np.int64).reshape(-1).tolist()
        detections: list[dict[str, Any]] = []
        for idx in flat_indices:
            dx1, dy1, dx2, dy2, dscore = decoded[idx]
            bx1 = max(0, min(w0, int(round(dx1))))
            by1 = max(0, min(h0, int(round(dy1))))
            bx2 = max(0, min(w0, int(round(dx2))))
            by2 = max(0, min(h0, int(round(dy2))))
            pw = bx2 - bx1
            ph = by2 - by1
            if pw <= 0 or ph <= 0:
                continue
            if (pw / float(w0)) < 0.008 or (ph / float(h0)) < 0.015:
                continue
            detections.append(
                {
                    "x": bx1,
                    "y": by1,
                    "w": pw,
                    "h": ph,
                    "confidence": round(float(dscore), 4),
                    "detector": detector_tag,
                    "hist": _appearance_hist(frame_bgr, bx1, by1, bx2, by2),
                }
            )

        detections.sort(key=lambda d: (d["x"], d["y"]))
        return detections


_ONNX_DETECTOR_LOCK = threading.Lock()
_ONNX_DETECTOR: Optional[OnnxYoloPersonDetector] = None


def reset_onnx_detector() -> None:
    """Reset the cached ONNX detector singleton (e.g. after env/model change)."""
    global _ONNX_DETECTOR, _ONNX_FAILED
    with _ONNX_DETECTOR_LOCK:
        _ONNX_DETECTOR = None
        _ONNX_FAILED = False


def _get_onnx_detector() -> OnnxYoloPersonDetector:
    global _ONNX_DETECTOR
    resolved = _find_yolo_onnx_model()
    with _ONNX_DETECTOR_LOCK:
        if _ONNX_DETECTOR is None or (
            resolved is not None and _ONNX_DETECTOR._model_path != resolved
        ):
            _ONNX_DETECTOR = OnnxYoloPersonDetector(model_path=resolved)
    return _ONNX_DETECTOR


def _is_onnx_ready() -> bool:
    return bool(
        ONNX_AVAILABLE
        and CV2_AVAILABLE
        and NUMPY_AVAILABLE
        and not _ONNX_FAILED
        and _find_yolo_onnx_model() is not None
    )


def _detect_apple_vision(
    frame: "np.ndarray",
    min_confidence: float = 0.25,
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
                req.setUpperBodyOnly_(False)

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
                        "hist": _appearance_hist(
                            frame,
                            px["x"],
                            px["y"],
                            px["x"] + px["w"],
                            px["y"] + px["h"],
                        ),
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

    Returns one of ``"rtdetr_onnx"``, ``"yolo11_onnx"``,
    ``"apple_vision_human"``, ``"opencv_haar"``, or ``"unavailable"``.
    """
    if _is_onnx_ready():
        model_path = _find_yolo_onnx_model()
        return "rtdetr_onnx" if is_rtdetr_model_path(model_path) else "yolo11_onnx"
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
    min_confidence: float = 0.20,
) -> list[dict[str, Any]]:
    """Detect people in a BGR frame.

    Returns a list of ``{x, y, w, h, confidence, detector, ...}`` dictionaries in
    top-left pixel coordinates. Uses YOLO11 ONNX as primary backend when
    available, falling back cleanly to Apple Vision (macOS) and OpenCV Haar
    cascades.
    """
    frame = _prepare_bgr_frame(frame_bgr)
    if frame is None:
        return []

    threshold = _clamp01(min_confidence)

    if _is_onnx_ready():
        onnx_hits = _get_onnx_detector().detect(frame, conf_thr=threshold)
        if not _ONNX_FAILED:
            return onnx_hits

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
    "DEFAULT_DETECTOR_MODEL",
    "HAAR_AVAILABLE",
    "MODELS_DIR",
    "ONNX_AVAILABLE",
    "OnnxYoloPersonDetector",
    "SUPPORTED_DETECTOR_MODELS",
    "compute_iou",
    "decode_onnx_person_outputs",
    "deduplicate_detections",
    "detect_people",
    "expand_face_to_upper_body",
    "get_people_detector_name",
    "is_rtdetr_model_path",
    "reset_onnx_detector",
    "resolve_detector_model_path",
    "vision_bbox_to_pixels",
]
