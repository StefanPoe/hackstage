# SPONSURF — Multi-AI Engineering Guide

**SPONSURF** is a live festival sponsor-intelligence platform (`https://github.com/StefanPoe/hackstage`, branch `main`) being hardened for real **Beach, Please!** and **NIBIRU** pilot deployments.

## Repository Map
- `backend/`: FastAPI + Uvicorn + WebSockets (`/ws/events`) + SQLite (`backend/data/hackstage.db`).
  - `main.py`, `database.py`, `schemas.py`, `ws_manager.py`
  - `routers/`: `cv.py`, `status.py`, `channels.py`, `learning.py`, `venue.py`
  - `services/status_engine.py`: SLA progress, exposure score, PDF/CSV reports, alerts
  - `cv_engine/`: `detector.py` (ORB + Apple Vision/RapidOCR), `people.py` (YOLO11n ONNX), `dwell_tracker.py` (Kalman + ByteTrack), `channel_scraper.py` (Apify Cloudflare proxy + YouTube Innertube), `learning.py`
  - `data/`: bundled `models/yolo11n.onnx` and `demo_cctv/*.mp4`
- `frontend/`: React + TypeScript + Vite + Tailwind CSS v4 + Three.js (`FestivalMap3D.tsx`).
  - `src/pages/`: `MainDashPage`, `ComputerVisionPage`, `ChannelsPage`, `StatusPage`, `BrandMiniDashPage`, `SelfImprovementPage`, `LogsPage`
  - `src/components/`: `Layout`, `SponsurfLogo`, `VenueMapSection`, `LiveVideoMonitor`, `ChannelScraperPanel`, `BrandCctvMonitor`, `FestivalMap3D`
  - `src/types/contracts.ts`: TypeScript API contracts (keep in sync with `backend/schemas.py`)

## Design System (Strict Rules for Any UI Change)
- **Single Font:** `Fira Sans` only (`tabular-nums` on numbers). Never re-add `Fira Code`.
- **Colors:**
  - `#F2F0EF` page background; `#222222` headers/text on light canvas
  - `#303033` Charcoal floating containers (`shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]`)
  - `#3D3D41` Graphite nested containers; `#F8F8F8` primary & `#B8B8BE` secondary text inside containers
  - `#F5A000` Golden Amber primary CTA (`#FFC247` Honey Gold hover)
  - Analytics: `#FFBE32` logo screentime, `#FF874D` attendee dwell / `at_risk`, `#FFE0A3` AI / Self-Improvement, `#22C98B` live / `on_track`, `#FF5757` alerts / offline / `behind`
- **Spacing & Layout:** Strict 8px scale (`gap-2`, `gap-4`, `gap-6`). Preserve existing page layouts/positions unless explicitly asked.

## Git, Security & Verification Rules
1. **Work on feature branches** (`backend/*` or `frontend/*`) off `main`; open PRs or merge cleanly after verification.
2. **Never commit secrets**, `.env`, `*.db`, `backend/data/evidence/`, `backend/data/uploads/`, or `frontend/tsconfig.tsbuildinfo`. Public repo must remain clone-and-run.
3. **Preserve API contracts:** Keep existing `/api/*` routes and JSON shapes backward-compatible.
4. **Always run checks before finishing:**
   - Backend: `backend/.venv/bin/pytest backend/tests -q`
   - Frontend: `npm --prefix frontend run build`
5. **Keep chats lean:** Read only the files needed for your assigned task in `PILOT_TASKS.md`.
