"""One capture and one rate-limited CV consumer per live remote source."""
import asyncio
import contextvars
import base64
import logging
import math
import shutil
import subprocess
import sys
import threading
import time
import weakref
from contextlib import contextmanager
from datetime import datetime, timezone
from importlib.util import find_spec
from urllib.parse import urlsplit

import cv2
from pydantic import BaseModel

from cv_engine import detector, dwell_tracker, people
from schemas import MediaSource
from services import status_engine, tenancy

log = logging.getLogger(__name__)
PROBE_TIMEOUT = 3.0
YOUTUBE_PROBE_TIMEOUT = 15.0
_probe_slots = threading.BoundedSemaphore(4)


class StreamProbe(BaseModel):
    ok: bool = False
    width: int = 0
    height: int = 0
    fps: float = 0
    preview_jpeg_b64: str | None = None
    error: str | None = None


def stream_kind(url: str) -> str | None:
    try:
        parts = urlsplit(url)
        host = parts.hostname
        if not host or any(c.isspace() for c in url):
            return None
        if parts.scheme == "rtsp":
            return "rtsp"
        if parts.scheme in ("http", "https"):
            if host in ("youtube.com", "youtu.be") or host.endswith(".youtube.com"):
                return "youtube"
            if parts.path.lower().endswith(".m3u8"):
                return "hls"
    except ValueError:
        pass
    return None


def _resolve_youtube(url, stop, timeout):
    if find_spec("yt_dlp"):
        cmd = [sys.executable, "-m", "yt_dlp"]
    elif binary := shutil.which("yt-dlp"):
        cmd = [binary]
    else:
        raise ValueError("YouTube Live requires yt-dlp")
    cmd += ["--ignore-config", "--no-playlist", "-g", "-f",
            "best[protocol^=m3u8]/bestvideo[protocol^=m3u8]/best", "--", url]
    deadline = time.monotonic() + timeout
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, text=True) as proc:
        try:
            while not stop.is_set() and time.monotonic() < deadline:
                try:
                    output, _ = proc.communicate(timeout=0.1)
                except subprocess.TimeoutExpired:
                    continue
                if proc.returncode or not output.startswith(("https://", "http://")):
                    raise ValueError("Unable to resolve YouTube Live")
                return output.splitlines()[0]
            raise TimeoutError
        finally:
            if proc.poll() is None:
                proc.kill()


@contextmanager
def _capture(url, stop, probing=False):
    kind = stream_kind(url)
    if not kind:
        raise ValueError("Expected RTSP, HLS (.m3u8) or YouTube Live URL")
    if kind == "youtube":
        url = _resolve_youtube(url, stop, YOUTUBE_PROBE_TIMEOUT if probing else 20)
    if stop.is_set():
        raise TimeoutError
    timeout = int((8.0 if kind == "youtube" else PROBE_TIMEOUT) * 1000) if probing else 5000
    cap = cv2.VideoCapture(url, cv2.CAP_FFMPEG, [
        cv2.CAP_PROP_OPEN_TIMEOUT_MSEC, timeout, cv2.CAP_PROP_READ_TIMEOUT_MSEC, timeout,
    ])
    try:
        if not cap.isOpened():
            raise OSError
        yield cap
    finally:
        cap.release()


def _preview_frame(frame, max_width: int = 800):
    h, w = frame.shape[:2]
    if w > max_width:
        new_h = max(1, int(round(h * (max_width / w))))
        return cv2.resize(frame, (max_width, new_h), interpolation=cv2.INTER_AREA)
    return frame


def _jpeg(frame):
    ok, encoded = cv2.imencode(".jpg", frame, [cv2.IMWRITE_JPEG_QUALITY, 62])
    if not ok:
        raise OSError
    return encoded.tobytes()


def _render_preview(frame, boxes, source: MediaSource) -> bytes:
    annotated = detector._annotate(frame, boxes, f"{source.name} | {source.role}")
    return _jpeg(_preview_frame(annotated))


def _probe(url, stop):
    if not _probe_slots.acquire(blocking=False):
        return StreamProbe(error="Too many concurrent probes")
    try:
        with _capture(url, stop, probing=True) as cap:
            if stop.is_set():
                raise TimeoutError
            ok, frame = cap.read()
            if not ok:
                raise OSError
            fps = cap.get(cv2.CAP_PROP_FPS)
            return StreamProbe(
                ok=True, width=frame.shape[1], height=frame.shape[0],
                fps=fps if math.isfinite(fps) and fps > 0 else 0,
                preview_jpeg_b64=base64.b64encode(_jpeg(frame)).decode("ascii"),
            )
    except ValueError as exc:
        return StreamProbe(error=str(exc))
    except TimeoutError:
        return StreamProbe(error="Stream timed out")
    except Exception:
        return StreamProbe(error="Unable to open stream or read a frame")
    finally:
        _probe_slots.release()


async def probe(url: str) -> StreamProbe:
    stop = threading.Event()
    cleaned = url.strip()
    probe_timeout = YOUTUBE_PROBE_TIMEOUT if stream_kind(cleaned) == "youtube" else PROBE_TIMEOUT
    try:
        return await asyncio.wait_for(asyncio.to_thread(_probe, cleaned, stop), probe_timeout)
    except TimeoutError:
        return StreamProbe(error="Stream timed out")
    finally:
        stop.set()


class Worker:
    def __init__(self, source: MediaSource):
        self.source = source
        self.interval = 1 / (8 if source.role == "stand" else 2)
        self.stop = threading.Event()
        self.latest: bytes | None = None
        self._frame = None
        self._generation = 0
        self._ready = threading.Event()
        self._tracking = threading.Lock()
        self._offline_notified = False
        self._latest_boxes: list[dict] = []
        self._last_preview_at: float = 0.0
        self.telemetry: dict = {
            "source_id": source.id,
            "role": source.role,
            "connected": False,
            "frames_analyzed": 0,
            "last_frame_at": None,
            "people_count": 0,
            "inside_perimeter": 0,
            "counted_visitors": 0,
            "avg_dwell_sec": 0.0,
            "ocr_texts": [],
            "detections_count": 0,
            "recent_brands": [],
        }
        self.reader = threading.Thread(target=contextvars.copy_context().run, args=(self._read,), daemon=True, name=f"read-{source.id}")
        self.consumer = threading.Thread(target=contextvars.copy_context().run, args=(self._run,), daemon=True, name=f"cv-{source.id}")

    def _disconnect(self):
        with self._tracking:
            self._generation += 1
            self.telemetry["connected"] = False
            self.latest = self._frame = None
            self._latest_boxes = []

    def cancel(self):
        self.stop.set()
        self._disconnect()
        self._ready.set()
        dwell_tracker.tracker.reset_source(self.source.id)
        detector.reset_temporal_smoother(self.source.id)

    def _read(self):
        # Drain the decoder independently so expensive OCR never builds a video backlog.
        delay = 1
        while not self.stop.is_set():
            try:
                with _capture(self.source.url, self.stop) as cap:
                    started = time.monotonic()
                    while not self.stop.is_set():
                        ok, frame = cap.read()
                        if not ok:
                            raise OSError
                        with self._tracking:
                            if self.stop.is_set():
                                break
                            self._frame = frame
                            self._ready.set()
                            self._offline_notified = False
                            self.telemetry["connected"] = True
                        now = time.monotonic()
                        if now - self._last_preview_at >= 1 / 25:
                            self._last_preview_at = now
                            try:
                                jpeg = _render_preview(frame, list(self._latest_boxes), self.source)
                                with self._tracking:
                                    if not self.stop.is_set():
                                        self.latest = jpeg
                            except Exception:
                                pass
                        if now - started > 10:
                            delay = 1
            except Exception as exc:
                self._disconnect()
                if not self.stop.is_set():
                    log.warning("Stream %s disconnected (%s), retry in %ds",
                                self.source.id, type(exc).__name__, delay)
                    if not self._offline_notified:
                        self._offline_notified = True
                        try:
                            status_engine.notify_camera_offline(
                                self.source.id,
                                self.source.name,
                                reason=type(exc).__name__,
                                state="error",
                                brand_id=self.source.brand_id,
                            )
                        except Exception as error:
                            log.warning("Offline notification failed (%s)", type(error).__name__)
            self.stop.wait(delay)
            delay = min(delay * 2, 60)

    def _run(self):
        previous = None
        while not self.stop.is_set():
            self._ready.wait()
            with self._tracking:
                self._ready.clear()
                if self.stop.is_set():
                    break
                frame, self._frame = self._frame, None
                generation = self._generation
            if frame is None:
                continue
            started = time.monotonic()
            dt = min(started - previous, 2 * self.interval) if previous else self.interval
            previous = started
            try:
                self._analyze(frame, dt, generation)
            except Exception:
                log.exception("Frame analysis failed for %s", self.source.id)
            self.stop.wait(max(0, self.interval - (time.monotonic() - started)))

    def _analyze(self, frame, dt, generation=0):
        src = self.source
        events = []
        if src.role == "stage":
            result = detector.analyze_frame(
                frame, detector.load_brands_from_db(), src.id, save_evidence=False,
                detect_people=False, run_logos=True, run_ocr=True, frame_duration_sec=dt,
            )
            boxes = result["boxes"]
            events = result["detections"]
            engine_info = result.get("engine_info") or {}
            raw_ocr = engine_info.get("ocr_texts") or []
            ocr_texts = [
                (item.get("text") if isinstance(item, dict) else str(item)).strip()
                for item in raw_ocr
            ]
            ocr_texts = [t for t in ocr_texts if t][:10]
            matched_brands = list(dict.fromkeys(
                str(e.get("brand_name") or e.get("brand_id") or "")
                for e in events
                if e.get("brand_name") or e.get("brand_id")
            ))[:6]
            metrics = dict(
                role="stage",
                frames_analyzed=self.telemetry["frames_analyzed"] + 1,
                last_frame_at=datetime.now(timezone.utc).isoformat(),
                ocr_texts=ocr_texts if ocr_texts else self.telemetry["ocr_texts"],
                detections_count=self.telemetry["detections_count"] + len(events),
                recent_brands=matched_brands if matched_brands else self.telemetry["recent_brands"],
            )
        else:
            h, w = frame.shape[:2]
            boxes = people.detect_people(frame)
            normalized = [
                dict(p, bbox=[p["x"] / w, p["y"] / h, p["w"] / w, p["h"] / h])
                for p in boxes
            ]
            with self._tracking:
                if self.stop.is_set() or generation != self._generation:
                    return
                stats = dwell_tracker.tracker.update(
                    source_id=src.id, person_boxes=normalized, perimeter=src.perimeter,
                    min_dwell_sec=src.min_dwell_sec, dt_sec=dt, perimeter_enabled=True,
                )
            tracked = stats.get("tracked_people") or []
            render_boxes = []
            for track in tracked:
                tb = track.get("bbox")
                if not tb or len(tb) != 4:
                    continue
                tx, ty, tw, th = tb
                dwell_s = float(track.get("dwell_sec", 0.0))
                tag = f"#{track['track_id']} {dwell_s:.1f}s"
                if track.get("counted"):
                    tag += " ✓"
                render_boxes.append({
                    "x": int(round(tx * w)),
                    "y": int(round(ty * h)),
                    "w": int(round(tw * w)),
                    "h": int(round(th * h)),
                    "kind": "person",
                    "label": tag,
                    "confidence": float(track.get("confidence", 0.9)),
                })
            boxes = render_boxes
            inside_cnt = int(
                stats.get(
                    "in_perimeter_count",
                    stats.get(
                        "currently_inside",
                        sum(1 for t in tracked if t.get("in_perimeter") or t.get("inside_perimeter")),
                    ),
                )
            )
            counted_total = int(
                stats.get(
                    "counted_attendees_total",
                    stats.get("counted_total", stats.get("newly_counted", 0)),
                )
            )
            avg_dwell = float(
                stats.get(
                    "avg_dwell_sec",
                    (sum(float(t.get("dwell_sec", 0.0)) for t in tracked) / len(tracked)) if tracked else 0.0,
                )
            )
            metrics = dict(
                role="stand",
                frames_analyzed=self.telemetry["frames_analyzed"] + 1,
                last_frame_at=datetime.now(timezone.utc).isoformat(),
                people_count=len(tracked),
                inside_perimeter=inside_cnt,
                counted_visitors=counted_total,
                avg_dwell_sec=round(avg_dwell, 1),
            )
            if src.brand_id and stats["newly_counted"]:
                events.append(dict(brand_id=src.brand_id, kind="stand_people",
                                   value=stats["newly_counted"], confidence=0.9))
        # Publish a first frame if necessary, without rewinding a newer decoder preview.
        preview = _render_preview(frame, boxes, src) if self.latest is None else None
        with self._tracking:
            if self.stop.is_set() or generation != self._generation:
                return
            self.telemetry.update(connected=True, **metrics)
            self._latest_boxes = list(boxes)
            if self.latest is None:
                self.latest = preview
        for event in events:
            if self.stop.is_set():
                return
            status_engine.record_detection_event(
                src.id, event["brand_id"], event["kind"], event["value"], event["confidence"],
                metadata=event.get("metadata"), require_live_source=True,
            )

    async def multipart(self):
        sent = None
        while not self.stop.is_set():
            jpeg = self.latest
            if jpeg is not None and jpeg is not sent:
                sent = jpeg
                yield b"--frame\r\nContent-Type: image/jpeg\r\n\r\n" + jpeg + b"\r\n"
            await asyncio.sleep(1 / 50)


# Registry operations run on the FastAPI event loop. Each client shares the same JPEG.
workers: dict[str | tuple[str, str], Worker] = {}
# Include readers still unwinding a timed-out native read after a pause/delete.
_threads: weakref.WeakSet[threading.Thread] = weakref.WeakSet()


def _key(source_id):
    tenant = tenancy.tenant.get()
    return source_id if tenant == "default" else (tenant, source_id)


def get_worker(source_id):
    return workers.get(_key(source_id))


def live_snapshot():
    """Called on the registry event loop, scoped to the subscriber's tenant."""
    return [
        {**worker.telemetry, "active": True, "brand_id": worker.source.brand_id,
         "source_name": worker.source.name}
        for key, worker in workers.items() if key == _key(worker.source.id)
    ]


def get_telemetry(source_id: str) -> dict | None:
    worker = get_worker(source_id)
    if worker is None:
        return None
    return dict(worker.telemetry)


# Coalesce quick reconfigurations while a previous native read is unwinding.
_retiring: dict[str | tuple[str, str], asyncio.Task] = {}


def _start(worker):
    _threads.update((worker.reader, worker.consumer))
    worker.reader.start()
    worker.consumer.start()


async def _retire(key, old):
    try:
        while old.reader.is_alive() or old.consumer.is_alive():
            await asyncio.sleep(0.025)
        detector.reset_temporal_smoother(old.source.id)
        if replacement := workers.get(key):
            _start(replacement)
    finally:
        _retiring.pop(key, None)


def stop(source_id: str):
    key = _key(source_id)
    worker = workers.pop(key, None)
    if not worker:
        dwell_tracker.tracker.reset_source(source_id)
        detector.reset_temporal_smoother(source_id)
    else:
        worker.cancel()
        if key not in _retiring and (worker.reader.is_alive() or worker.consumer.is_alive()):
            _retiring[key] = asyncio.create_task(_retire(key, worker))


def sync(source: MediaSource):
    current = get_worker(source.id)
    if (source.state != "live" or source.source_type not in ("cctv", "youtube_live")
            or source.id.startswith("sim_") or not stream_kind(source.url or "")):
        if current or source.state != "live":
            stop(source.id)
        return
    if current and current.source.url == source.url and current.source.role == source.role:
        # Metadata and perimeter edits do not interrupt connected MJPEG clients.
        current.source = source
        return
    stop(source.id)
    key = _key(source.id)
    worker = workers[key] = Worker(source)
    if key not in _retiring:
        _start(worker)


async def shutdown():
    for key in list(workers):
        token = tenancy.tenant.set(key[0] if isinstance(key, tuple) else "default")
        try:
            workers.pop(key).cancel()
        finally:
            tenancy.tenant.reset(token)
    retiring = list(_retiring.values())
    for task in retiring:
        task.cancel()
    await asyncio.gather(*retiring, return_exceptions=True)
    _retiring.clear()
    await asyncio.gather(*(asyncio.to_thread(t.join, 6) for t in list(_threads)))
