# SPONSURF — 7-Day Pilot Sprint Roadmap

**Goal:** Ship two deployable modes from one codebase on a rented EU GPU VM:
1. **Live Showcase (`demo.sponsurf.ro`):** 5–10 public live cameras running 24/7.
2. **Client Trial (`pilot.sponsurf.ro`):** Password-protected sandbox capped at **5 camera slots** (`SPONSURF_MAX_CAMERAS=5`) for Beach, Please! / NIBIRU to test their own RTSP/HLS cameras.

> **Kickoff prompt for any fresh AI chat:**
> *"Read `AGENTS.md` and `PILOT_TASKS.md`, then implement Task `<ID>` on branch `<branch>`."*

---

## Day 1 — 24/7 Server-Side Live Stream Worker
- [ ] **Task 1.1 (`backend/rtsp-worker` · ChatGPT Plus `High`):** Build `backend/services/stream_worker.py` to pull live `rtsp://`, `.m3u8` (HLS), and YouTube Live streams headlessly (FFmpeg/OpenCV/`yt-dlp`) with auto-reconnect, decoupled 5–10 FPS person tracking + 1–2 FPS logo/OCR, and `GET /api/cv/sources/{id}/stream` (annotated MJPEG) + `POST /api/cv/sources/test-stream`.
- [ ] **Task 1.2 (`frontend/live-stream-ui` · Antigravity):** Add per-camera `role` (`stand` vs `stage`), `Test Camera` connection checker, and server-side MJPEG live stream viewer in `ComputerVisionPage.tsx` and `BrandCctvMonitor.tsx`.

## Day 2 — Crowd CV Upgrade & GDPR Face Blurring
- [ ] **Task 2.1 (`backend/crowd-cv-gdpr` · ChatGPT Plus `Medium`):** Support swappable `YOLO11s/m` weights (`SPONSURF_YOLO_MODEL`), skip person tracking on `stage` role cameras, verify Linux `RapidOCR` path, and auto-blur faces/heads on all saved evidence snapshots in `backend/routers/cv.py` & `backend/cv_engine/`.

## Day 3 — 5-Camera Slot Cap & Pilot Login
- [ ] **Task 3.1 (`backend/pilot-auth-cap` · ChatGPT Plus `Medium`):** Add `SPONSURF_MAX_CAMERAS` enforcement (`403` when full) in `backend/routers/cv.py` + optional single-tenant/workspace token auth (`SPONSURF_PILOT_PASSWORD`) in `backend/main.py`.
- [ ] **Task 3.2 (`frontend/pilot-slots` · Antigravity):** Add `X / 5 Pilot Camera Slots` meter in Active Sources and clean Pilot Login gate in `Layout.tsx` / `App.tsx`.

## Day 4 — 5–10 Public Live Showcase Cameras
- [ ] **Task 4.1 (`backend/demo-cams` · Antigravity):** Seed/configure 5–10 reliable 24/7 public live cameras (busy squares, beaches, venues), tune stand perimeters, and verify real crowd/dwell/OCR telemetry.

## Day 5 — Pilot PDF/CSV Report & Offline Camera Alerts
- [ ] **Task 5.1 (`backend/pilot-alerts` · Antigravity / ChatGPT Plus `Light`):** Add camera uptime %, hourly visitor/dwell summary, and blurred proof frames to `status_engine.py` PDF/CSV exports + optional Telegram/Slack webhook on camera offline alerts.

## Day 6 — Docker & Rented Cloud GPU Deployment
- [ ] **Task 6.1 (`infra/docker-gpu` · ChatGPT Plus `Medium/High`):** Add `Dockerfile`, `docker-compose.yml` (API + Stream Worker + Caddy auto-SSL), and deploy `demo` + `pilot` instances onto 1× rented EU NVIDIA L4/T4 VM.

## Day 7 — 12-Hour Live Burn-In & Final Review
- [ ] **Task 7.1 (`qa/burn-in` · ChatGPT Plus `High` + Antigravity Browser):** Run 10+ live streams for 12 hours, fix memory/reconnect leaks, run security/concurrency review, and verify exported PDF reports.
