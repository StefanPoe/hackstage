"""Tests for Task 4.1: SPONSURF_DEMO_STREAMS public camera seeding and live telemetry."""
from __future__ import annotations

import json
import sys
from pathlib import Path
from unittest.mock import Mock

import numpy as np
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import database
from main import app
from schemas import MediaSource
from services import demo_streams, stream_worker as sw

FRAME = np.zeros((180, 320, 3), dtype=np.uint8)


@pytest.fixture
def isolated_db(tmp_path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.delenv("SPONSURF_DEMO_STREAMS", raising=False)
    monkeypatch.delenv("SPONSURF_ENV", raising=False)
    monkeypatch.delenv("SPONSURF_AUTH_ENABLED", raising=False)
    monkeypatch.delenv("SPONSURF_MAX_CAMERAS", raising=False)
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "demo_test.db")
    return tmp_path / "demo_test.db"


def test_default_disabled_in_local_and_pilot(isolated_db, monkeypatch):
    assert not demo_streams.is_enabled()
    assert demo_streams.resolve_demo_streams() == []

    monkeypatch.setenv("SPONSURF_ENV", "pilot")
    assert not demo_streams.is_enabled()

    monkeypatch.setenv("SPONSURF_ENV", "demo")
    assert demo_streams.is_enabled()
    resolved = demo_streams.resolve_demo_streams()
    assert 5 <= len(resolved) <= 10


def test_preset_seeding_roles_perimeters_and_idempotency(isolated_db, monkeypatch):
    monkeypatch.setenv("SPONSURF_DEMO_STREAMS", "true")
    monkeypatch.setattr(sw, "sync", lambda source: None)

    database.init_db()
    conn = database.get_connection()
    try:
        conn.execute(
            "INSERT INTO brands (id, name, tier) VALUES ('brd_cc', 'Coca-Cola', 'partner')"
        )
        conn.execute(
            "INSERT INTO brands (id, name, tier) VALUES ('brd_bt', 'Banca Transilvania', 'partner')"
        )
        conn.commit()
    finally:
        conn.close()

    # Re-run init_db now that brands exist -> should link stand cameras idempotently
    database.init_db()

    with TestClient(app) as client:
        resp = client.get("/api/cv/sources")
        assert resp.status_code == 200
        sources = resp.json()

    demo_sources = [s for s in sources if s["id"].startswith("demo_")]
    assert len(demo_sources) == len(demo_streams.PUBLIC_DEMO_STREAMS)
    assert 5 <= len(demo_sources) <= 10

    stands = [s for s in demo_sources if s["role"] == "stand"]
    stages = [s for s in demo_sources if s["role"] == "stage"]
    assert len(stands) == 6
    assert len(stages) == 2

    dublin = next(s for s in stands if s["id"] == "demo_dublin_temple_bar")
    assert dublin["state"] == "live"
    assert dublin["source_type"] == "cctv"
    assert dublin["brand_id"] == "brd_cc"
    assert dublin["perimeter"] == [[0.08, 0.45], [0.76, 0.45], [0.76, 0.96], [0.08, 0.96]]

    ts_stage = next(s for s in stages if s["id"] == "demo_times_square_crossroads")
    assert ts_stage["state"] == "live"
    assert ts_stage["source_type"] == "cctv"
    assert ts_stage["role"] == "stage"

    # Editing a perimeter in DB must survive another init_db() call (idempotent seeding)
    custom_perim = [[0.2, 0.2], [0.8, 0.2], [0.8, 0.8], [0.2, 0.8]]
    with TestClient(app) as client:
        patch_resp = client.put(
            "/api/cv/sources/demo_dublin_temple_bar/perimeter",
            json={"perimeter": custom_perim},
        )
        assert patch_resp.status_code == 200

    database.init_db()
    with TestClient(app) as client:
        after = client.get("/api/cv/sources/demo_dublin_temple_bar").json()
    assert after["perimeter"] == custom_perim


def test_custom_json_string_and_file_seeding(isolated_db, tmp_path, monkeypatch):
    custom = [
        {
            "id": "demo_custom_beach",
            "name": "Custom Beach Cam",
            "url": "https://example.org/beach/live.m3u8",
            "role": "stand",
            "perimeter": [[0.1, 0.5], [0.9, 0.5], [0.9, 0.95], [0.1, 0.95]],
            "min_dwell_sec": 15,
        },
        {
            "id": "demo_custom_stage",
            "name": "Custom Main Stage",
            "url": "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
            "role": "stage",
        },
    ]
    monkeypatch.setenv("SPONSURF_DEMO_STREAMS", json.dumps(custom))
    monkeypatch.setattr(sw, "sync", lambda source: None)
    database.init_db()

    with TestClient(app) as client:
        beach = client.get("/api/cv/sources/demo_custom_beach").json()
        stage = client.get("/api/cv/sources/demo_custom_stage").json()

    assert beach["role"] == "stand"
    assert beach["source_type"] == "cctv"
    assert beach["min_dwell_sec"] == 15
    assert beach["perimeter"] == [[0.1, 0.5], [0.9, 0.5], [0.9, 0.95], [0.1, 0.95]]
    assert stage["role"] == "stage"
    assert stage["source_type"] == "cctv"

    # Also verify file-path loading
    cfg_file = tmp_path / "streams.json"
    cfg_file.write_text(json.dumps(custom), encoding="utf-8")
    loaded = demo_streams.resolve_demo_streams(str(cfg_file))
    assert len(loaded) == 2
    assert loaded[0]["id"] == "demo_custom_beach"


def test_worker_telemetry_stand_and_stage_endpoints(isolated_db, monkeypatch):
    monkeypatch.setattr(sw, "sync", lambda source: None)
    database.init_db()

    with TestClient(app) as client:
        assert client.get("/api/cv/sources/nonexistent/telemetry").status_code == 404

        stand_src = client.post(
            "/api/cv/sources",
            json={
                "name": "Test Stand Cam",
                "source_type": "cctv",
                "role": "stand",
                "url": "rtsp://camera/stand",
            },
        ).json()
        stage_src = client.post(
            "/api/cv/sources",
            json={
                "name": "Test Stage Cam",
                "source_type": "youtube_live",
                "role": "stage",
                "url": "https://www.youtube.com/watch?v=KHy_n-EMWY8",
            },
        ).json()

        # Inactive source returns active=False telemetry
        idle_t = client.get(f"/api/cv/sources/{stand_src['id']}/telemetry").json()
        assert idle_t["active"] is False
        assert idle_t["people_count"] == 0

        # Simulate active Stand worker analyzing a frame
        stand_worker = sw.Worker(MediaSource(**stand_src))
        monkeypatch.setattr(
            sw.people,
            "detect_people",
            lambda f: [
                {"x": 40, "y": 40, "w": 60, "h": 100},
                {"x": 140, "y": 40, "w": 60, "h": 100},
            ],
        )
        monkeypatch.setattr(
            sw.dwell_tracker.tracker,
            "update",
            Mock(
                return_value={
                    "tracked_people": [
                        {"track_id": 1, "dwell_sec": 6.2, "in_perimeter": True},
                        {"track_id": 2, "dwell_sec": 3.4, "in_perimeter": True},
                    ],
                    "in_perimeter_count": 2,
                    "counted_attendees_total": 1,
                    "newly_counted": 1,
                }
            ),
        )
        sw.workers[stand_src["id"]] = stand_worker
        try:
            stand_worker._analyze(FRAME, 0.2)
            t = client.get(f"/api/cv/sources/{stand_src['id']}/telemetry").json()
            assert t["active"] is True
            assert t["connected"] is True
            assert t["people_count"] == 2
            assert t["inside_perimeter"] == 2
            assert t["counted_visitors"] == 1
            assert t["avg_dwell_sec"] == 4.8
            assert t["frames_analyzed"] == 1

            frame_resp = client.get(f"/api/cv/sources/{stand_src['id']}/frame.jpg")
            assert frame_resp.status_code == 200
            assert frame_resp.headers["content-type"].startswith("image/jpeg")
            assert frame_resp.content.startswith(b"\xff\xd8")
        finally:
            sw.workers.pop(stand_src["id"], None)

        # Simulate active Stage worker analyzing a frame with OCR + brand match
        stage_worker = sw.Worker(MediaSource(**stage_src))
        monkeypatch.setattr(sw.detector, "load_brands_from_db", lambda: [])
        monkeypatch.setattr(
            sw.detector,
            "analyze_frame",
            Mock(
                return_value={
                    "boxes": [],
                    "detections": [
                        {
                            "brand_id": "brd_1",
                            "brand_name": "LG",
                            "kind": "logo_screentime",
                            "value": 0.5,
                            "confidence": 0.88,
                        }
                    ],
                    "engine_info": {
                        "ocr_texts": [{"text": "OLD NAVY"}, {"text": "LG"}, {"text": "GEICO"}]
                    },
                }
            ),
        )
        monkeypatch.setattr(sw.status_engine, "record_detection_event", Mock())
        sw.workers[stage_src["id"]] = stage_worker
        try:
            stage_worker._analyze(FRAME, 0.5)
            t = client.get(f"/api/cv/sources/{stage_src['id']}/telemetry").json()
            assert t["active"] is True
            assert t["role"] == "stage"
            assert t["detections_count"] == 1
            assert t["ocr_texts"] == ["OLD NAVY", "LG", "GEICO"]
            assert t["recent_brands"] == ["LG"]
            assert t["frames_analyzed"] == 1
        finally:
            sw.workers.pop(stage_src["id"], None)
