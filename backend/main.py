from contextlib import asynccontextmanager
from datetime import datetime, timezone
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from database import init_db
from routers.cv import router as cv_router
from routers.status import router as status_router
from schemas import DashboardSummary, HealthResponse
from ws_manager import broadcaster


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    yield


app = FastAPI(
    title="SPONSURF API",
    version="0.1.0",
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

app.include_router(cv_router)
app.include_router(status_router)


@app.get("/api/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse(
        timestamp=datetime.now(timezone.utc),
        modules={
            "main_dash": "bridge_ready",
            "cv": "stub_pending_phase_2",
            "status": "stub_pending_phase_2",
        },
    )


@app.get("/api/dashboard/summary", response_model=DashboardSummary)
async def dashboard_summary() -> DashboardSummary:
    return DashboardSummary(
        phase="phase-1-bridge",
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
