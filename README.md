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
