"""Unit tests for Task 2.1 production CV upgrades:
1. Swappable RT-DETR-L / YOLO11 ONNX detector config & tensor auto-detection.
2. BoT-SORT appearance Re-ID across 2-frame occlusion & crossing attendees.
3. Stage-2 SigLIP crop verification, 2-hit temporal smoothing, and Linux RapidOCR fallback.
4. GDPR face/head blurring on saved evidence snapshots.
"""

from __future__ import annotations

import sys
from pathlib import Path
from typing import Any

import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import database  # noqa: E402
from cv_engine import detector, dwell_tracker, people, privacy  # noqa: E402
from routers import cv as cv_router  # noqa: E402

np = pytest.importorskip("numpy")
cv2 = pytest.importorskip("cv2")


# --------------------------------------------------------------------------- #
# 1. Swappable detector config & RT-DETR / YOLO ONNX tensor auto-detection
# --------------------------------------------------------------------------- #


def test_detector_model_config_and_fallback(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    models_dir = tmp_path / "models"
    models_dir.mkdir(parents=True)
    default_yolo = models_dir / "yolo11n.onnx"
    yolo11s = models_dir / "yolo11s.onnx"
    rtdetr_l = models_dir / "rtdetr-l.onnx"
    default_yolo.write_bytes(b"stub-yolo11n")
    yolo11s.write_bytes(b"stub-yolo11s")
    rtdetr_l.write_bytes(b"stub-rtdetr")

    monkeypatch.setattr(people, "MODELS_DIR", models_dir)
    monkeypatch.setattr(people, "ONNX_AVAILABLE", True)
    monkeypatch.setattr(people, "CV2_AVAILABLE", True)
    monkeypatch.setattr(people, "NUMPY_AVAILABLE", True)
    monkeypatch.setattr(people, "_ONNX_FAILED", False)
    people.reset_onnx_detector()

    # Default resolves to yolo11n.onnx
    monkeypatch.delenv("SPONSURF_DETECTOR_MODEL", raising=False)
    assert people.resolve_detector_model_path() == default_yolo
    assert people.get_people_detector_name() == "yolo11_onnx"

    # Explicit yolo11s.onnx (with and without extension)
    monkeypatch.setenv("SPONSURF_DETECTOR_MODEL", "yolo11s.onnx")
    assert people.resolve_detector_model_path() == yolo11s
    assert people.get_people_detector_name() == "yolo11_onnx"

    monkeypatch.setenv("SPONSURF_DETECTOR_MODEL", "yolo11s")
    assert people.resolve_detector_model_path() == yolo11s

    # Explicit rtdetr-l.onnx
    monkeypatch.setenv("SPONSURF_DETECTOR_MODEL", "rtdetr-l.onnx")
    assert people.resolve_detector_model_path() == rtdetr_l
    assert people.get_people_detector_name() == "rtdetr_onnx"

    # Missing custom model safely falls back to yolo11n.onnx
    monkeypatch.setenv("SPONSURF_DETECTOR_MODEL", "yolo11m.onnx")
    assert people.resolve_detector_model_path() == default_yolo
    assert people.get_people_detector_name() == "yolo11_onnx"


def test_decode_onnx_auto_detects_yolo_and_rtdetr_formats() -> None:
    # A) YOLO (1, 84, 8400): person (cls 0) vs car (cls 2)
    yolo_out = np.zeros((1, 84, 8400), dtype=np.float32)
    yolo_out[0, :4, 10] = [320.0, 240.0, 80.0, 200.0]
    yolo_out[0, 4, 10] = 0.88  # person
    yolo_out[0, :4, 20] = [100.0, 100.0, 60.0, 60.0]
    yolo_out[0, 6, 20] = 0.95  # car (should be filtered out)

    y_boxes, y_fmt = people.decode_onnx_person_outputs(
        [yolo_out],
        orig_w=640,
        orig_h=480,
        input_w=640,
        input_h=640,
        scale_x=1.0,
        scale_y=1.0,
        pad_left=0.0,
        pad_top=80.0,
        conf_thr=0.25,
    )
    assert y_fmt == "yolo"
    assert len(y_boxes) == 1
    assert y_boxes[0][:4] == pytest.approx((280.0, 60.0, 360.0, 260.0), abs=1e-3)
    assert y_boxes[0][4] == pytest.approx(0.88, abs=1e-4)

    # B) Ultralytics RT-DETR (1, 300, 84) normalized [cx, cy, w, h] + logits
    rtdetr_out = np.zeros((1, 300, 84), dtype=np.float32)
    rtdetr_out[0, :, 4:] = -10.0
    rtdetr_out[0, 5, :4] = [0.5, 0.5, 0.25, 0.5]
    rtdetr_out[0, 5, 4] = 3.0  # sigmoid(3.0) ~= 0.9526
    rtdetr_out[0, 7, :4] = [0.2, 0.2, 0.1, 0.1]
    rtdetr_out[0, 7, 5] = 4.0  # bicycle (not person)

    r_boxes, r_fmt = people.decode_onnx_person_outputs(
        [rtdetr_out],
        orig_w=1000,
        orig_h=500,
        input_w=640,
        input_h=640,
        scale_x=0.64,
        scale_y=1.28,
        conf_thr=0.30,
    )
    assert r_fmt == "rtdetr"
    assert len(r_boxes) == 1
    assert r_boxes[0][:4] == pytest.approx((375.0, 125.0, 625.0, 375.0), abs=1e-2)

    # C) 3-output RT-DETR (labels, boxes, scores)
    labels = np.array([[0, 2]], dtype=np.int64)
    boxes = np.array([[[100.0, 50.0, 220.0, 350.0], [10.0, 10.0, 50.0, 50.0]]], dtype=np.float32)
    scores = np.array([[0.91, 0.99]], dtype=np.float32)
    t_boxes, t_fmt = people.decode_onnx_person_outputs(
        [labels, boxes, scores],
        orig_w=640,
        orig_h=480,
        input_w=640,
        input_h=640,
        scale_x=1.0,
        scale_y=1.0,
        conf_thr=0.25,
        output_names=["labels", "boxes", "scores"],
        orig_target_sizes_used=True,
    )
    assert t_fmt == "rtdetr"
    assert len(t_boxes) == 1
    assert t_boxes[0][:4] == pytest.approx((100.0, 50.0, 220.0, 350.0), abs=1e-3)

    # D) 2-output HuggingFace RT-DETR (logits, pred_boxes)
    hf_logits = np.full((1, 10, 5), -8.0, dtype=np.float32)
    hf_logits[0, 2, 0] = 2.5  # sigmoid(2.5) ~= 0.924
    hf_boxes = np.zeros((1, 10, 4), dtype=np.float32)
    hf_boxes[0, 2] = [0.25, 0.5, 0.2, 0.4]
    hf_out, hf_fmt = people.decode_onnx_person_outputs(
        [hf_logits, hf_boxes],
        orig_w=800,
        orig_h=600,
        input_w=640,
        input_h=640,
        scale_x=640 / 800.0,
        scale_y=640 / 600.0,
        conf_thr=0.25,
    )
    assert hf_fmt == "rtdetr"
    assert len(hf_out) == 1
    assert hf_out[0][:4] == pytest.approx((120.0, 180.0, 280.0, 420.0), abs=1e-2)

    # E) Ultralytics RT-DETR (1, 300, 6) normalized [cx, cy, w, h, score, class_id]
    rtdetr_nms = np.zeros((1, 300, 6), dtype=np.float32)
    rtdetr_nms[0, 0] = [0.5149, 0.3120, 0.0317, 0.1641, 0.8491, 0.0]
    rtdetr_nms[0, 1] = [0.1143, 0.2929, 0.2276, 0.1185, 0.3675, 13.0]
    nms_out, nms_fmt = people.decode_onnx_person_outputs(
        [rtdetr_nms],
        orig_w=1280,
        orig_h=720,
        input_w=640,
        input_h=640,
        scale_x=640 / 1280.0,
        scale_y=640 / 720.0,
        conf_thr=0.20,
        model_format="rtdetr",
    )
    assert nms_fmt == "rtdetr"
    assert len(nms_out) == 1
    x1, y1, x2, y2, conf = nms_out[0]
    assert x1 < x2 and y1 < y2
    assert (x1 + x2) / 2 == pytest.approx(659.072, abs=1.0)
    assert (y1 + y2) / 2 == pytest.approx(224.64, abs=1.0)
    assert conf == pytest.approx(0.8491, abs=1e-4)


def test_onnx_detector_end_to_end_with_stub_rtdetr_session(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    model_file = tmp_path / "rtdetr-l.onnx"
    model_file.write_bytes(b"stub")

    class _IoMeta:
        def __init__(self, name: str, shape: list[Any]) -> None:
            self.name = name
            self.shape = shape

    class _StubSession:
        def __init__(self, *_args: Any, **_kwargs: Any) -> None:
            pass

        def get_inputs(self) -> list[_IoMeta]:
            return [_IoMeta("images", [1, 3, 640, 640])]

        def get_outputs(self) -> list[_IoMeta]:
            return [_IoMeta("output0", [1, 300, 84])]

        def run(self, _output_names: Any, feed: dict[str, Any]) -> list[np.ndarray]:
            assert feed["images"].shape == (1, 3, 640, 640)
            out = np.full((1, 300, 84), -10.0, dtype=np.float32)
            out[0, 0, :4] = [0.5, 0.5, 0.2, 0.4]
            out[0, 0, 4] = 4.0
            return [out]

    class _StubOrt:
        @staticmethod
        def get_available_providers() -> list[str]:
            return ["CPUExecutionProvider"]

        @staticmethod
        def SessionOptions() -> object:
            return object()

        InferenceSession = _StubSession

    monkeypatch.setattr(people, "_ort", _StubOrt)
    monkeypatch.setattr(people, "ONNX_AVAILABLE", True)
    monkeypatch.setattr(people, "_ONNX_FAILED", False)

    det = people.OnnxYoloPersonDetector(model_path=model_file)
    frame = np.full((480, 640, 3), 120, dtype=np.uint8)
    hits = det.detect(frame, conf_thr=0.25)
    assert len(hits) == 1
    assert hits[0]["detector"] == "rtdetr-onnx"
    assert hits[0]["x"] == pytest.approx(256, abs=2)
    assert hits[0]["y"] == pytest.approx(144, abs=2)
    assert hits[0]["w"] == pytest.approx(128, abs=2)
    assert hits[0]["h"] == pytest.approx(192, abs=2)


# --------------------------------------------------------------------------- #
# 2. BoT-SORT Re-ID across 2-frame occlusion & crossing
# --------------------------------------------------------------------------- #


def _unit_hist(idx: int, length: int = 32) -> list[float]:
    vec = [0.0] * length
    vec[idx % length] = 1.0
    return vec


def test_botsort_reid_preserves_track_id_and_dwell_across_2_frame_occlusion() -> None:
    tracker = dwell_tracker.DwellTracker()
    perim = dwell_tracker.DEFAULT_PERIMETER
    attendee_hist = _unit_hist(2)
    occluder_hist = _unit_hist(18)

    # Frame 1 & 2: Attendee A stands inside perimeter (dwell = 2.0s)
    r1 = tracker.update(
        "cam-botsort",
        [{"bbox": [0.40, 0.45, 0.10, 0.30], "confidence": 0.90, "hist": attendee_hist}],
        perim,
        min_dwell_sec=5,
        dt_sec=1.0,
        now_ts=10.0,
    )
    attendee_id = r1["tracked_people"][0]["track_id"]

    r2 = tracker.update(
        "cam-botsort",
        [{"bbox": [0.405, 0.45, 0.10, 0.30], "confidence": 0.91, "hist": attendee_hist}],
        perim,
        min_dwell_sec=5,
        dt_sec=1.0,
        now_ts=11.0,
    )
    assert r2["tracked_people"][0]["track_id"] == attendee_id
    assert r2["tracked_people"][0]["dwell_sec"] == 2.0

    # Frame 3 & 4 (2-frame occlusion): Occluder B walks directly in front of A with a different shirt
    for step, box_x in enumerate((0.405, 0.415), start=1):
        occ_res = tracker.update(
            "cam-botsort",
            [{"bbox": [box_x, 0.45, 0.10, 0.30], "confidence": 0.92, "hist": occluder_hist}],
            perim,
            min_dwell_sec=5,
            dt_sec=1.0,
            now_ts=11.0 + step,
        )
        # Appearance gate prevents B from hijacking A's track_id!
        assert occ_res["tracked_people"][0]["track_id"] != attendee_id

    # Frame 5: Occluder B moves aside, Attendee A reappears slightly shifted -> Re-ID recovers A!
    r5 = tracker.update(
        "cam-botsort",
        [
            {"bbox": [0.43, 0.45, 0.10, 0.30], "confidence": 0.89, "hist": attendee_hist},
            {"bbox": [0.60, 0.45, 0.10, 0.30], "confidence": 0.90, "hist": occluder_hist},
        ],
        perim,
        min_dwell_sec=5,
        dt_sec=1.0,
        now_ts=14.0,
    )
    by_id = {p["track_id"]: p for p in r5["tracked_people"]}
    assert attendee_id in by_id
    assert by_id[attendee_id]["dwell_sec"] == 3.0


def test_botsort_crossing_people_do_not_swap_ids() -> None:
    tracker = dwell_tracker.DwellTracker()
    perim = dwell_tracker.DEFAULT_PERIMETER
    hist_left = _unit_hist(1)
    hist_right = _unit_hist(25)

    r0 = tracker.update(
        "cam-cross",
        [
            {"bbox": [0.25, 0.45, 0.10, 0.30], "confidence": 0.92, "hist": hist_left},
            {"bbox": [0.55, 0.45, 0.10, 0.30], "confidence": 0.92, "hist": hist_right},
        ],
        perim,
        dt_sec=1.0,
        now_ts=1.0,
    )
    id_left = r0["tracked_people"][0]["track_id"]
    id_right = r0["tracked_people"][1]["track_id"]
    assert id_left != id_right

    # Both overlap near x=0.40 then cross past each other
    tracker.update(
        "cam-cross",
        [
            {"bbox": [0.39, 0.45, 0.10, 0.30], "confidence": 0.90, "hist": hist_left},
            {"bbox": [0.41, 0.45, 0.10, 0.30], "confidence": 0.90, "hist": hist_right},
        ],
        perim,
        dt_sec=1.0,
        now_ts=2.0,
    )
    r2 = tracker.update(
        "cam-cross",
        [
            {"bbox": [0.54, 0.45, 0.10, 0.30], "confidence": 0.91, "hist": hist_left},
            {"bbox": [0.26, 0.45, 0.10, 0.30], "confidence": 0.91, "hist": hist_right},
        ],
        perim,
        dt_sec=1.0,
        now_ts=3.0,
    )
    # Match by bbox x to verify IDs followed their original person
    for p in r2["tracked_people"]:
        if p["bbox"][0] > 0.5:
            assert p["track_id"] == id_left
        else:
            assert p["track_id"] == id_right


# --------------------------------------------------------------------------- #
# 3. Stage-2 SigLIP verifier, 2-hit temporal smoothing, and Linux RapidOCR
# --------------------------------------------------------------------------- #


def _make_logo_and_frame() -> tuple[np.ndarray, np.ndarray]:
    rng = np.random.default_rng(11)
    logo = np.full((170, 240, 3), 255, np.uint8)
    for _ in range(28):
        color = tuple(int(c) for c in rng.integers(0, 220, 3))
        x0, y0 = int(rng.integers(0, 210)), int(rng.integers(0, 140))
        cv2.rectangle(logo, (x0, y0), (x0 + 25, y0 + 25), color, -1)
    cv2.putText(logo, "SIG", (24, 105), cv2.FONT_HERSHEY_SIMPLEX, 2.0, (0, 0, 0), 5, cv2.LINE_AA)

    frame = np.full((480, 640, 3), 120, np.uint8)
    frame[140 : 140 + 170, 200 : 200 + 240] = logo
    return logo, frame


def test_siglip_verifier_graceful_noop_when_uninstalled(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(detector, "SIGLIP_AVAILABLE", False)
    verifier = detector.SigLIPCropVerifier()
    assert verifier.is_enabled() is False
    crop = np.zeros((40, 40, 3), dtype=np.uint8)
    out = verifier.verify_crop(crop, {"id": "b1", "name": "Acme"})
    assert out == {"verified": True, "score": 0.0, "backend": "none", "skipped": True}


def test_siglip_stage2_filters_borderline_hits(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    logo, frame = _make_logo_and_frame()
    logos_dir = tmp_path / "logos"
    logos_dir.mkdir(parents=True)
    logo_path = logos_dir / "sig.png"
    cv2.imwrite(str(logo_path), logo)

    monkeypatch.setattr(database, "LOGOS_DIR", logos_dir)
    monkeypatch.setattr(detector, "_run_ocr", lambda _f: [])
    detector.clear_logo_cache()

    brand = {"id": "b-sig", "name": "SigBrand", "logo_url": "/media/logos/sig.png"}

    # Force a borderline ORB match confidence (0.52 in [0.35, 0.75])
    monkeypatch.setattr(
        detector,
        "_match_logo",
        lambda *_a, **_kw: {
            "box": {"x": 200, "y": 140, "w": 240, "h": 170},
            "confidence": 0.52,
            "good_matches": 18,
            "inliers": 15,
            "geometric_ok": True,
        },
    )

    class _StubVerifier:
        def __init__(self, verdict: bool, score: float) -> None:
            self._verdict = verdict
            self._score = score
            self.calls = 0

        @property
        def backend_name(self) -> str:
            return "open_clip"

        def is_enabled(self) -> bool:
            return True

        def verify_crop(self, *_a: Any, **_kw: Any) -> dict[str, Any]:
            self.calls += 1
            return {
                "verified": self._verdict,
                "score": self._score,
                "backend": "open_clip",
                "skipped": False,
            }

    # Rejected by SigLIP -> dropped
    reject_verifier = _StubVerifier(False, 0.18)
    monkeypatch.setattr(detector, "_SIGLIP_VERIFIER", reject_verifier)
    res_rej = detector.analyze_frame(
        frame, [brand], "cam-sig", save_evidence=False, detect_people=False
    )
    assert reject_verifier.calls == 1
    assert res_rej["detections"] == []
    assert res_rej["engine_info"]["siglip_rejected"] == 1

    # Accepted by SigLIP -> kept & boosted with siglip metadata
    accept_verifier = _StubVerifier(True, 0.88)
    monkeypatch.setattr(detector, "_SIGLIP_VERIFIER", accept_verifier)
    res_acc = detector.analyze_frame(
        frame, [brand], "cam-sig", save_evidence=False, detect_people=False
    )
    assert accept_verifier.calls == 1
    assert len(res_acc["detections"]) == 1
    det = res_acc["detections"][0]
    assert det["confidence"] > 0.52
    assert det["metadata"]["siglip"] == {"verified": True, "score": 0.88, "backend": "open_clip"}


def test_temporal_smoothing_eliminates_strobe_flicker(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    logo, hit_frame = _make_logo_and_frame()
    empty_frame = np.full((480, 640, 3), 120, np.uint8)

    logos_dir = tmp_path / "logos"
    logos_dir.mkdir(parents=True)
    cv2.imwrite(str(logos_dir / "sig.png"), logo)
    monkeypatch.setattr(database, "LOGOS_DIR", logos_dir)
    monkeypatch.setattr(detector, "_run_ocr", lambda _f: [])
    detector.clear_logo_cache()
    detector.reset_temporal_smoother("cam-strobe")

    brand = {"id": "b-sig", "name": "SigBrand", "logo_url": "/media/logos/sig.png"}

    # [hit, miss, hit] -> strobe flicker suppressed on every frame
    r1 = detector.analyze_frame(
        hit_frame,
        [brand],
        "cam-strobe",
        save_evidence=False,
        detect_people=False,
        temporal_smoothing=True,
        now_ts=1.0,
    )
    assert r1["detections"] == []
    assert r1["engine_info"]["temporal_smoothing"]["suppressed_brands"] == ["b-sig"]

    r2 = detector.analyze_frame(
        empty_frame,
        [brand],
        "cam-strobe",
        save_evidence=False,
        detect_people=False,
        temporal_smoothing=True,
        now_ts=2.0,
    )
    assert r2["detections"] == []

    r3 = detector.analyze_frame(
        hit_frame,
        [brand],
        "cam-strobe",
        save_evidence=False,
        detect_people=False,
        temporal_smoothing=True,
        now_ts=3.0,
    )
    assert r3["detections"] == []

    # 2nd consecutive hit -> confirmed!
    r4 = detector.analyze_frame(
        hit_frame,
        [brand],
        "cam-strobe",
        save_evidence=False,
        detect_people=False,
        temporal_smoothing=True,
        now_ts=4.0,
    )
    assert len(r4["detections"]) == 1
    assert r4["detections"][0]["brand_id"] == "b-sig"


def test_linux_rapidocr_fallback_path(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("SPONSURF_DISABLE_OCR", raising=False)
    monkeypatch.setattr(detector, "APPLE_VISION_AVAILABLE", False)
    monkeypatch.setattr(detector, "_APPLE_VISION_FAILED", False)
    monkeypatch.setattr(detector, "RAPIDOCR_AVAILABLE", True)
    monkeypatch.setattr(detector, "_OCR_FAILED", False)

    def _stub_rapidocr(_img: Any) -> tuple[list[Any], list[float]]:
        box = [[20, 30], [220, 30], [220, 80], [20, 80]]
        return ([[box, "REDBULL STAGE", "0.93"]], [0.01])

    monkeypatch.setattr(detector, "_get_ocr_engine", lambda: _stub_rapidocr)

    caps = detector.engine_capabilities()
    assert caps["ocr"] is True
    assert caps["ocr_backend"] == "rapidocr"
    assert caps["rapidocr_ocr"] is True

    frame = np.full((240, 640, 3), 255, dtype=np.uint8)
    brands = [{"id": "rb1", "name": "RedBull", "keywords": ["redbull"]}]
    res = detector.analyze_frame(
        frame, brands, "cam-linux-ocr", save_evidence=False, detect_people=False
    )
    assert len(res["detections"]) == 1
    assert res["detections"][0]["brand_id"] == "rb1"
    assert res["detections"][0]["metadata"]["methods"] == ["ocr"]


# --------------------------------------------------------------------------- #
# 4. GDPR Face Blurring on saved evidence snapshots
# --------------------------------------------------------------------------- #


def _sharp_checkered_frame() -> tuple[np.ndarray, bytes]:
    frame = np.full((300, 400, 3), 200, dtype=np.uint8)
    # High-frequency checkerboard inside person head region [150..230, 40..100]
    for y in range(40, 100, 4):
        for x in range(150, 230, 4):
            val = 15 if ((x + y) // 4) % 2 == 0 else 245
            frame[y : y + 4, x : x + 4] = val
    # High-frequency checkerboard outside person region [20..80, 200..260]
    for y in range(200, 260, 4):
        for x in range(20, 80, 4):
            val = 15 if ((x + y) // 4) % 2 == 0 else 245
            frame[y : y + 4, x : x + 4] = val
    ok, buf = cv2.imencode(".png", frame)
    assert ok
    return frame, buf.tobytes()


def test_gdpr_face_blur_on_saved_evidence_and_toggle(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    evidence_dir = tmp_path / "evidence"
    evidence_dir.mkdir(parents=True)
    monkeypatch.setattr(database, "DB_DIR", tmp_path)
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "test.db")
    monkeypatch.setattr(database, "EVIDENCE_DIR", evidence_dir)

    _raw, frame_bytes = _sharp_checkered_frame()
    person_boxes = [
        {
            "kind": "stand_people",
            "label": "PERSON #1",
            "confidence": 0.90,
            "bbox": [150 / 400.0, 40 / 300.0, 80 / 400.0, 180 / 300.0],
        }
    ]

    # Default enabled (SPONSURF_GDPR_FACE_BLUR unset -> true)
    monkeypatch.delenv("SPONSURF_GDPR_FACE_BLUR", raising=False)
    assert privacy.is_gdpr_face_blur_enabled() is True
    url_blurred = cv_router._save_annotated_frame_evidence(
        frame_bytes, person_boxes, banner_label="GDPR TEST"
    )
    assert url_blurred is not None
    saved_blurred = cv2.imread(str(evidence_dir / url_blurred.rsplit("/", 1)[-1]))
    assert saved_blurred is not None

    head_roi_blurred = saved_blurred[45:95, 155:225]
    outside_roi_blurred = saved_blurred[205:255, 25:75]
    head_var_blurred = float(cv2.Laplacian(head_roi_blurred, cv2.CV_64F).var())
    outside_var_blurred = float(cv2.Laplacian(outside_roi_blurred, cv2.CV_64F).var())

    # Disabled (SPONSURF_GDPR_FACE_BLUR=false) -> head remains sharp
    monkeypatch.setenv("SPONSURF_GDPR_FACE_BLUR", "false")
    assert privacy.is_gdpr_face_blur_enabled() is False
    url_unblurred = cv_router._save_annotated_frame_evidence(
        frame_bytes, person_boxes, banner_label="GDPR OFF"
    )
    assert url_unblurred is not None
    saved_unblurred = cv2.imread(str(evidence_dir / url_unblurred.rsplit("/", 1)[-1]))
    assert saved_unblurred is not None

    head_roi_sharp = saved_unblurred[45:95, 155:225]
    head_var_sharp = float(cv2.Laplacian(head_roi_sharp, cv2.CV_64F).var())

    assert head_var_blurred < head_var_sharp * 0.25
    assert outside_var_blurred > head_var_blurred * 3.0


def test_detector_analyze_frame_applies_gdpr_blur_to_evidence(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    evidence_dir = tmp_path / "evidence"
    evidence_dir.mkdir(parents=True)
    monkeypatch.setattr(database, "EVIDENCE_DIR", evidence_dir)
    monkeypatch.delenv("SPONSURF_GDPR_FACE_BLUR", raising=False)
    monkeypatch.setattr(detector, "_run_ocr", lambda _f: [])
    monkeypatch.setattr(
        detector,
        "_detect_people",
        lambda _f: [{"x": 150, "y": 40, "w": 80, "h": 180, "confidence": 0.91}],
    )

    frame, _ = _sharp_checkered_frame()
    res = detector.analyze_frame(frame, [], "cam-gdpr", save_evidence=True)
    assert res["evidence_url"] is not None
    saved = cv2.imread(str(evidence_dir / res["evidence_url"].rsplit("/", 1)[-1]))
    assert saved is not None
    head_var = float(cv2.Laplacian(saved[45:95, 155:225], cv2.CV_64F).var())
    outside_var = float(cv2.Laplacian(saved[205:255, 25:75], cv2.CV_64F).var())
    assert head_var < outside_var * 0.25
