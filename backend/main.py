import asyncio
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from database import EVIDENCE_DIR, LOGOS_DIR, UPLOADS_DIR, init_db
from routers.cv import router as cv_router
from routers.status import router as status_router
from schemas import DashboardSummary, HealthResponse
from services import status_engine
from ws_manager import broadcaster


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    status_engine.bind_loop(asyncio.get_running_loop())
    yield


app = FastAPI(
    title="SPONSURF API",
    version="0.2.0",
    description="SPONSURF sponsor intelligence backend bridging Computer Vision feeds and Brand Status/Alerts.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Ensure static media directories exist before mounting
for _d in (LOGOS_DIR, EVIDENCE_DIR, UPLOADS_DIR):
    _d.mkdir(parents=True, exist_ok=True)

app.mount("/media/logos", StaticFiles(directory=str(LOGOS_DIR)), name="logos")
app.mount("/media/evidence", StaticFiles(directory=str(EVIDENCE_DIR)), name="evidence")
app.mount("/media/uploads", StaticFiles(directory=str(UPLOADS_DIR)), name="uploads")

app.include_router(cv_router)
app.include_router(status_router)


@app.get("/api/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse(
        timestamp=datetime.now(timezone.utc),
        modules={
            "main_dash": "bridge_ready",
            "cv": "phase_2_active",
            "status": "phase_2_active",
        },
    )


@app.get("/api/dashboard/summary", response_model=DashboardSummary)
async def dashboard_summary() -> DashboardSummary:
    return DashboardSummary(
        phase="phase-2",
        cv_connected=False,
        status_connected=False,
        active_feeds=None,
        monitored_brands=None,
        avg_contract_completion_pct=None,
        open_alerts=None,
        recent_alerts=[],
    )


@app.websocket("/ws/events")
async def websocket_events(websocket: WebSocket) -> None:
    await broadcaster.connect(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_json({"type": "pong"})
    except WebSocketDisconnect:
        broadcaster.disconnect(websocket)
