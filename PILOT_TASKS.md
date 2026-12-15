# SPONSURF — Production Pilot Sprint (3 Parallel Lanes)

**Goal:** Ship the production-architecture Pilot in 5–7 days (`PostgreSQL` + `MediaMTX WebRTC` + `RT-DETR-L / BoT-SORT / SigLIP` + `Multi-Tenant Auth & 5-Cam Cap` + `GDPR Face Blur` + `Docker GPU Deploy`) ready for **Beach, Please!** and **NIBIRU**.

> See `PROMPTS.md` for copy-paste kickoff prompts for every task.

---

## Wave 1 — Core Live Pipeline & Production CV *(Start All 3 in Parallel)*
- [x] **Task 1.1 (`backend/infra-stream-worker` · Lane 1: ChatGPT Plus `GPT-6.3 Astra High`)**
  PostgreSQL support (`DATABASE_URL` + SQLite fallback), `docker-compose.yml` + `mediamtx.yml` (30 FPS WebRTC), `backend/services/stream_worker.py` (24/7 RTSP/HLS/YouTube Live with auto-reconnect), `role` (`stand`/`stage`), `POST /api/cv/sources/test-stream`, and `GET /api/cv/sources/{id}/stream` (MJPEG).
- [x] **Task 1.2 (`frontend/live-stream-ui` · Lane 2: Antigravity Pro)**
  `contracts.ts`, `Camera Role` (`Stand` / `Stage`) selector, `Test Connection` button + preview in `ComputerVisionPage.tsx`, and WebRTC/MJPEG live stream player in `ComputerVisionPage.tsx` & `BrandCctvMonitor.tsx`.
- [x] **Task 2.1 (`cv/rtdetr-botsort-siglip-gdpr` · Lane 3: Antigravity Pro)**
  Swappable `RT-DETR-L`/`YOLO11s/m` ONNX in `people.py`, BoT-SORT appearance Re-ID in `dwell_tracker.py`, Stage-2 `SigLIP` verifier + temporal smoothing in `detector.py`, Linux `RapidOCR` check, and automatic GDPR face blurring on saved evidence snapshots.

---

## Wave 2 — Client Sandbox, Multi-Tenant Auth & Reports *(Parallel After Wave 1 Merge)*
- [ ] **Task 3.1 (`backend/tenant-auth-cap` · Lane 1: ChatGPT Plus `GPT-6.3 Astra Medium`)**
  `tenants` (`max_cameras=5`) + `users` (`organizer` / `sponsor`), JWT auth (`/api/auth/login`, `/api/auth/me`, `SPONSURF_AUTH_ENABLED`), `403` enforcement on camera creation/activation, and `GET /api/cv/sources/quota`.
- [ ] **Task 3.2 (`frontend/pilot-auth-slots` · Lane 2: Antigravity Pro)**
  Clean Login screen, read-only Sponsor Portal mode (redirect `sponsor` users straight to their `/brands/:brandId` mini-dash), and `X / 5 Pilot Camera Slots` meter in Active Sources.
- [ ] **Task 5.1 (`backend/reports-alerts` · Lane 3: Antigravity Pro)**
  Pilot PDF/CSV report upgrades in `status_engine.py` (client header, camera uptime %, hourly visitor/dwell breakdown, blurred proof snapshots) + Telegram/Slack webhook on camera offline alerts.

---

## Wave 3 — Live Showcase, Rented EU GPU Deploy & 12h Burn-In
- [ ] **Task 4.1 (`demo/public-cameras` · Lane 2: Antigravity Pro)**
  Configure 5–10 reliable 24/7 public live event/street/beach cameras, tune stand perimeters, and run full live browser verification.
- [ ] **Task 6.1 (`infra/gpu-deploy` · Lane 1: ChatGPT Plus `GPT-6.3 Astra Medium/High`)**
  CUDA/ONNX `Dockerfile.backend`, `docker-compose.prod.yml` (`postgres` + `mediamtx` + `api` + `stream-worker` + `caddy` HTTPS), deploy `demo.sponsurf.ro` & `pilot.sponsurf.ro` on 1× rented EU NVIDIA L4 GPU.
- [ ] **Task 7.1 (`qa/burn-in` · All Lanes)**
  12-hour live burn-in test on the rented L4 GPU, memory/reconnect audit, final `GPT-6.3 Astra High` security/concurrency review, and exported PDF report verification.
