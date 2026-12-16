"""Defensive regressions for tenant-scoped state, media, exports and deployment."""
import asyncio
import sys
import time
from contextlib import closing
from pathlib import Path
from unittest.mock import AsyncMock, Mock

import cv2
import numpy as np
import pytest
from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import database
from cv_engine import channel_scraper, detector, learning, privacy
from routers import auth, channels, cv
from services import demo_streams, status_engine, tenancy
from ws_manager import EventBroadcaster


def test_tenant_scoped_transient_state_and_credentials(monkeypatch, tmp_path, caplog):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "test.db")
    monkeypatch.setenv("APIFY_API_TOKEN", "host-credential")
    monkeypatch.setenv("SPONSURF_APIFY_PROXY_URL", "https://example.invalid/proxy")
    monkeypatch.setenv("SPONSURF_ALERT_WEBHOOK_URL", "https://example.invalid/private")
    send = Mock(side_effect=OSError("private"))
    monkeypatch.setattr(status_engine.urllib.request, "urlopen", send)
    monkeypatch.setattr(cv, "_simulators", {})
    smoother = detector.TemporalDetectionSmoother()
    hits = {"brand": {"name": "same"}}
    cv._simulator().ticks = 8
    assert not smoother.filter_hits("gate", hits)[0]
    token = tenancy.tenant.set("other")
    try:
        assert cv._simulator().ticks == 0
        assert not smoother.filter_hits("gate", hits)[0]
        smoother.reset_source("gate")
        database.init_db()
        with closing(database.get_connection()) as conn:
            assert not channels._build_scraper_config(conn)["apify_configured"]
        assert channel_scraper._resolve_apify_config({}) == ("", "")
        assert channel_scraper._resolve_apify_config({"_apify_token": "own"}) == ("own", "")
        assert not status_engine.send_alert_webhook("test")
        send.assert_not_called()
    finally:
        tenancy.tenant.reset(token)
    assert smoother.filter_hits("gate", hits)[0] == hits
    for i in range(1100):
        smoother.filter_hits(str(i), hits)
    assert len(smoother._sources) <= 1024
    assert not status_engine.send_alert_webhook("test")
    send.assert_called_once()
    demo_streams.resolve_demo_streams("private")
    assert "private" not in caplog.text
    assert "private" not in cv._derive_source_name_from_url("rtsp://private/camera", "cctv")


def test_redaction_without_detections_and_failed_codecs(monkeypatch, tmp_path):
    monkeypatch.setattr(database, "EVIDENCE_DIR", tmp_path)
    monkeypatch.setenv("SPONSURF_GDPR_FACE_BLUR", "true")
    monkeypatch.setattr(privacy, "detect_face_regions", lambda _: [])
    frame = np.random.default_rng(42).integers(0, 256, (160, 240, 3), dtype=np.uint8)
    raw = cv2.imencode(".png", frame)[1].tobytes()
    crop = learning.save_detection_crop(frame, {"bbox": [0, 0, 1, 1]})
    assert cv2.imread(str(tmp_path / Path(crop).name)).std() < 15
    proof = channel_scraper.render_capture_screenshot("social", "post", "org", "caption", "brand",
                                                       source_image_bytes=raw)
    assert cv2.imread(str(tmp_path / Path(proof).name))[230:300, 360:440].std() < 15
    monkeypatch.setattr(privacy, "CV2_AVAILABLE", False)
    fallback = cv._save_frame_jpeg(raw, [], "test", "review", prune=False)
    assert cv2.imread(str(tmp_path / Path(fallback).name)).std() < 15
    legacy = tmp_path / "old.png"
    legacy.write_bytes(raw)
    assert np.asarray(status_engine._load_gdpr_blurred_snapshot(str(legacy), (240, 160))).std() < 15
    monkeypatch.setattr(privacy, "PIL_AVAILABLE", False)
    assert status_engine._load_gdpr_blurred_snapshot(str(legacy), (240, 160)) is None
    assert cv._save_frame_jpeg(raw, [], "test", "failed", prune=False) is None
    assert learning.save_detection_crop(frame, {"bbox": [0, 0, 1, 1]}) is None
    monkeypatch.setattr(detector, "_detect_people", lambda _: [dict(x=0, y=0, w=60, h=90, confidence=.9)])
    result = detector.analyze_frame(frame, [], "failed", run_ocr=False, save_evidence=True)
    assert result["evidence_url"] is None
    assert not list(tmp_path.glob("failed*"))


def test_report_rejects_symlink_and_external_paths(tmp_path, monkeypatch):
    monkeypatch.setattr(database, "EVIDENCE_DIR", tmp_path)
    Image.new("RGB", (10, 10)).save(tmp_path / "proof.jpg")
    (tmp_path / "link.jpg").symlink_to(tmp_path / "proof.jpg")
    assert status_engine._resolve_evidence_file("/media/evidence/link.jpg") is None
    assert status_engine._resolve_evidence_file("/media/uploads/proof.jpg") is None


def test_expired_mjpeg_releases_producer():
    async def run():
        stopped = asyncio.Event()
        send = AsyncMock()

        async def app(scope, receive, send):
            try:
                await send({"type": "http.response.start", "status": 200})
                await asyncio.Event().wait()
            finally:
                stopped.set()

        await auth.AccessControl(app)._serve_stream(
            {"type": "http"}, None, send, "invalid", {}, time.time()+0.05)
        assert stopped.is_set()
        assert send.await_args.args[0]["more_body"] is False
    asyncio.run(run())


def test_slow_websocket_does_not_block_other_clients():
    async def run():
        hub = EventBroadcaster()
        slow, fast = Mock(accept=AsyncMock()), Mock(accept=AsyncMock())
        slow.send_json, fast.send_json = AsyncMock(), AsyncMock()
        await hub.connect(slow)
        await hub.connect(fast)
        slow.send_json.side_effect = TimeoutError
        await hub.broadcast("heartbeat", {})
        assert hub.active_count == 1
        assert fast.send_json.await_args.args[0]["type"] == "heartbeat"
    asyncio.run(run())


def test_detector_reports_actual_fallback_per_frame(monkeypatch):
    frame = np.zeros((160, 240, 3), dtype=np.uint8)
    monkeypatch.setattr(detector, "HOG_AVAILABLE", True)
    monkeypatch.setattr(detector, "_get_hog", lambda: Mock(detectMultiScale=Mock(return_value=([], []))))
    monkeypatch.setattr(detector._people_mod, "detect_people", lambda frame: [])
    monkeypatch.setattr(detector._people_mod, "get_people_detector_name", lambda: "yolo11_onnx")
    for enabled, expected in ((True, "hog"), (False, "disabled")):
        result = detector.analyze_frame(frame, [], "camera", run_ocr=False, save_evidence=False,
                                        detect_people=enabled)
        assert result["engine_info"]["people_detector"] == expected


def test_production_public_ports_and_gpu_guard():
    root = Path(__file__).resolve().parents[2]
    compose = (root / "docker-compose.prod.yml").read_text()
    ports = [line.strip() for line in compose.splitlines() if "ports:" in line or line.strip().startswith('- "')]
    assert ports == ["ports:", '- "127.0.0.1:8554:8554"', '- "8189:8189/udp"',
                     'ports: ["80:80", "443:443", "443:443/udp"]']
    assert compose.count('SPONSURF_REQUIRE_CUDA: "true"') == compose.count("deploy: *gpu") == 2
    assert "flush_interval -1" not in (root / "Caddyfile").read_text()
    dockerfile = (root / "Dockerfile.backend").read_text()
    assert "onnxruntime-gpu==" in dockerfile and "CUDAExecutionProvider" in dockerfile
    assert "**/.env*" in (root / ".dockerignore").read_text()
