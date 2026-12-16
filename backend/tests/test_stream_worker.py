import asyncio
import base64
import sys
import threading
import time
from pathlib import Path
from unittest.mock import Mock

import cv2
import numpy as np
import pytest
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import database
from main import app
from routers.cv import stream_source
from schemas import MediaSource
from services import stream_worker as sw

SOURCES = "/api/cv/sources"
CAMERA = {"name": "Gate", "source_type": "cctv", "url": "rtsp://camera/live"}
FRAME = np.zeros((90, 160, 3), dtype=np.uint8)


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "test.db")
    with TestClient(app) as client:
        yield client
    assert not sw.workers


class Capture:
    def __init__(self):
        self.released = threading.Event()

    def isOpened(self):
        return True

    def get(self, prop):
        return 30.0

    def read(self):
        time.sleep(0.01)
        return True, FRAME.copy()

    def release(self):
        self.released.set()


def test_source_fields_and_partial_updates(client):
    source = client.post(SOURCES, json=CAMERA).json()
    assert source["role"] == "stand"
    assert source["webrtc_url"] is source["mjpeg_url"] is None
    endpoint = f"{SOURCES}/{source['id']}"
    settings = dict(role="stage", webrtc_url="http://localhost:8889/stage", mjpeg_url=endpoint+"/stream")
    assert client.patch(endpoint, json=settings).status_code == 200
    updated = client.patch(endpoint, json={"name": "Main"}).json()
    assert settings.items() <= updated.items()
    assert client.patch(endpoint, json={"webrtc_url": None}).json()["webrtc_url"] is None
    assert client.patch(endpoint, json={"role": "other"}).status_code == 422
    assert client.post(SOURCES, json=dict(CAMERA, role="other")).status_code == 422
    assert client.get(endpoint+"/stream").status_code == 409
    assert client.get(SOURCES+"/unknown/stream").status_code == 404


@pytest.mark.parametrize("url", ["rtsp://camera/live", "https://example.org/a.m3u8?key=1",
                                 "https://youtu.be/example"])
def test_probe_frame(client, monkeypatch, url):
    cap = Capture()
    resolver = Mock(return_value="https://example.org/yt.m3u8")
    monkeypatch.setattr(sw, "_resolve_youtube", resolver)
    capture = Mock(return_value=cap)
    monkeypatch.setattr(cv2, "VideoCapture", capture)
    data = client.post(SOURCES+"/test-stream", json={"url": url}).json()
    jpeg = base64.b64decode(data.pop("preview_jpeg_b64"))
    assert cv2.imdecode(np.frombuffer(jpeg, np.uint8), cv2.IMREAD_COLOR).shape == FRAME.shape
    assert data == dict(ok=True, width=160, height=90, fps=30.0, error=None)
    assert capture.call_args.args[0] == (resolver.return_value if "youtu.be" in url else url)
    assert cap.released.is_set()
    assert not sw.workers


def test_probe_invalid_and_timeout(client, monkeypatch):
    invalid = client.post(SOURCES+"/test-stream", json={"url": "file:///tmp/x.m3u8"}).json()
    assert not invalid["ok"] and invalid["error"] and invalid["preview_jpeg_b64"] is None
    cap = Capture()
    unblock = threading.Event()
    monkeypatch.setattr(cv2, "VideoCapture", lambda *args: cap)
    monkeypatch.setattr(cap, "read", lambda: (unblock.wait(1), FRAME))
    assert sw.PROBE_TIMEOUT == 3
    monkeypatch.setattr(sw, "PROBE_TIMEOUT", 0.05)
    try:
        data = client.post(SOURCES+"/test-stream", json={"url": CAMERA["url"]}).json()
        assert not data["ok"] and "timed out" in data["error"]
    finally:
        unblock.set()
    assert cap.released.wait(1)


def test_lifecycle_and_mjpeg(client, monkeypatch):
    caps = [Capture(), Capture()]
    monkeypatch.setattr(cv2, "VideoCapture", Mock(side_effect=caps))
    monkeypatch.setattr(sw.people, "detect_people", lambda frame: [])
    sid = client.post(SOURCES, json=CAMERA).json()["id"]
    endpoint = f"{SOURCES}/{sid}"
    assert sid not in sw.workers
    for cap, action in zip(caps, ("pause", "delete")):
        assert client.patch(endpoint+"/state", json={"state": "live"}).status_code == 200
        worker = sw.workers[sid]
        client.patch(endpoint+"/state", json={"state": "live"})
        assert sw.workers[sid] is worker

        async def first_frame():
            response = await stream_source(sid)
            assert response.media_type == "multipart/x-mixed-replace; boundary=frame"
            part = await asyncio.wait_for(anext(response.body_iterator), 2)
            assert part.startswith(b"--frame\r\nContent-Type: image/jpeg\r\n\r\n\xff\xd8")
            assert part.endswith(b"\xff\xd9\r\n")

        asyncio.run(first_frame())
        if action == "pause":
            client.patch(endpoint+"/state", json={"state": "paused"})
        else:
            assert client.delete(endpoint).status_code == 200
        assert sid not in sw.workers
        assert cap.released.wait(1)
        for thread in (worker.reader, worker.consumer):
            thread.join(1)
            assert not thread.is_alive()


def test_stage_only_runs_logo_and_ocr(monkeypatch):
    worker = sw.Worker(MediaSource(id="stage", role="stage", **CAMERA))
    assert 1 <= 1 / worker.interval <= 2
    analyze = Mock(return_value={"boxes": [], "detections": []})
    monkeypatch.setattr(sw.detector, "analyze_frame", analyze)
    monkeypatch.setattr(sw.detector, "load_brands_from_db", lambda: [])
    monkeypatch.setattr(sw.dwell_tracker.tracker, "update", lambda **kw: pytest.fail("dwell"))
    worker._analyze(FRAME, worker.interval)
    options = analyze.call_args.kwargs
    assert options["run_logos"] and options["run_ocr"]
    assert not options["detect_people"] and not options["save_evidence"]


def test_stand_counts_new_visitors_only(monkeypatch):
    worker = sw.Worker(MediaSource(id="stand", brand_id="brand", **CAMERA))
    assert 5 <= 1 / worker.interval <= 10
    monkeypatch.setattr(sw.people, "detect_people", lambda f: [dict(x=40, y=9, w=80, h=45)])
    track = Mock(side_effect=[dict(tracked_people=[], newly_counted=n) for n in (1, 0)])
    monkeypatch.setattr(sw.dwell_tracker.tracker, "update", track)
    record = Mock()
    monkeypatch.setattr(sw.status_engine, "record_detection_event", record)
    for _ in range(2):
        worker._analyze(FRAME, worker.interval)
    assert track.call_args.kwargs["person_boxes"][0]["bbox"] == [0.25, 0.1, 0.5, 0.5]
    record.assert_called_once()
    assert record.call_args.args[:4] == ("stand", "brand", "stand_people", 1)


def test_failed_capture_backs_off_and_stops(monkeypatch):
    worker = sw.Worker(MediaSource(id="unreachable", **CAMERA))
    monkeypatch.setattr(sw, "_capture", Mock(side_effect=OSError))
    delays = []

    def wait(delay):
        delays.append(delay)
        if len(delays) == 8:
            worker.stop.set()

    monkeypatch.setattr(worker.stop, "wait", wait)
    worker._read()
    assert delays == [1, 2, 4, 8, 16, 32, 60, 60]


def test_restart_only_restores_remote_live_sources(client, monkeypatch):
    cap = Capture()
    monkeypatch.setattr(cv2, "VideoCapture", Mock(return_value=cap))
    monkeypatch.setattr(sw.people, "detect_people", lambda frame: [])
    sid = client.post(SOURCES, json=dict(CAMERA, state="live")).json()["id"]
    client.post(SOURCES, json=dict(CAMERA, state="live", url="/media/demo_cctv/local.mp4"))
    asyncio.run(sw.shutdown())
    assert not sw.workers
    with TestClient(app):
        assert list(sw.workers) == [sid]
    assert not sw.workers


def test_live_edits_keep_or_replace_worker(client, monkeypatch):
    monkeypatch.setattr(cv2, "VideoCapture", lambda *args: Capture())
    monkeypatch.setattr(sw.people, "detect_people", lambda frame: [])
    monkeypatch.setattr(sw.detector, "load_brands_from_db", lambda: [])
    monkeypatch.setattr(sw.detector, "analyze_frame", Mock(return_value={"boxes": [], "detections": []}))
    sid = client.post(SOURCES, json=dict(CAMERA, state="live")).json()["id"]
    endpoint = f"{SOURCES}/{sid}"
    stand = sw.workers[sid]
    client.patch(endpoint, json={"name": "Gate B"})
    assert sw.workers[sid] is stand and stand.source.name == "Gate B"
    client.patch(endpoint, json={"role": "stage"})
    stage = sw.workers[sid]
    assert stand.stop.is_set() and stage.source.role == "stage"
    client.patch(endpoint, json={"url": None})
    assert stage.stop.is_set() and sid not in sw.workers


def test_sqlite_upgrades_existing_sources(tmp_path, monkeypatch):
    monkeypatch.delenv("DATABASE_URL", raising=False)
    monkeypatch.setattr(database, "DB_PATH", tmp_path / "old.db")
    conn = database.get_connection()
    try:
        conn.execute("""CREATE TABLE media_sources (
            id TEXT PRIMARY KEY, name TEXT, source_type TEXT, url TEXT, state TEXT,
            fps REAL, last_checked_at TEXT)""")
        conn.execute("INSERT INTO media_sources (id, name) VALUES ('old', 'Existing')")
        conn.commit()
        database.init_db()
        database.init_db()
        row = conn.execute("SELECT * FROM media_sources WHERE id = 'old'").fetchone()
        assert row["name"] == "Existing" and row["role"] == "stand"
        assert row["webrtc_url"] is row["mjpeg_url"] is None
    finally:
        conn.close()


def test_repeated_restarts_wait_for_inflight_read(client, monkeypatch):
    first, last = Capture(), Capture()
    blocked, resume = threading.Event(), threading.Event()

    def read():
        blocked.set()
        resume.wait(5)
        return True, FRAME

    first.read = read
    captures = Mock(side_effect=[first, last])
    monkeypatch.setattr(cv2, "VideoCapture", captures)
    monkeypatch.setattr(sw.people, "detect_people", lambda frame: [])
    sid = client.post(SOURCES, json=dict(CAMERA, state="live")).json()["id"]
    original = sw.workers[sid]
    try:
        assert blocked.wait(1)
        for i in range(10):
            assert client.patch(f"{SOURCES}/{sid}", json={"url": f"rtsp://camera/{i}"}).status_code == 200
        assert captures.call_count == 1
        assert len(sw._retiring) == 1
    finally:
        resume.set()
    assert first.released.wait(1)
    deadline = time.monotonic() + 2
    while sw.workers[sid].latest is None and time.monotonic() < deadline:
        time.sleep(0.01)
    assert sw.workers[sid].latest and captures.call_count == 2
    assert captures.call_args.args[0] == "rtsp://camera/9"
    assert original.latest is original._frame is None
    assert not original.reader.is_alive() and not original.consumer.is_alive()


def test_offline_notification_failure_does_not_stop_reconnect(monkeypatch):
    worker = sw.Worker(MediaSource(id="camera", **CAMERA))
    worker._frame, worker.latest = FRAME, b"stale"
    worker.telemetry["connected"] = True
    monkeypatch.setattr(sw, "_capture", Mock(side_effect=OSError))
    monkeypatch.setattr(sw.status_engine, "notify_camera_offline", Mock(side_effect=RuntimeError))
    delays = []

    def wait(delay):
        delays.append(delay)
        if len(delays) == 2:
            worker.stop.set()

    monkeypatch.setattr(worker.stop, "wait", wait)
    worker._read()
    assert delays == [1, 2]
    assert worker.latest is worker._frame is None
    assert not worker.telemetry["connected"]


def test_youtube_timeout_kills_and_reaps(monkeypatch):
    from unittest.mock import MagicMock

    process = MagicMock()
    process.__enter__.return_value = process
    process.poll.return_value = None
    monkeypatch.setattr(sw, "find_spec", lambda _: True)
    monkeypatch.setattr(sw.subprocess, "Popen", Mock(return_value=process))
    with pytest.raises(TimeoutError):
        sw._resolve_youtube("https://youtu.be/example", threading.Event(), 0)
    process.kill.assert_called_once()
    process.__exit__.assert_called_once()


def test_failed_local_opens_release_handles(tmp_path, monkeypatch):
    from routers import channels

    video = tmp_path / "demo.mp4"
    video.touch()
    monkeypatch.setattr(database, "DEMO_CCTV_DIR", tmp_path)
    cap = Mock()
    cap.isOpened.return_value = False
    monkeypatch.setattr(cv2, "VideoCapture", Mock(return_value=cap))
    sw.detector.analyze_video_file(video, [], "camera")
    channels._scan_local_demo_livestream({"identifier": video.name}, [])
    assert cap.release.call_count == 2


def test_onnx_recovers_after_transient_inference_error(monkeypatch):
    monkeypatch.setattr(sw.people, "ONNX_AVAILABLE", True)
    monkeypatch.setattr(sw.people, "_ONNX_FAILED", False)
    detector = sw.people.OnnxYoloPersonDetector()
    detector._session = Mock()
    detector._session.run.side_effect = [RuntimeError(), []]
    monkeypatch.setattr(sw.people, "decode_onnx_person_outputs", lambda *a, **k: ([], "yolo"))
    for _ in range(2):
        assert detector.detect(FRAME) == []
    assert detector._session.run.call_count == 2


def test_twelve_hours_of_track_turnover_has_constant_history():
    tracker = sw.dwell_tracker.DwellTracker(max_lost_sec=2)
    box = {"bbox": [0.4, 0.4, 0.2, 0.3], "confidence": 0.95}
    # Virtual clock with an entirely new visitor every ten seconds per stand.
    for camera in range(5):
        sid = str(camera)
        for t in range(0, 12 * 3600 + 1, 10):
            tracker.update(sid, [box], None, min_dwell_sec=1, dt_sec=1, now_ts=t)
        stats = tracker.get_source_stats(sid)
        assert stats["total_entered"] == stats["counted_visitors"] == 4321
        assert stats["avg_dwell_sec"] == 1
        state = tracker._sources[("default", sid)]
        assert len(state["tracks"]) == 1
        assert all(isinstance(value, (int, float)) for key, value in state.items() if key != "tracks")
        tracker.reset_source(sid)
    assert not tracker._sources
