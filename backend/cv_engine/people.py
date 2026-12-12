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
_YOLO_MODEL_FILENAMES: tuple[str, ...] = ("yolo11s_960.onnx", "yolo11n.onnx")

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


def _find_yolo_onnx_model() -> Optional[Path]:
    """Return the first available YOLO11 ONNX model file in ``MODELS_DIR``."""
    for filename in _YOLO_MODEL_FILENAMES:
        candidate = MODELS_DIR / filename
        if candidate.is_file():
            return candidate
    return None


class OnnxYoloPersonDetector:
    """Thread-safe lazy YOLO11 ONNX person detector."""

    def __init__(self, model_path: Optional[Path] = None) -> None:
        self._model_path = model_path
        self._session: Any = None
        self._input_name: str = ""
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
                try:
                    kwargs: dict[str, Any] = {
                        "providers": ["CoreMLExecutionProvider", "CPUExecutionProvider"]
                    }
                    if sess_opts is not None:
                        kwargs["sess_options"] = sess_opts
                    sess = _ort.InferenceSession(str(model_path), **kwargs)
                except Exception:
                    kwargs = {"providers": ["CPUExecutionProvider"]}
                    if sess_opts is not None:
                        kwargs["sess_options"] = sess_opts
                    sess = _ort.InferenceSession(str(model_path), **kwargs)

                inp = sess.get_inputs()[0]
                self._input_name = str(inp.name)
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

                self._session = sess
                return self._session
            except Exception as exc:  # pragma: no cover - runtime / corrupt model
                logger.warning(
                    "YOLO11 ONNX model load failed (%s), falling back: %s",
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
        """Detect people in ``frame_bgr`` using YOLO11 ONNX."""
        global _ONNX_FAILED
        if not (ONNX_AVAILABLE and CV2_AVAILABLE and NUMPY_AVAILABLE) or _ONNX_FAILED:
            return []

        sess = self._ensure_session()
        if sess is None:
            return []

        h0, w0 = frame_bgr.shape[:2]
        in_h, in_w = self._input_h, self._input_w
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
        rgb = cv2.cvtColor(padded, cv2.COLOR_BGR2RGB)
        blob = np.ascontiguousarray(
            np.transpose(rgb.astype(np.float32) / 255.0, (2, 0, 1))[None, ...]
        )

        try:
            outputs = sess.run(None, {self._input_name: blob})
        except Exception as exc:  # pragma: no cover - runtime inference failure
            logger.warning("YOLO11 ONNX inference failed, falling back: %s", exc)
            _ONNX_FAILED = True
            return []

        if not outputs:
            return []
        preds = np.asarray(outputs[0])
        if preds.ndim >= 3:
            preds = np.squeeze(preds, axis=0)
        if preds.ndim == 2 and preds.shape[0] < preds.shape[1]:
            preds = preds.T
        if preds.ndim != 2 or preds.shape[1] < 5 or preds.shape[0] == 0:
            return []

        scores = preds[:, 4]
        mask = scores >= conf_thr
        preds = preds[mask]
        scores = scores[mask]
        if len(preds) == 0:
            return []

        cx = preds[:, 0]
        cy = preds[:, 1]
        bw = preds[:, 2]
        bh = preds[:, 3]
        x1 = np.clip((cx - bw / 2.0 - left) / scale, 0.0, float(w0))
        y1 = np.clip((cy - bh / 2.0 - top) / scale, 0.0, float(h0))
        x2 = np.clip((cx + bw / 2.0 - left) / scale, 0.0, float(w0))
        y2 = np.clip((cy + bh / 2.0 - top) / scale, 0.0, float(h0))

        boxes_xywh = [
            [float(x1[i]), float(y1[i]), float(x2[i] - x1[i]), float(y2[i] - y1[i])]
            for i in range(len(preds))
        ]
        confs = [float(s) for s in scores]
        indices = cv2.dnn.NMSBoxes(boxes_xywh, confs, float(conf_thr), 0.45)
        if indices is None or len(indices) == 0:
            return []

        flat_indices = np.asarray(indices, dtype=np.int64).reshape(-1).tolist()
        detections: list[dict[str, Any]] = []
        for idx in flat_indices:
            bx1 = max(0, min(w0, int(round(float(x1[idx])))))
            by1 = max(0, min(h0, int(round(float(y1[idx])))))
            bx2 = max(0, min(w0, int(round(float(x2[idx])))))
            by2 = max(0, min(h0, int(round(float(y2[idx])))))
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
                    "confidence": round(float(scores[idx]), 4),
                    "detector": "yolo11-onnx",
                    "hist": _appearance_hist(frame_bgr, bx1, by1, bx2, by2),
                }
            )

        detections.sort(key=lambda d: (d["x"], d["y"]))
        return detections


_ONNX_DETECTOR_LOCK = threading.Lock()
_ONNX_DETECTOR: Optional[OnnxYoloPersonDetector] = None


def _get_onnx_detector() -> OnnxYoloPersonDetector:
    global _ONNX_DETECTOR
    if _ONNX_DETECTOR is None:
        with _ONNX_DETECTOR_LOCK:
            if _ONNX_DETECTOR is None:
                _ONNX_DETECTOR = OnnxYoloPersonDetector()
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

    Returns one of ``"yolo11_onnx"``, ``"apple_vision_human"``,
    ``"opencv_haar"``, or ``"unavailable"``.
    """
    if _is_onnx_ready():
        return "yolo11_onnx"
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
    "HAAR_AVAILABLE",
    "MODELS_DIR",
    "ONNX_AVAILABLE",
    "OnnxYoloPersonDetector",
    "compute_iou",
    "deduplicate_detections",
    "detect_people",
    "expand_face_to_upper_body",
    "get_people_detector_name",
    "vision_bbox_to_pixels",
]
