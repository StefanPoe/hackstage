"""Unit tests for backend.cv_engine.people."""

from __future__ import annotations

import sys
from contextlib import nullcontext
from pathlib import Path
from typing import Any

import pytest

_BACKEND_DIR = str(Path(__file__).resolve().parent.parent)
if _BACKEND_DIR not in sys.path:
    sys.path.insert(0, _BACKEND_DIR)

from cv_engine import people

try:
    import numpy as np

    HAS_NUMPY = True
except Exception:  # pragma: no cover
    np = None  # type: ignore[assignment]
    HAS_NUMPY = False


# --------------------------------------------------------------------------- #
# Empty / invalid frames
# --------------------------------------------------------------------------- #


def test_detect_people_none_and_invalid_inputs() -> None:
    assert people.detect_people(None) == []
    assert people.detect_people([]) == []
    assert people.detect_people("not-a-frame") == []


@pytest.mark.skipif(not HAS_NUMPY, reason="numpy not installed")
def test_detect_people_empty_and_degenerate_arrays() -> None:
    assert people.detect_people(np.zeros((0, 0, 3), dtype=np.uint8)) == []
    assert people.detect_people(np.zeros((1, 1, 3), dtype=np.uint8)) == []
    assert people.detect_people(np.zeros((10,), dtype=np.uint8)) == []
    assert people.detect_people(np.zeros((32, 32, 5), dtype=np.uint8)) == []


# --------------------------------------------------------------------------- #
# Vision coordinate conversion helper
# --------------------------------------------------------------------------- #


def test_vision_bbox_to_pixels_standard_conversion() -> None:
    # Bottom-left origin (0.1, 0.2), size (0.3, 0.4) on 1000x500 frame:
    # x: [100, 400] -> x=100, w=300
    # y: top = (1 - 0.6) * 500 = 200, bottom = (1 - 0.2) * 500 = 400 -> y=200, h=200
    box = people.vision_bbox_to_pixels(0.1, 0.2, 0.3, 0.4, frame_w=1000, frame_h=500)
    assert box == {"x": 100, "y": 200, "w": 300, "h": 200}


def test_vision_bbox_to_pixels_corners_and_full_frame() -> None:
    # Full frame
    assert people.vision_bbox_to_pixels(0.0, 0.0, 1.0, 1.0, 640, 480) == {
        "x": 0,
        "y": 0,
        "w": 640,
        "h": 480,
    }
    # Vision bottom-left corner maps to bottom-left in top-left pixel coords
    assert people.vision_bbox_to_pixels(0.0, 0.0, 0.25, 0.25, 400, 400) == {
        "x": 0,
        "y": 300,
        "w": 100,
        "h": 100,
    }
    # Vision top-left corner maps to y=0 in top-left pixel coords
    assert people.vision_bbox_to_pixels(0.0, 0.75, 0.25, 0.25, 400, 400) == {
        "x": 0,
        "y": 0,
        "w": 100,
        "h": 100,
    }


def test_vision_bbox_to_pixels_clamping_and_invalid() -> None:
    clamped = people.vision_bbox_to_pixels(-0.1, -0.1, 1.2, 1.2, 200, 100)
    assert clamped == {"x": 0, "y": 0, "w": 200, "h": 100}

    assert people.vision_bbox_to_pixels(0.1, 0.1, 0.0, 0.5, 200, 100) is None
    assert people.vision_bbox_to_pixels(0.1, 0.1, 0.5, -0.2, 200, 100) is None
    assert people.vision_bbox_to_pixels(0.1, 0.1, 0.5, 0.5, 0, 100) is None
    assert people.vision_bbox_to_pixels(1.5, 0.1, 0.2, 0.2, 200, 100) is None


# --------------------------------------------------------------------------- #
# IoU & deduplication helpers
# --------------------------------------------------------------------------- #


def test_compute_iou_cases() -> None:
    box = {"x": 10, "y": 20, "w": 100, "h": 100}
    assert people.compute_iou(box, box) == pytest.approx(1.0)

    disjoint = {"x": 200, "y": 200, "w": 50, "h": 50}
    assert people.compute_iou(box, disjoint) == pytest.approx(0.0)

    # 50x100 overlap out of (10000 + 10000 - 5000) = 5000 / 15000 = 1/3
    half_shift = {"x": 60, "y": 20, "w": 100, "h": 100}
    assert people.compute_iou(box, half_shift) == pytest.approx(1.0 / 3.0)


def test_deduplicate_detections_keeps_higher_confidence() -> None:
    low_conf = {
        "x": 100,
        "y": 100,
        "w": 100,
        "h": 200,
        "confidence": 0.58,
        "detector": "opencv_haar",
    }
    high_conf = {
        "x": 105,
        "y": 105,
        "w": 100,
        "h": 200,
        "confidence": 0.82,
        "detector": "opencv_haar",
    }
    separate = {
        "x": 400,
        "y": 100,
        "w": 90,
        "h": 180,
        "confidence": 0.65,
        "detector": "opencv_haar",
    }

    assert people.compute_iou(low_conf, high_conf) > 0.45
    kept = people.deduplicate_detections([low_conf, high_conf, separate], iou_threshold=0.45)

    assert len(kept) == 2
    assert high_conf in kept
    assert separate in kept
    assert low_conf not in kept


def test_deduplicate_detections_preserves_boxes_at_or_below_threshold() -> None:
    box_a = {"x": 0, "y": 0, "w": 100, "h": 100, "confidence": 0.8}
    box_b = {"x": 60, "y": 0, "w": 100, "h": 100, "confidence": 0.7}
    assert people.compute_iou(box_a, box_b) <= 0.45

    kept = people.deduplicate_detections([box_a, box_b], iou_threshold=0.45)
    assert len(kept) == 2
    assert people.deduplicate_detections([]) == []
    assert people.deduplicate_detections([box_a]) == [box_a]


def test_expand_face_to_upper_body_clamps_to_frame() -> None:
    expanded = people.expand_face_to_upper_body(10, 5, 40, 40, frame_w=200, frame_h=150)
    assert expanded["x"] == 0
    assert expanded["y"] == 0
    assert expanded["x"] + expanded["w"] <= 200
    assert expanded["y"] + expanded["h"] <= 150
    assert expanded["w"] > 40
    assert expanded["h"] > 40


# --------------------------------------------------------------------------- #
# Haar fallback & Vision failure fallback
# --------------------------------------------------------------------------- #


class _StubCascade:
    """Minimal CascadeClassifier stub returning fixed rects."""

    def __init__(self, rects: list[tuple[int, int, int, int]]) -> None:
        self._rects = rects

    def detectMultiScale(self, *args: Any, **kwargs: Any) -> list[tuple[int, int, int, int]]:
        return list(self._rects)


@pytest.mark.skipif(not HAS_NUMPY, reason="numpy not installed")
def test_haar_fallback_on_synthetic_frame_no_crash(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(people, "ONNX_AVAILABLE", False)
    monkeypatch.setattr(people, "APPLE_VISION_HUMAN_AVAILABLE", False)
    frame = np.full((240, 320, 3), 128, dtype=np.uint8)
    result = people.detect_people(frame, min_confidence=0.45)
    assert isinstance(result, list)
    for det in result:
        assert set(det.keys()) == {"x", "y", "w", "h", "confidence", "detector"}
        assert det["detector"] == "opencv_haar"
        assert 0.45 <= det["confidence"] <= 1.0


@pytest.mark.skipif(not HAS_NUMPY, reason="numpy not installed")
def test_haar_fallback_expands_face_and_deduplicates_with_upperbody(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    if not people.CV2_AVAILABLE:
        pytest.skip("cv2 not installed")

    monkeypatch.setattr(people, "ONNX_AVAILABLE", False)
    monkeypatch.setattr(people, "APPLE_VISION_HUMAN_AVAILABLE", False)
    monkeypatch.setattr(people, "HAAR_AVAILABLE", True)
    # Face at (100, 40, 60, 60) expands to x=55..205 (w=150), y=25..196 (h=171).
    # Upper-body at (55, 25, 150, 170) overlaps with IoU > 0.95 -> face wins (0.72 > 0.58).
    # Second upper-body at (420, 40, 120, 150) is disjoint -> kept.
    monkeypatch.setattr(people, "_FACE_CASCADE", _StubCascade([(100, 40, 60, 60)]))
    monkeypatch.setattr(
        people,
        "_UPPERBODY_CASCADE",
        _StubCascade([(55, 25, 150, 170), (420, 40, 120, 150)]),
    )

    frame = np.zeros((360, 640, 3), dtype=np.uint8)
    dets = people.detect_people(frame, min_confidence=0.45)

    assert len(dets) == 2
    assert all(d["detector"] == "opencv_haar" for d in dets)
    assert dets[0]["confidence"] == pytest.approx(people.HAAR_FACE_CONFIDENCE)
    assert dets[1]["confidence"] == pytest.approx(people.HAAR_UPPERBODY_CONFIDENCE)
    assert dets[0]["w"] > 60 and dets[0]["h"] > 60

    # Raising min_confidence above upper-body threshold keeps only the face-derived box.
    strict_dets = people.detect_people(frame, min_confidence=0.65)
    assert len(strict_dets) == 1
    assert strict_dets[0]["confidence"] == pytest.approx(people.HAAR_FACE_CONFIDENCE)


@pytest.mark.skipif(not HAS_NUMPY, reason="numpy not installed")
def test_apple_vision_runtime_error_sets_flag_and_falls_back_to_haar(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    if not people.CV2_AVAILABLE:
        pytest.skip("cv2 not installed")

    class _FakeObjc:
        @staticmethod
        def autorelease_pool() -> Any:
            return nullcontext()

    class _FakeNSData:
        @staticmethod
        def dataWithBytes_length_(raw: bytes, length: int) -> bytes:
            return raw

    class _FailingQuartz:
        @staticmethod
        def CGImageSourceCreateWithData(data: Any, opts: Any) -> Any:
            raise RuntimeError("XPC connection interrupted")

    monkeypatch.setattr(people, "ONNX_AVAILABLE", False)
    monkeypatch.setattr(people, "APPLE_VISION_HUMAN_AVAILABLE", True)
    monkeypatch.setattr(people, "_APPLE_VISION_HUMAN_FAILED", False)
    monkeypatch.setattr(people, "_objc", _FakeObjc)
    monkeypatch.setattr(people, "_NSData", _FakeNSData)
    monkeypatch.setattr(people, "_Quartz", _FailingQuartz)
    monkeypatch.setattr(people, "HAAR_AVAILABLE", True)
    monkeypatch.setattr(people, "_FACE_CASCADE", _StubCascade([(120, 60, 50, 50)]))
    monkeypatch.setattr(people, "_UPPERBODY_CASCADE", None)

    assert people.get_people_detector_name() == "apple_vision_human"

    frame = np.zeros((360, 640, 3), dtype=np.uint8)
    dets = people.detect_people(frame, min_confidence=0.45)

    assert people._APPLE_VISION_HUMAN_FAILED is True
    assert people.get_people_detector_name() == "opencv_haar"
    assert len(dets) == 1
    assert dets[0]["detector"] == "opencv_haar"


# --------------------------------------------------------------------------- #
# get_people_detector_name()
# --------------------------------------------------------------------------- #


def test_get_people_detector_name_modes(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(people, "NUMPY_AVAILABLE", True)
    monkeypatch.setattr(people, "CV2_AVAILABLE", True)

    # 0. Primary YOLO11 ONNX active when model is present
    monkeypatch.setattr(people, "ONNX_AVAILABLE", True)
    monkeypatch.setattr(people, "_ONNX_FAILED", False)
    monkeypatch.setattr(people, "_find_yolo_onnx_model", lambda: Path("yolo11s_960.onnx"))
    assert people.get_people_detector_name() == "yolo11_onnx"

    # Disable ONNX to test Apple Vision and Haar fallbacks
    monkeypatch.setattr(people, "ONNX_AVAILABLE", False)

    # 1. Apple Vision active
    monkeypatch.setattr(people, "APPLE_VISION_HUMAN_AVAILABLE", True)
    monkeypatch.setattr(people, "_APPLE_VISION_HUMAN_FAILED", False)
    monkeypatch.setattr(people, "HAAR_AVAILABLE", True)
    assert people.get_people_detector_name() == "apple_vision_human"

    # 2. Apple Vision failed -> falls back to opencv_haar
    monkeypatch.setattr(people, "_APPLE_VISION_HUMAN_FAILED", True)
    assert people.get_people_detector_name() == "opencv_haar"

    # 3. Apple Vision unavailable, Haar available -> opencv_haar
    monkeypatch.setattr(people, "APPLE_VISION_HUMAN_AVAILABLE", False)
    monkeypatch.setattr(people, "_APPLE_VISION_HUMAN_FAILED", False)
    assert people.get_people_detector_name() == "opencv_haar"

    # 4. Neither available -> unavailable
    monkeypatch.setattr(people, "HAAR_AVAILABLE", False)
    assert people.get_people_detector_name() == "unavailable"
