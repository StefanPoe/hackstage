# SPONSURF Pilot — Copy-Paste Kickoff Prompts

Use **one fresh chat per task**. Never reuse mega-threads.

---

## WAVE 1 (Run These 3 in Parallel Right Now)

### Task 1.1 — ChatGPT Plus (`GPT-6.3 Astra`, High) — Branch `backend/infra-stream-worker`
```text
Read AGENTS.md and PILOT_TASKS.md in StefanPoe/hackstage, then implement Task 1.1 on a new branch `backend/infra-stream-worker` off `main`.

Scope:
1. Database (`backend/database.py` & `backend/schemas.py`):
   - Support PostgreSQL via `DATABASE_URL` env var while keeping SQLite (`backend/data/hackstage.db`) as the automatic zero-config fallback so existing `pytest` tests run without Docker.
   - Add `role: Literal["stand", "stage"] = "stand"`, `webrtc_url: Optional[str] = None`, and `mjpeg_url: Optional[str] = None` to `MediaSource` / `MediaSourceCreate` / `MediaSourceUpdate`.
2. Local Stack (`docker-compose.yml` + `mediamtx.yml`):
   - Add `postgres:16-alpine` and `bluenviron/mediamtx:latest` (RTSP/HLS ingest -> WebRTC on port 8889 / HLS 8888) for local/prod dev.
3. 24/7 Headless Stream Worker (`backend/services/stream_worker.py`):
   - Pull live `rtsp://`, `.m3u8` (HLS), and YouTube Live URLs (via OpenCV/FFmpeg + `yt-dlp` if available) for active (`state == "live"`) remote sources with exponential reconnect backoff.
   - Respect `role`: `stand` runs 5-10 FPS person/dwell tracking; `stage` runs 1-2 FPS logo/OCR only (no wasted person tracking).
   - Store the latest annotated JPEG frame in memory per source and stop cleanly when toggled off or deleted.
4. Endpoints (`backend/routers/cv.py`):
   - `POST /api/cv/sources/test-stream` (`{ url }`) -> `{ ok, width, height, fps, preview_jpeg_b64, error }` (3s timeout).
   - `GET /api/cv/sources/{source_id}/stream` -> MJPEG (`multipart/x-mixed-replace; boundary=frame`) annotated live stream.
   - Auto-start/stop the worker on `PATCH /api/cv/sources/{source_id}/state` and `DELETE /api/cv/sources/{source_id}`.
5. Verify `backend/.venv/bin/pytest backend/tests -q` passes, add unit tests for `role`, `test-stream`, and worker lifecycle, commit, and open a PR.
```

### Task 1.2 — Antigravity #1 (`SPONSURF Pilot — Day 1`) — Branch `frontend/live-stream-ui`
```text
Read AGENTS.md and PILOT_TASKS.md in /Users/stefanpoe/.gemini/antigravity/scratch/hackstage, then implement Task 1.2 on a new branch `frontend/live-stream-ui` off `main`.

Scope (strictly follow AGENTS.md UI rules: Fira Sans only, #F2F0EF/#303033/#3D3D41/#F5A000 palette, 8px spacing, preserve layouts):
1. In `frontend/src/types/contracts.ts`, add `role?: "stand" | "stage"`, `webrtc_url?: string | null`, `mjpeg_url?: string | null` to `MediaSource`, and add `TestStreamResponse` (`{ ok, width, height, fps, preview_jpeg_b64, error }`).
2. In `frontend/src/pages/ComputerVisionPage.tsx`:
   - In `+ Add New Camera` modal and inline camera edit form, add a `Camera Role` selector (`Stand — People + Dwell` vs `Stage — Logos Only`) and a `Test Connection` button calling `POST /api/cv/sources/test-stream` that displays resolution/FPS + live JPEG preview (or error).
   - In Active Sources camera cards, for remote live stream URLs (`rtsp://`, `http://`, `https://` that are not local `.mp4` files), render the live stream preview (WebRTC iframe/player if `webrtc_url` is set, otherwise `<img src="/api/cv/sources/${cam.id}/stream" />` with clean connecting/offline fallback).
3. In `frontend/src/components/BrandCctvMonitor.tsx`, render the same remote live stream preview when an assigned camera has a remote live stream URL.
4. Run `npm --prefix frontend run build` (`tsc -b && vite build`), verify zero errors, commit on `frontend/live-stream-ui`, and push.
```

### Task 2.1 — Antigravity #2 (`SPONSURF Pilot — Lane 3 (CV & GDPR)`) — Branch `cv/rtdetr-botsort-siglip-gdpr`
```text
Read AGENTS.md and PILOT_TASKS.md in /Users/stefanpoe/.gemini/antigravity/scratch/hackstage, then implement Task 2.1 on a new branch `cv/rtdetr-botsort-siglip-gdpr` off `main`.

Scope (touch ONLY `backend/cv_engine/`, `backend/routers/cv.py`, `backend/requirements.txt`, and `backend/tests/`):
1. Production Detector (`backend/cv_engine/people.py`):
   - Add configurable `SPONSURF_DETECTOR_MODEL` (supporting `rtdetr-l.onnx` / `yolo11s.onnx` / `yolo11m.onnx` / default `yolo11n.onnx`) with clean auto-detection of RT-DETR vs YOLO ONNX output tensors and safe fallback to `yolo11n.onnx` if custom weights are absent.
2. BoT-SORT Re-ID (`backend/cv_engine/dwell_tracker.py`):
   - Upgrade track re-association with lightweight color/appearance histogram matching + IoU/Kalman gating so occluded festival attendees keep their track IDs and dwell timers across brief overlaps.
3. Stage-2 Verifier & Temporal Smoothing (`backend/cv_engine/detector.py`):
   - Add optional Stage-2 `SigLIP` / embedding crop verification for borderline logo hits (`0.35-0.75` conf, enabled when `open_clip` or `transformers` is installed, graceful no-op otherwise) + 2-hit temporal smoothing to eliminate strobe flicker.
   - Verify Linux `RapidOCR` fallback path works cleanly alongside macOS Apple Vision.
4. GDPR Face Blurring (`backend/routers/cv.py`):
   - When `SPONSURF_GDPR_FACE_BLUR` is enabled (default `true`), blur detected faces/upper-head regions on all saved evidence snapshots before writing to `backend/data/evidence/`.
5. Add unit tests covering swappable detector config, Re-ID across 2-frame occlusion, temporal smoothing, and face-blur output, run `backend/.venv/bin/pytest backend/tests -q`, commit, and push.
```

---

## WAVE 2 (Start After Merging Wave 1 into `main`)

### Task 3.1 — ChatGPT Plus (`GPT-6.3 Astra`, Medium) — Branch `backend/tenant-auth-cap`
```text
Read AGENTS.md and PILOT_TASKS.md in StefanPoe/hackstage, pull latest `main`, and implement Task 3.1 on branch `backend/tenant-auth-cap`.

Scope:
1. Add `tenants` (`id`, `name`, `max_cameras`, `created_at`) and `users` (`id`, `email`, `password_hash`, `role` ['organizer'|'sponsor'], `tenant_id`, `brand_id`) tables + seed default tenant (`SPONSURF_MAX_CAMERAS` env cap, `5` in pilot mode, `None` if unset) and optional default admin/sponsor credentials.
2. Add JWT auth (`POST /api/auth/login`, `GET /api/auth/me`) in `backend/routers/auth.py` and wire `SPONSURF_AUTH_ENABLED` (default `false` in local dev/pytest so existing tests pass untouched, `true` in pilot/prod).
3. Enforce `max_cameras` on `POST /api/cv/sources` and `PATCH /api/cv/sources/{id}/state` (return HTTP `403` with clear slot-limit message when full) + add `GET /api/cv/sources/quota` returning `{ used, max_cameras, can_add }`.
4. Restrict `sponsor`-role tokens to read-only endpoints for their own `brand_id`. Add pytest coverage, verify `pytest backend/tests -q`, commit, and open PR.
```

### Task 3.2 — Antigravity — Branch `frontend/pilot-auth-slots`
```text
Read AGENTS.md and PILOT_TASKS.md in /Users/stefanpoe/.gemini/antigravity/scratch/hackstage, pull latest `main`, and implement Task 3.2 on branch `frontend/pilot-auth-slots`.

Scope:
1. Add `QuotaStatus` and auth types to `frontend/src/types/contracts.ts`, plus an auth helper storing JWT in `localStorage` and attaching `Authorization: Bearer ...` to API calls when present.
2. Build a clean Login page/gate (following AGENTS.md #F2F0EF/#303033/#F5A000 palette) when `/api/auth/me` returns 401. If logged in as `sponsor`, route straight to `/brands/${user.brand_id}` and hide admin-only controls.
3. In `ComputerVisionPage.tsx`, fetch `GET /api/cv/sources/quota` and show a `X / 5 Pilot Camera Slots` badge in the Active Sources header; disable `+ Add New Camera` / activating extra cameras with a clear upgrade prompt when full.
4. Run `npm --prefix frontend run build`, test with browser verifier, commit, and push.
```

### Task 5.1 — Antigravity — Branch `backend/reports-alerts`
```text
Read AGENTS.md and PILOT_TASKS.md in /Users/stefanpoe/.gemini/antigravity/scratch/hackstage, pull latest `main`, and implement Task 5.1 on branch `backend/reports-alerts`.

Scope:
1. Upgrade `backend/services/status_engine.py` PDF/CSV exports (`/api/status/brands/{id}/report.pdf` and `.csv`) to include client/event header, per-camera uptime %, hourly visitor & dwell summary, and top GDPR-blurred proof snapshots.
2. Add optional `SPONSURF_ALERT_WEBHOOK_URL` (Slack/Telegram compatible HTTP POST) triggered when a live camera goes offline/errors or a critical SLA alert is raised.
3. Add pytest tests, run `backend/.venv/bin/pytest backend/tests -q`, commit, and push.
```

---

## WAVE 3 (Live Showcase, Rented EU GPU Deploy & Burn-In)

### Task 4.1 — Antigravity — Branch `demo/public-cameras`
```text
Read AGENTS.md and PILOT_TASKS.md in /Users/stefanpoe/.gemini/antigravity/scratch/hackstage, pull latest `main`, and implement Task 4.1 on branch `demo/public-cameras`.
Find/configure 5-10 reliable 24/7 public live cameras (busy squares, beaches, venues) via `SPONSURF_DEMO_STREAMS` seeding, set `Stand` vs `Stage` roles and perimeters, verify real crowd/dwell/OCR telemetry in the live browser, commit, and push.
```

### Task 6.1 — ChatGPT Plus (`GPT-6.3 Astra`, Medium/High) — Branch `infra/gpu-deploy`
```text
Read AGENTS.md and PILOT_TASKS.md in StefanPoe/hackstage, pull latest `main`, and implement Task 6.1 on branch `infra/gpu-deploy`.
Create `Dockerfile.backend` (CUDA + ONNX Runtime GPU + FFmpeg + RapidOCR), `Dockerfile.frontend`, `Caddyfile` (auto-SSL for `demo.sponsurf.ro` and `pilot.sponsurf.ro`), `docker-compose.prod.yml` (postgres + mediamtx + api + stream-worker + caddy), `.env.prod.example`, and step-by-step GPU VM deploy instructions in `DEPLOY.md`. Verify builds cleanly and open PR.
```

### Task 7.1 — Final QA & Burn-In (`GPT-6.3 Astra High` + Antigravity Browser)
```text
Run a 12-hour live burn-in on the deployed EU NVIDIA L4 GPU VM with 10+ live cameras, check memory/CPU/GPU usage and auto-reconnect logs, audit all auth/GDPR/concurrency paths, verify exported PDF reports, and merge final fixes to `main`.
```
