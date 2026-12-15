# SPONSURF — Production Pilot Engineering Guide

**SPONSURF** is a live festival sponsor-intelligence platform (`https://github.com/StefanPoe/hackstage`, branch `main`) built for **Beach, Please!** and **NIBIRU** pilot deployments:
1. **`demo.sponsurf.ro`**: Public live showcase (5–10 real 24/7 cameras).
2. **`pilot.sponsurf.ro`**: Multi-tenant client trial capped at **5 camera slots** (`SPONSURF_MAX_CAMERAS=5`).

## Repository Map
- `backend/`: FastAPI + Uvicorn + WebSockets (`/ws/events`) + DB (`DATABASE_URL` PostgreSQL in Docker/prod, SQLite `backend/data/hackstage.db` fallback when unset).
  - `main.py`, `database.py`, `schemas.py`, `ws_manager.py`
  - `routers/`: `cv.py`, `status.py`, `channels.py`, `learning.py`, `venue.py`
  - `services/`: `status_engine.py`, `stream_worker.py` (to be added in Task 1.1)
  - `cv_engine/`: `detector.py`, `people.py`, `dwell_tracker.py`, `channel_scraper.py`, `learning.py`
  - `data/`: bundled `models/yolo11n.onnx` and `demo_cctv/*.mp4`
- `frontend/`: React + TypeScript + Vite + Tailwind CSS v4 + Three.js (`FestivalMap3D.tsx`).
  - `src/pages/`: `MainDashPage`, `ComputerVisionPage`, `ChannelsPage`, `StatusPage`, `BrandMiniDashPage`, `SelfImprovementPage`, `LogsPage`
  - `src/components/`: `Layout`, `SponsurfLogo`, `VenueMapSection`, `LiveVideoMonitor`, `ChannelScraperPanel`, `BrandCctvMonitor`, `FestivalMap3D`
  - `src/types/contracts.ts`: TypeScript API contracts (must stay synced with `backend/schemas.py`).

## Production Target Stack (Same Core for Pilot & 150-Cam Scale)
- **Live Streams:** **MediaMTX** (RTSP/HLS → 30 FPS WebRTC preview) + headless `stream_worker.py` with auto-reconnect.
- **Stand Cameras (`role="stand"`):** **`RT-DETR-L` / `YOLO11s/m`** ONNX (`SPONSURF_DETECTOR_MODEL`, Apache-2.0 `RT-DETR-L` preferred on GPU, `yolo11n.onnx` local fallback) + **BoT-SORT appearance Re-ID** @ **5–10 FPS**.
- **Stage Cameras (`role="stage"`):** Logo ORB/detector + **Stage-2 `SigLIP`** verifier + **Apple Vision / Linux `RapidOCR`** + temporal smoothing @ **1–2 FPS** (skip person tracking).
- **GDPR Privacy:** Auto-blur faces/heads on all saved evidence snapshots (`SPONSURF_GDPR_FACE_BLUR=true`). Never store raw client video.

## Locked Cross-Lane API Contracts
All 3 parallel lanes MUST follow these exact schemas so merges work cleanly:
- `MediaSource`: add `role: "stand" | "stage"` (default `"stand"`), `webrtc_url?: string | null`, `mjpeg_url?: string | null`.
- `POST /api/cv/sources/test-stream`: `{ url }` → `{ ok: bool, width: int, height: int, fps: float, preview_jpeg_b64: string | null, error: string | null }`.
- `GET /api/cv/sources/{source_id}/stream`: MJPEG fallback stream (`multipart/x-mixed-replace; boundary=frame`).
- `GET /api/cv/sources/quota`: `{ used: int, max_cameras: int | null, can_add: bool }`.
- `POST /api/auth/login`: `{ email, password }` → `{ access_token, user: { id, email, role, tenant_id, brand_id } }`; `GET /api/auth/me` (bypassable when `SPONSURF_AUTH_ENABLED=false`).

## Design System (Strict Rules for Frontend)
- **Single Font:** `Fira Sans` only (`tabular-nums` on numbers). Never re-add `Fira Code`.
- **Colors:** `#F2F0EF` page bg, `#222222` headers/text on light canvas, `#303033` Charcoal floating cards (`shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]`), `#3D3D41` Graphite nested cards, `#F8F8F8` / `#B8B8BE` dark-card text, `#F5A000` Golden Amber CTA (`#FFC247` hover), analytics `#FFBE32` (screentime), `#FF874D` (dwell/`at_risk`), `#FFE0A3` (AI), `#22C98B` (live/`on_track`), `#FF5757` (alerts/offline/`behind`).
- **Spacing & Layout:** Strict 8px scale (`gap-2`, `gap-4`, `gap-6`). Preserve existing layouts/positions.

## Git & Verification Rules
1. Always branch off `main` (`backend/*`, `frontend/*`, `cv/*`, `infra/*`). Never commit secrets, `.env`, `*.db`, `evidence/`, `uploads/`, or `tsconfig.tsbuildinfo`.
2. Keep local SQLite fallback working so existing `pytest` runs fast with zero Docker dependency.
3. Verify before pushing:
   - Backend: `backend/.venv/bin/pytest backend/tests -q`
   - Frontend: `npm --prefix frontend run build`
4. Read only the files relevant to your assigned task in `PILOT_TASKS.md` to minimize token usage.
