# SPONSURF — Live Sponsor Intelligence Platform

**Zero accounts. Zero logins. Zero API keys.**  
SPONSURF is a 100% local, turnkey clone-and-run sponsor intelligence platform for festivals and live events. Everything runs locally on your machine with an auto-initialized SQLite database and a bundled YOLO11 ONNX model (`backend/data/models/yolo11n.onnx`).

---

## Prerequisites

- **Python 3.10+** (`python3` / `python`)
- **Node.js 18+** (`npm`)

---

## Quick Start

### macOS / Linux
```bash
git clone https://github.com/StefanPoe/hackstage.git
cd hackstage
./start.sh
```
*(If needed, run `chmod +x start.sh` first, or `bash start.sh`.)*

### Windows
```bat
git clone https://github.com/StefanPoe/hackstage.git
cd hackstage
start.bat
```

Once started, open **http://127.0.0.1:5173** in your browser (API runs on **http://127.0.0.1:8000**).

---

## Manual 2-Terminal Setup

**Terminal 1 — Backend (FastAPI + YOLO11 ONNX)**
```bash
python3 -m venv backend/.venv
backend/.venv/bin/pip install -r backend/requirements.txt
backend/.venv/bin/uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload
```

**Terminal 2 — Frontend (React + Vite + Three.js)**
```bash
npm --prefix frontend install
npm --prefix frontend run dev -- --host 127.0.0.1 --port 5173
```

---

## Pilot access and camera slots

Local development defaults to an unrestricted organizer in the default tenant.
Pilot and production always require authentication. Set `SPONSURF_ENV=pilot`
for five slots. The `prod` and `production` environments have no preset cap.
Use `SPONSURF_AUTH_ENABLED` to opt in locally and `SPONSURF_MAX_CAMERAS`
to set an explicit limit.
The default tenant reads its cap at startup. Zero prevents adding cameras.

- Set `SPONSURF_JWT_SECRET` from a secret manager using at least 32 random bytes
  in pilot and production. Local development uses a temporary key if omitted.
- Optionally seed an organizer with `SPONSURF_ADMIN_EMAIL` and
  `SPONSURF_ADMIN_PASSWORD`. To seed a sponsor, supply `SPONSURF_SPONSOR_EMAIL`,
  `SPONSURF_SPONSOR_PASSWORD` and `SPONSURF_SPONSOR_BRAND_ID`. A missing brand
  is created with the ID as its initial name. Existing accounts keep their
  password hashes. Remove bootstrap credentials after the first successful start.
- POST JSON containing `email` and `password` to `/api/auth/login`. Send the
  returned eight-hour JWT as `Authorization: Bearer <access_token>` on API
  and media requests and the organizer WebSocket handshake. Use
  `GET /api/auth/me` for the current identity. Sponsors can read their own
  mini-dashboard, reports, logo and detection evidence. Shared event streams
  and camera controls are organizer-only.
- `GET /api/cv/sources/quota` counts live CCTV and YouTube Live sources,
  excluding the bundled sample cameras. A paused or idle camera uses no slot.
  At capacity both creation and activation return 403. Pause or delete a live
  source to free its slot.

The original database stores identities and the default tenant's data. Provision
additional tenants and users there with Argon2 password hashes before API startup.
At startup each additional tenant gets its own SQLite file alongside the default
database or a separate PostgreSQL schema. The PostgreSQL user needs schema creation
rights. Host-level Apify credentials, report labels and alert webhooks belong
to the default tenant. Configure Apify separately for each additional tenant.
Keep one API process per deployment while live workers are in-process.

## Local live streams

The backend uses `backend/data/hackstage.db` when `DATABASE_URL` is unset. To use
PostgreSQL and a local MediaMTX relay, run these commands before starting the API.

```bash
docker compose up -d --wait
export DATABASE_URL=postgresql://hackstage:hackstage-local@127.0.0.1:5432/hackstage
```

The example credentials and loopback ports are for local development. Override
`POSTGRES_PASSWORD` before first startup and update the URL for other environments.
Use one API process per database. Each process restores live sources on startup
and owns its capture threads, dwell state and in-memory previews. Keep source
management and probing on a trusted network because they can reach LAN cameras.

- Publish H.264 over TCP to `rtsp://127.0.0.1:8554/camera`, or set `CAMERA_SOURCE`
  to a container-reachable RTSP or HTTP(S) HLS URL before starting Compose.
- For a compatible 30 FPS input, use `http://127.0.0.1:8889/camera/` for the WebRTC
  player or `http://127.0.0.1:8888/camera/index.m3u8` for HLS. The relay preserves
  the input frame rate. Set the source's `webrtc_url` to the player URL.
- Set a live CCTV or YouTube source's `url` to the relay RTSP URL or a direct
  RTSP, HLS or YouTube Live URL. YouTube requires optional `yt-dlp` in the
  backend environment or on PATH. The three-second probe can time out on slow
  streams even when the background worker can connect.
- Use `/api/cv/sources/{source_id}/stream` for the annotated MJPEG fallback.
  Stand sources target 8 FPS and stage sources target 2 FPS. A slow detector
  skips older frames to keep the preview current.

## Core Modules

- **Main Dash & 3D Festival CCTV Map:** Interactive 3D Three.js festival grounds with live camera nodes, sponsor zone overlays, and real-time KPI telemetry.
- **Computer Vision Hub:** Live Webcam and Archive Video analysis powered by bundled **YOLO11 ONNX** + **Kalman ByteTrack** multi-object tracking, an **editable/toggleable Stand Perimeter** polygon, and **5s / 15s / 30s dwell counting**.
- **Brands Mini-Dash & Contract Tracking:** Per-brand deliverable tracking, exposure verification, and SLA fulfillment progress against contract targets.
- **Organiser Channels & Date-Range Scrapers:** Automated monitoring of organiser social/web channels with configurable date-range scraping and brand mention extraction.
- **Self-Improvement Active Learning:** Human-in-the-loop review queue to correct detections, capture edge-case frames, and continuously improve local recognition accuracy.

---

## Judge Demo Walkthrough (4 Steps)

1. **Explore the 3D Festival Map (Main Dash):** Open `http://127.0.0.1:5173`, inspect the 3D festival layout, click a CCTV camera node, and review live sponsor KPIs.
2. **Run Live CV & Dwell Counting (Computer Vision Hub):** Switch to the CV Hub, start a Live Webcam feed or select an Archive Video, toggle or drag the **Stand Perimeter** vertices, and watch YOLO11 + ByteTrack log **5s / 15s / 30s** dwell events in real time.
3. **Verify Brand Deliverables (Brands Mini-Dash):** Open a sponsor's mini-dash to see real-time contract fulfillment, impression counts, and verified visual evidence.
4. **Inspect Channels & Active Learning:** Trigger a date-range scrape in Organiser Channels, then visit Self-Improvement Active Learning to review and confirm detections.
