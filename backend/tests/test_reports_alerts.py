"""Tests for Task 5.1: Upgraded PDF/CSV brand reports and SPONSURF_ALERT_WEBHOOK_URL alerts."""

from __future__ import annotations

import csv
import io
import json
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

import database  # noqa: E402
from routers import cv as cv_router  # noqa: E402
from routers import status as status_router  # noqa: E402
from schemas import MediaSource  # noqa: E402
from services import status_engine, stream_worker  # noqa: E402


@pytest.fixture(autouse=True)
def isolated_env(tmp_path, monkeypatch):
    """Isolate SQLite DB, media dirs, and WS broadcasts per test."""
    db_dir = tmp_path / "data"
    evidence_dir = db_dir / "evidence"
    logos_dir = db_dir / "logos"
    uploads_dir = db_dir / "uploads"
    demo_dir = db_dir / "demo_cctv"
    for d in (db_dir, evidence_dir, logos_dir, uploads_dir, demo_dir):
        d.mkdir(parents=True, exist_ok=True)

    monkeypatch.setattr(database, "DB_DIR", db_dir)
    monkeypatch.setattr(database, "DB_PATH", db_dir / "test_hackstage.db")
    monkeypatch.setattr(database, "EVIDENCE_DIR", evidence_dir)
    monkeypatch.setattr(database, "LOGOS_DIR", logos_dir)
    monkeypatch.setattr(database, "UPLOADS_DIR", uploads_dir)
    monkeypatch.setattr(database, "DEMO_CCTV_DIR", demo_dir)
    monkeypatch.delenv("SPONSURF_ALERT_WEBHOOK_URL", raising=False)
    monkeypatch.delenv("SPONSURF_TELEGRAM_CHAT_ID", raising=False)
    monkeypatch.delenv("SPONSURF_CLIENT_NAME", raising=False)
    monkeypatch.delenv("SPONSURF_EVENT_NAME", raising=False)

    async def fake_broadcast(event_type: str, payload: dict[str, Any]) -> None:
        return None

    monkeypatch.setattr(status_router.broadcaster, "broadcast", fake_broadcast)
    monkeypatch.setattr(cv_router.broadcaster, "broadcast", fake_broadcast)
    monkeypatch.setattr(status_engine.broadcaster, "broadcast", fake_broadcast)

    database.init_db()


def _make_client() -> TestClient:
    app = FastAPI()
    app.include_router(status_router.router)
    app.include_router(cv_router.router)
    return TestClient(app)


def _create_sample_jpeg(path: Path, color: tuple[int, int, int] = (40, 120, 210)) -> None:
    from PIL import Image

    img = Image.new("RGB", (320, 180), color)
    img.save(path, format="JPEG")


def test_brand_report_csv_and_pdf_include_pilot_sections(monkeypatch):
    monkeypatch.setenv("SPONSURF_CLIENT_NAME", "NIBIRU Beverage Group")
    monkeypatch.setenv("SPONSURF_EVENT_NAME", "Beach, Please! 2026")
    monkeypatch.setenv("SPONSURF_GDPR_FACE_BLUR", "true")

    brand = status_engine.create_brand(
        name="NIBIRU",
        tier="headline",
        keywords=["nibiru"],
        obligations=[
            {"metric_kind": "logo_screentime", "label": "Main Stage Logo", "target_value": 120.0, "unit": "sec"},
            {"metric_kind": "stand_people", "label": "Stand Footfall", "target_value": 50.0, "unit": "people"},
        ],
        event_start_date="2026-07-08",
        event_end_date="2026-07-12",
    )
    bid = brand["id"]

    # Create two cameras: one live, one error, and link both to brand
    conn = database.get_connection()
    try:
        conn.execute(
            "INSERT INTO media_sources (id, name, source_type, url, state, role, last_checked_at) "
            "VALUES (?, ?, 'cctv', 'rtsp://cam1/stream', 'live', 'stage', ?)",
            ("cam_stage_1", "Main Stage Cam 1", "2026-07-09T14:00:00+00:00"),
        )
        conn.execute(
            "INSERT INTO media_sources (id, name, source_type, url, state, role, last_checked_at) "
            "VALUES (?, ?, 'cctv', 'rtsp://cam2/stream', 'error', 'stand', ?)",
            ("cam_stand_2", "Stand Entrance Cam 2", "2026-07-09T14:05:00+00:00"),
        )
        conn.execute("INSERT INTO brand_sources (brand_id, source_id) VALUES (?, ?)", (bid, "cam_stage_1"))
        conn.execute("INSERT INTO brand_sources (brand_id, source_id) VALUES (?, ?)", (bid, "cam_stand_2"))

        # Evidence image on disk
        snap1 = database.EVIDENCE_DIR / "proof_nibiru_1.jpg"
        _create_sample_jpeg(snap1)

        # Logo screentime detection with evidence
        conn.execute(
            "INSERT INTO detection_events (id, source_id, brand_id, kind, value, confidence, evidence_url, metadata_json, created_at) "
            "VALUES (?, ?, ?, 'logo_screentime', ?, ?, ?, '{}', ?)",
            ("det_logo_1", "cam_stage_1", bid, 45.0, 0.94, "/media/evidence/proof_nibiru_1.jpg", "2026-07-09T14:10:00+00:00"),
        )
        # Hourly stand_people detections across two hours
        conn.execute(
            "INSERT INTO detection_events (id, source_id, brand_id, kind, value, confidence, evidence_url, metadata_json, created_at) "
            "VALUES (?, ?, ?, 'stand_people', ?, ?, ?, ?, ?)",
            (
                "det_stand_h1",
                "cam_stand_2",
                bid,
                12.0,
                0.88,
                None,
                json.dumps({"avg_dwell_sec": 18.5, "uncounted_passersby": 7}),
                "2026-07-09T14:20:00+00:00",
            ),
        )
        conn.execute(
            "INSERT INTO detection_events (id, source_id, brand_id, kind, value, confidence, evidence_url, metadata_json, created_at) "
            "VALUES (?, ?, ?, 'stand_people', ?, ?, ?, ?, ?)",
            (
                "det_stand_h2",
                "cam_stand_2",
                bid,
                20.0,
                0.91,
                "/media/evidence/proof_nibiru_1.jpg",
                json.dumps({"avg_dwell_sec": 24.0, "uncounted_passersby": 10}),
                "2026-07-09T15:05:00+00:00",
            ),
        )
        conn.commit()
    finally:
        conn.close()

    client = _make_client()

    # 1. Verify CSV export
    csv_res = client.get(f"/api/status/brands/{bid}/report.csv")
    assert csv_res.status_code == 200
    assert "text/csv" in csv_res.headers["content-type"]
    rows = list(csv.reader(io.StringIO(csv_res.text)))
    flat = "\n".join(",".join(r) for r in rows)

    assert "NIBIRU Beverage Group" in flat
    assert "Beach, Please! 2026" in flat
    assert "[Camera Uptime %]" in flat
    assert "cam_stage_1,Main Stage Cam 1,stage,live,100.0" in flat
    assert "cam_stand_2,Stand Entrance Cam 2,stand,error,0.0" in flat
    assert "[Hourly Visitor & Dwell Summary]" in flat
    assert "2026-07-09 14:00,12,18.5,7,1" in flat
    assert "2026-07-09 15:00,20,24.0,10,1" in flat
    assert "[Top GDPR-Blurred Proof Snapshots]" in flat
    assert "/media/evidence/proof_nibiru_1.jpg" in flat

    # 2. Verify PDF export
    pdf_res = client.get(f"/api/status/brands/{bid}/report.pdf")
    assert pdf_res.status_code == 200
    assert pdf_res.headers["content-type"] == "application/pdf"
    assert pdf_res.content.startswith(b"%PDF-")
    assert len(pdf_res.content) > 5000

    # 3. Missing brand returns 404
    assert client.get("/api/status/brands/missing_brand/report.csv").status_code == 404
    assert client.get("/api/status/brands/missing_brand/report.pdf").status_code == 404


def test_webhook_triggers_on_camera_offline_and_critical_sla(monkeypatch):
    posted: list[dict[str, Any]] = []

    class FakeResp:
        status = 200

        def __enter__(self):
            return self

        def __exit__(self, exc_type, exc, tb):
            return False

    def fake_urlopen(req, timeout=4.0):
        posted.append(
            {
                "url": req.full_url,
                "body": json.loads(req.data.decode("utf-8")),
                "timeout": timeout,
            }
        )
        return FakeResp()

    monkeypatch.setattr(status_engine.urllib.request, "urlopen", fake_urlopen)

    # Unset URL -> no-op
    assert status_engine.notify_camera_offline("cam1", "Cam 1") is False
    assert posted == []

    # Set webhook URL + optional Telegram chat_id
    monkeypatch.setenv("SPONSURF_ALERT_WEBHOOK_URL", "https://hooks.slack.com/services/T00/B00/XXX")
    monkeypatch.setenv("SPONSURF_TELEGRAM_CHAT_ID", "123456789")

    # 1. Live camera -> error via API PATCH /api/cv/sources/{id}/state
    conn = database.get_connection()
    try:
        conn.execute(
            "INSERT INTO media_sources (id, name, source_type, url, state, role) "
            "VALUES ('cam_live_1', 'Gate 1 CCTV', 'cctv', 'rtsp://gate1/live', 'live', 'stand')"
        )
        conn.commit()
    finally:
        conn.close()

    client = _make_client()
    monkeypatch.setattr(stream_worker, "sync", lambda src: None)

    res = client.patch("/api/cv/sources/cam_live_1/state", json={"state": "error"})
    assert res.status_code == 200
    assert len(posted) == 1
    assert posted[0]["url"] == "https://hooks.slack.com/services/T00/B00/XXX"
    assert "Gate 1 CCTV" in posted[0]["body"]["text"]
    assert posted[0]["body"]["event_type"] == "camera_offline"
    assert posted[0]["body"]["chat_id"] == "123456789"

    # 2. Critical SLA alert triggers webhook; warning/info do not
    posted.clear()
    brand = status_engine.create_brand(
        name="Ursus",
        tier="gold",
        keywords=["ursus"],
        obligations=[
            {"metric_kind": "logo_screentime", "label": "Stage Logo", "target_value": 100.0, "unit": "sec"},
        ],
    )
    # Backdate brand creation so expected_progress > CRITICAL_GAP (0.35)
    old_ts = (datetime.now(timezone.utc) - timedelta(hours=18)).isoformat()
    conn = database.get_connection()
    try:
        conn.execute("UPDATE brands SET created_at = ? WHERE id = ?", (old_ts, brand["id"]))
        conn.commit()
    finally:
        conn.close()

    created_alerts = status_engine.evaluate_brand_alerts(brand["id"])
    assert len(created_alerts) == 1
    assert created_alerts[0]["severity"] == "critical"
    assert len(posted) == 1
    assert posted[0]["body"]["event_type"] == "sla_critical"
    assert "Ursus" in posted[0]["body"]["text"]


def test_stream_worker_notifies_once_per_outage(monkeypatch):
    calls: list[tuple[str, str, str]] = []

    def fake_offline(source_id: str, source_name: str, **kwargs) -> bool:
        calls.append((source_id, source_name, kwargs.get("reason", "")))
        return True

    monkeypatch.setattr(stream_worker.status_engine, "notify_camera_offline", fake_offline)

    src = MediaSource(
        id="cam_drop_1",
        name="Beach Stage Cam",
        source_type="cctv",
        url="rtsp://example.com/live",
        state="live",
        role="stage",
    )
    worker = stream_worker.Worker(src)

    attempts = 0

    class BrokenCtx:
        def __enter__(self):
            nonlocal attempts
            attempts += 1
            if attempts >= 2:
                worker.stop.set()
            raise OSError("connection dropped")

        def __exit__(self, exc_type, exc, tb):
            return False

    monkeypatch.setattr(stream_worker, "_capture", lambda url, stop: BrokenCtx())
    monkeypatch.setattr(worker.stop, "wait", lambda timeout=None: worker.stop.is_set())

    worker._read()
    # Fired once for the outage despite multiple retry attempts
    assert len(calls) == 1
    assert calls[0][0] == "cam_drop_1"
    assert calls[0][1] == "Beach Stage Cam"
    assert calls[0][2] == "OSError"
