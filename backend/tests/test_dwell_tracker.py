"""Unit tests for backend.cv_engine.dwell_tracker."""

from __future__ import annotations

import json
import math
from pathlib import Path
import sys
import threading

from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from cv_engine.dwell_tracker import (  # noqa: E402
    ALLOWED_MIN_DWELL,
    DEFAULT_PERIMETER,
    DwellTracker,
    normalize_perimeter,
    point_in_polygon,
    tracker,
)
import database  # noqa: E402
from main import app  # noqa: E402
from routers import cv as cv_router  # noqa: E402


def _make_person(
    nx: float,
    ny: float,
    nw: float = 0.10,
    nh: float = 0.30,
    confidence: float = 0.92,
) -> dict:
    return {"bbox": [nx, ny, nw, nh], "confidence": confidence}


def test_constants_and_singleton() -> None:
    assert DEFAULT_PERIMETER == [
        [0.15, 0.35],
        [0.85, 0.35],
        [0.85, 0.92],
        [0.15, 0.92],
    ]
    assert ALLOWED_MIN_DWELL == (5, 15, 30)
    assert isinstance(tracker, DwellTracker)


def test_normalize_perimeter_valid_and_clamping() -> None:
    pts = [[-0.25, 0.1], [1.4, -0.5], [0.5, 1.2]]
    result = normalize_perimeter(pts)
    assert result == [[0.0, 0.1], [1.0, 0.0], [0.5, 1.0]]


def test_normalize_perimeter_invalid_inputs_return_default_copy() -> None:
    invalid_inputs = [
        None,
        [],
        [[0.1, 0.1], [0.9, 0.9]],  # fewer than 3 points
        "not-a-polygon",
        [[0.1, 0.2], [0.5], [0.8, 0.8]],
        [[0.1, 0.2], [math.nan, 0.5], [0.8, 0.8]],
        [[0.1, 0.2], [math.inf, 0.5], [0.8, 0.8]],
        [[True, 0.2], [0.5, 0.5], [0.8, 0.8]],
    ]
    for bad in invalid_inputs:
        normalized = normalize_perimeter(bad)
        assert normalized == DEFAULT_PERIMETER
        # Mutating returned list must not mutate DEFAULT_PERIMETER
        normalized[0][0] = 0.99
        assert DEFAULT_PERIMETER[0][0] == 0.15


def test_point_in_polygon_convex_and_concave() -> None:
    # Default rectangle: x in [0.15, 0.85], y in [0.35, 0.92]
    assert point_in_polygon(0.50, 0.60, DEFAULT_PERIMETER) is True
    assert point_in_polygon(0.16, 0.36, DEFAULT_PERIMETER) is True
    assert point_in_polygon(0.10, 0.60, DEFAULT_PERIMETER) is False
    assert point_in_polygon(0.90, 0.60, DEFAULT_PERIMETER) is False
    assert point_in_polygon(0.50, 0.20, DEFAULT_PERIMETER) is False
    assert point_in_polygon(0.50, 0.95, DEFAULT_PERIMETER) is False

    # Concave L-shaped polygon
    l_shape = [
        [0.1, 0.1],
        [0.5, 0.1],
        [0.5, 0.5],
        [0.9, 0.5],
        [0.9, 0.9],
        [0.1, 0.9],
    ]
    assert point_in_polygon(0.25, 0.25, l_shape) is True
    assert point_in_polygon(0.75, 0.75, l_shape) is True
    assert point_in_polygon(0.75, 0.25, l_shape) is False  # in concave notch
    assert point_in_polygon(0.5, 0.5, [[0.0, 0.0], [1.0, 1.0]]) is False


def test_passerby_inside_for_3s_not_counted() -> None:
    t = DwellTracker()
    box = _make_person(0.40, 0.45)  # footpoint (0.45, 0.75) -> inside

    res = {}
    for sec in range(1, 4):  # 3 seconds total (< 5s threshold)
        res = t.update(
            source_id="stand-a",
            person_boxes=[box],
            perimeter=DEFAULT_PERIMETER,
            min_dwell_sec=5,
            dt_sec=1.0,
            now_ts=100.0 + sec,
        )

    assert res["in_perimeter_count"] == 1
    assert res["newly_counted"] == 0
    assert res["counted_attendees_total"] == 0
    assert len(res["tracked_people"]) == 1

    person = res["tracked_people"][0]
    assert person["in_perimeter"] is True
    assert person["dwell_sec"] == 3.0
    assert person["min_dwell_sec"] == 5
    assert person["counted"] is False
    assert person["just_counted"] is False


def test_attendee_inside_for_5s_counted_once_not_double_counted() -> None:
    t = DwellTracker()
    track_ids: set[int] = set()

    for sec in range(1, 8):  # 1s through 7s
        # Slight realistic jitter each frame
        box = _make_person(0.40 + (sec % 2) * 0.01, 0.45)
        res = t.update(
            source_id="stand-b",
            person_boxes=[box],
            perimeter=DEFAULT_PERIMETER,
            min_dwell_sec=5,
            dt_sec=1.0,
            now_ts=200.0 + sec,
        )
        assert len(res["tracked_people"]) == 1
        person = res["tracked_people"][0]
        track_ids.add(person["track_id"])

        assert person["in_perimeter"] is True
        assert person["dwell_sec"] == float(sec)

        if sec < 5:
            assert person["counted"] is False
            assert person["just_counted"] is False
            assert res["newly_counted"] == 0
            assert res["counted_attendees_total"] == 0
        elif sec == 5:
            assert person["counted"] is True
            assert person["just_counted"] is True
            assert res["newly_counted"] == 1
            assert res["counted_attendees_total"] == 1
        else:
            # At 6s and 7s: still counted, NOT double-counted
            assert person["counted"] is True
            assert person["just_counted"] is False
            assert res["newly_counted"] == 0
            assert res["counted_attendees_total"] == 1

    assert len(track_ids) == 1


def test_min_dwell_sec_15_threshold() -> None:
    t = DwellTracker()
    box = _make_person(0.45, 0.45)

    for sec in range(1, 17):
        res = t.update(
            source_id="stand-15",
            person_boxes=[box],
            perimeter=DEFAULT_PERIMETER,
            min_dwell_sec=15,
            dt_sec=1.0,
            now_ts=300.0 + sec,
        )
        person = res["tracked_people"][0]
        assert person["min_dwell_sec"] == 15
        if sec < 15:
            assert person["counted"] is False
            assert person["just_counted"] is False
            assert res["counted_attendees_total"] == 0
        elif sec == 15:
            assert person["counted"] is True
            assert person["just_counted"] is True
            assert res["newly_counted"] == 1
            assert res["counted_attendees_total"] == 1
        else:
            assert person["counted"] is True
            assert person["just_counted"] is False
            assert res["newly_counted"] == 0
            assert res["counted_attendees_total"] == 1


def test_min_dwell_sec_30_threshold() -> None:
    t = DwellTracker()
    box = _make_person(0.45, 0.45)

    for sec in range(1, 32):
        res = t.update(
            source_id="stand-30",
            person_boxes=[box],
            perimeter=DEFAULT_PERIMETER,
            min_dwell_sec=30,
            dt_sec=1.0,
            now_ts=400.0 + sec,
        )
        person = res["tracked_people"][0]
        assert person["min_dwell_sec"] == 30
        if sec < 30:
            assert person["counted"] is False
            assert person["just_counted"] is False
            assert res["counted_attendees_total"] == 0
        elif sec == 30:
            assert person["counted"] is True
            assert person["just_counted"] is True
            assert res["newly_counted"] == 1
            assert res["counted_attendees_total"] == 1
        else:
            assert person["counted"] is True
            assert person["just_counted"] is False
            assert res["newly_counted"] == 0
            assert res["counted_attendees_total"] == 1


def test_person_outside_perimeter_never_counted() -> None:
    t = DwellTracker()
    outside_boxes = [
        _make_person(0.01, 0.45, 0.08, 0.30),  # footpoint (0.05, 0.75) left of zone
        _make_person(0.40, 0.05, 0.10, 0.20),  # footpoint (0.45, 0.25) above zone
        _make_person(0.40, 0.70, 0.10, 0.28),  # footpoint (0.45, 0.98) below zone
    ]

    for sec in range(1, 15):
        res = t.update(
            source_id="stand-outside",
            person_boxes=outside_boxes,
            perimeter=DEFAULT_PERIMETER,
            min_dwell_sec=5,
            dt_sec=1.0,
            now_ts=500.0 + sec,
        )
        assert res["in_perimeter_count"] == 0
        assert res["newly_counted"] == 0
        assert res["counted_attendees_total"] == 0
        assert len(res["tracked_people"]) == 3
        for person in res["tracked_people"]:
            assert person["in_perimeter"] is False
            assert person["dwell_sec"] == 0.0
            assert person["counted"] is False
            assert person["just_counted"] is False


def test_reset_source_clears_counts_on_video_loop() -> None:
    t = DwellTracker()
    box = _make_person(0.45, 0.45)

    # First pass on video-1 and video-2: both reach 5s and get counted
    for sec in range(1, 6):
        res1 = t.update(
            source_id="video-1",
            person_boxes=[box],
            perimeter=DEFAULT_PERIMETER,
            min_dwell_sec=5,
            dt_sec=1.0,
            now_ts=600.0 + sec,
        )
        res2 = t.update(
            source_id="video-2",
            person_boxes=[box],
            perimeter=DEFAULT_PERIMETER,
            min_dwell_sec=5,
            dt_sec=1.0,
            now_ts=600.0 + sec,
        )
    assert res1["counted_attendees_total"] == 1
    assert res2["counted_attendees_total"] == 1

    # Video-1 loops -> reset only video-1
    t.reset_source("video-1")

    # After reset, video-1 starts fresh with 0 counted and dwell_sec=1.0
    after_reset = t.update(
        source_id="video-1",
        person_boxes=[box],
        perimeter=DEFAULT_PERIMETER,
        min_dwell_sec=5,
        dt_sec=1.0,
        now_ts=700.0,
    )
    assert after_reset["counted_attendees_total"] == 0
    assert after_reset["newly_counted"] == 0
    assert after_reset["tracked_people"][0]["dwell_sec"] == 1.0
    assert after_reset["tracked_people"][0]["counted"] is False

    # Video-2 is unaffected by video-1 reset
    still_counted = t.update(
        source_id="video-2",
        person_boxes=[box],
        perimeter=DEFAULT_PERIMETER,
        min_dwell_sec=5,
        dt_sec=1.0,
        now_ts=606.0,
    )
    assert still_counted["counted_attendees_total"] == 1
    assert still_counted["tracked_people"][0]["counted"] is True


def test_stale_track_pruning_after_4s() -> None:
    t = DwellTracker()
    box = _make_person(0.45, 0.45)

    first = t.update(
        source_id="prune-cam",
        person_boxes=[box],
        perimeter=DEFAULT_PERIMETER,
        min_dwell_sec=5,
        dt_sec=1.0,
        now_ts=1000.0,
    )
    first_id = first["tracked_people"][0]["track_id"]
    assert first["tracked_people"][0]["dwell_sec"] == 1.0

    # Unseen for 4.5s (> 4.0s) -> old track pruned, new track created with dwell_sec=1.0
    later = t.update(
        source_id="prune-cam",
        person_boxes=[box],
        perimeter=DEFAULT_PERIMETER,
        min_dwell_sec=5,
        dt_sec=1.0,
        now_ts=1004.5,
    )
    later_person = later["tracked_people"][0]
    assert later_person["track_id"] != first_id
    assert later_person["dwell_sec"] == 1.0
    assert later_person["counted"] is False


def test_dt_clamping_and_thread_safety() -> None:
    t = DwellTracker()
    box = _make_person(0.45, 0.45)

    # dt_sec below 0.1 clamps to 0.1; above 5.0 clamps to 5.0
    low = t.update(
        source_id="clamp-low",
        person_boxes=[box],
        perimeter=DEFAULT_PERIMETER,
        min_dwell_sec=5,
        dt_sec=0.01,
        now_ts=10.0,
    )
    assert low["tracked_people"][0]["dwell_sec"] == 0.1

    high = t.update(
        source_id="clamp-high",
        person_boxes=[box],
        perimeter=DEFAULT_PERIMETER,
        min_dwell_sec=5,
        dt_sec=20.0,
        now_ts=10.0,
    )
    assert high["tracked_people"][0]["dwell_sec"] == 5.0
    assert high["counted_attendees_total"] == 1

    # Concurrent updates across independent sources
    errors: list[Exception] = []

    def worker(idx: int) -> None:
        try:
            src = f"thread-src-{idx}"
            for step in range(1, 6):
                t.update(
                    source_id=src,
                    person_boxes=[box],
                    perimeter=DEFAULT_PERIMETER,
                    min_dwell_sec=5,
                    dt_sec=1.0,
                    now_ts=50.0 + step,
                )
        except Exception as exc:  # pragma: no cover
            errors.append(exc)

    threads = [threading.Thread(target=worker, args=(i,)) for i in range(8)]
    for th in threads:
        th.start()
    for th in threads:
        th.join()

    assert errors == []
    for i in range(8):
        check = t.update(
            source_id=f"thread-src-{i}",
            person_boxes=[box],
            perimeter=DEFAULT_PERIMETER,
            min_dwell_sec=5,
            dt_sec=1.0,
            now_ts=56.0,
        )
        assert check["counted_attendees_total"] == 1


def test_box_inside_perimeter_center_overlap_and_outside() -> None:
    # Center inside DEFAULT_PERIMETER [0.15..0.85, 0.35..0.92]
    assert cv_router._box_inside_perimeter([0.40, 0.50, 0.15, 0.10], DEFAULT_PERIMETER) is True

    # Center at (0.11, 0.55) is outside, but right corners (0.17, 0.50) & (0.17, 0.60) overlap inside
    assert cv_router._box_inside_perimeter([0.05, 0.50, 0.12, 0.10], DEFAULT_PERIMETER) is True

    # Completely outside (left, above, right)
    assert cv_router._box_inside_perimeter([0.01, 0.50, 0.10, 0.10], DEFAULT_PERIMETER) is False
    assert cv_router._box_inside_perimeter([0.40, 0.10, 0.15, 0.15], DEFAULT_PERIMETER) is False
    assert cv_router._box_inside_perimeter([0.88, 0.50, 0.10, 0.10], DEFAULT_PERIMETER) is False

    # Invalid inputs
    assert cv_router._box_inside_perimeter(None, DEFAULT_PERIMETER) is False
    assert cv_router._box_inside_perimeter([0.40, 0.50], DEFAULT_PERIMETER) is False
    assert cv_router._box_inside_perimeter([0.40, 0.50, 0.15, 0.10], [[0.1, 0.1], [0.9, 0.9]]) is False


def test_analyze_frame_perimeter_exclusion_and_toggle(tmp_path: Path, monkeypatch) -> None:
    monkeypatch.setattr(database, "DB_DIR", tmp_path)
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "test_hackstage.db")
    monkeypatch.setattr(database, "LOGOS_DIR", tmp_path / "logos")
    monkeypatch.setattr(database, "EVIDENCE_DIR", tmp_path / "evidence")
    monkeypatch.setattr(database, "UPLOADS_DIR", tmp_path / "uploads")
    database.init_db()

    conn = database.get_connection()
    try:
        conn.execute(
            "INSERT INTO brands (id, name, tier, keywords_json) VALUES (?, ?, ?, ?)",
            ("b_in", "InsideBrand", "partner", "[]"),
        )
        conn.execute(
            "INSERT INTO brands (id, name, tier, keywords_json) VALUES (?, ?, ?, ?)",
            ("b_out", "OutsideBrand", "partner", "[]"),
        )
        conn.execute(
            """
            INSERT INTO media_sources (id, name, source_type, url, state, fps, perimeter_json, min_dwell_sec)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "src_test_perim",
                "Test Stand Cam",
                "cctv",
                "webcam://test",
                "live",
                1.0,
                json.dumps(DEFAULT_PERIMETER),
                5,
            ),
        )
        conn.commit()
    finally:
        conn.close()

    detector_payload: dict = {}

    async def fake_external_detector(
        frame_bytes: bytes,
        brands: list[dict],
        source_id: str,
        stand_brand_id: str | None = None,
    ) -> dict:
        return detector_payload

    monkeypatch.setattr(cv_router, "_run_external_detector", fake_external_detector)
    monkeypatch.setattr(
        cv_router,
        "_save_annotated_frame_evidence",
        lambda *_args, **_kwargs: "/media/evidence/test.jpg",
    )

    inside_box = {
        "kind": "logo_screentime",
        "label": "InsideBrand",
        "brand_id": "b_in",
        "brand_name": "InsideBrand",
        "confidence": 0.91,
        "bbox": [0.40, 0.50, 0.15, 0.10],
    }
    outside_box = {
        "kind": "logo_screentime",
        "label": "OutsideBrand",
        "brand_id": "b_out",
        "brand_name": "OutsideBrand",
        "confidence": 0.89,
        "bbox": [0.20, 0.05, 0.15, 0.10],
    }
    inside_det = {
        "brand_id": "b_in",
        "brand_name": "InsideBrand",
        "kind": "logo_screentime",
        "value": 1.5,
        "confidence": 0.91,
    }
    outside_det = {
        "brand_id": "b_out",
        "brand_name": "OutsideBrand",
        "kind": "logo_screentime",
        "value": 1.5,
        "confidence": 0.89,
    }

    with TestClient(app) as client:
        # 1) Only inside logo with perimeter_enabled=True -> 0 logo_screentime detections, box omitted
        detector_payload = {
            "engine_info": {"frame_size": {"width": 1000, "height": 1000}},
            "people_count": 0,
            "boxes": [inside_box],
            "detections": [inside_det],
            "uncertain": [],
        }
        resp_only_in = client.post(
            "/api/cv/analyze-frame",
            files={"file": ("frame.jpg", b"\xff\xd8\xff\xe0test", "image/jpeg")},
            data={"source_id": "src_test_perim", "perimeter_enabled": "true"},
        )
        assert resp_only_in.status_code == 200
        body_only_in = resp_only_in.json()
        assert body_only_in["boxes"] == []
        assert [d for d in body_only_in["detections"] if d["kind"] == "logo_screentime"] == []

        # 2) Both inside & outside logos with perimeter_enabled=True -> only outside logo counted & returned
        detector_payload = {
            "engine_info": {"frame_size": {"width": 1000, "height": 1000}},
            "people_count": 0,
            "boxes": [inside_box, outside_box],
            "detections": [inside_det, outside_det],
            "uncertain": [],
        }
        resp_mixed = client.post(
            "/api/cv/analyze-frame",
            files={"file": ("frame.jpg", b"\xff\xd8\xff\xe0test", "image/jpeg")},
            data={"source_id": "src_test_perim", "perimeter_enabled": "true"},
        )
        assert resp_mixed.status_code == 200
        body_mixed = resp_mixed.json()
        assert len(body_mixed["boxes"]) == 1
        assert body_mixed["boxes"][0]["brand_id"] == "b_out"
        mixed_logos = [d for d in body_mixed["detections"] if d["kind"] == "logo_screentime"]
        assert len(mixed_logos) == 1
        assert mixed_logos[0]["brand_id"] == "b_out"

        # 3) perimeter_enabled=False -> logo inside perimeter IS counted normally
        resp_off = client.post(
            "/api/cv/analyze-frame",
            files={"file": ("frame.jpg", b"\xff\xd8\xff\xe0test", "image/jpeg")},
            data={"source_id": "src_test_perim", "perimeter_enabled": "false"},
        )
        assert resp_off.status_code == 200
        body_off = resp_off.json()
        assert len(body_off["boxes"]) == 2
        off_logos = [d for d in body_off["detections"] if d["kind"] == "logo_screentime"]
        assert {d["brand_id"] for d in off_logos} == {"b_in", "b_out"}
