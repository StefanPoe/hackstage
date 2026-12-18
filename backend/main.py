from contextlib import asynccontextmanager, closing
from datetime import datetime, timezone
import asyncio
import os
from pathlib import Path
from fastapi import FastAPI, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse

import database
from database import DEMO_CCTV_DIR, EVIDENCE_DIR, LOGOS_DIR, UPLOADS_DIR, get_connection, init_db
from routers import auth
from routers.channels import router as channels_router
from routers.cv import list_sources, shutdown_simulators, router as cv_router
from routers.learning import router as learning_router
from routers.status import router as status_router
from routers.venue import router as venue_router
from schemas import BrandSummaryTile, DashboardSummary, HealthResponse
from services import status_engine, stream_worker, tenancy
from ws_manager import broadcaster


@asynccontextmanager
async def lifespan(_app: FastAPI):
    process = os.getenv("SPONSURF_PROCESS", "combined")
    if process not in {"api", "worker", "combined"}:
        raise RuntimeError("Unknown SPONSURF_PROCESS")
    if os.getenv("SPONSURF_REQUIRE_CUDA") == "true":
        from cv_engine import people

        session = people._get_onnx_detector()._ensure_session()
        if session is None or session.get_providers()[0] != "CUDAExecutionProvider":
            raise RuntimeError("CUDA inference unavailable. Check GPU, driver and detector model.")
    init_db()
    if process != "worker":
        auth.seed()
    elif tenancy.enabled():
        auth.signing_key()
    status_engine.bind_loop()
    try:
        with closing(get_connection()) as conn:
            tenants = conn.execute("SELECT id FROM tenants").fetchall()
        for row in tenants:
            token = tenancy.tenant.set(row["id"])
            try:
                if row["id"] != "default":
                    init_db()
                if process != "api":
                    for source in await list_sources(source_type=None, type_filter=None):
                        stream_worker.sync(source)
            finally:
                tenancy.tenant.reset(token)
        yield
    finally:
        await shutdown_simulators()
        await stream_worker.shutdown()


app = FastAPI(
    title="SPONSURF API",
    version="0.3.0",
    description="SPONSURF sponsor intelligence backend bridging Computer Vision feeds, Organizer Channel Scrapers, and Brand Status/Alerts.",
    lifespan=lifespan,
)

app.include_router(auth.router)
app.add_middleware(auth.AccessControl)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:4173",
        "http://127.0.0.1:4173",
    ],
    allow_origin_regex=r"https://.*\.trycloudflare\.com",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

for _d in (LOGOS_DIR, EVIDENCE_DIR, UPLOADS_DIR, DEMO_CCTV_DIR):
    _d.mkdir(parents=True, exist_ok=True)

@app.get("/media/{kind}/{filename}", include_in_schema=False)
async def tenant_media(kind: str, filename: str):
    directory = {"logos": LOGOS_DIR, "evidence": EVIDENCE_DIR, "uploads": UPLOADS_DIR,
                 "demo_cctv": DEMO_CCTV_DIR}.get(kind)
    if not directory or Path(filename).name != filename:
        raise HTTPException(404)
    root = directory if kind == "demo_cctv" else database.media_dir(directory)
    path = (root / filename).resolve()
    if path.parent != root.resolve() or not path.is_file():
        raise HTTPException(404)
    return FileResponse(path, headers={
        "Cache-Control": "private, no-store",
        "Content-Security-Policy": "sandbox; default-src 'none'; style-src 'unsafe-inline'",
        "X-Content-Type-Options": "nosniff",
    })


# The production identity/media process must never start a second capture.
if os.getenv("SPONSURF_PROCESS") != "api":
    app.include_router(cv_router)
    app.include_router(status_router)
    app.include_router(channels_router)
    app.include_router(learning_router)
    app.include_router(venue_router)


@app.get("/api/health", response_model=HealthResponse)
async def health() -> HealthResponse:
    return HealthResponse(
        timestamp=datetime.now(timezone.utc),
        modules={
            "main_dash": "live",
            "cv": "live",
            "status": "live",
            "channels": "live",
            "learning": "live",
        },
    )


@app.get("/api/dashboard/summary", response_model=DashboardSummary)
async def dashboard_summary() -> DashboardSummary:
    brands = status_engine.list_brands()
    alerts = status_engine.list_alerts(acknowledged=False)

    conn = get_connection()
    try:
        active_feeds = int(
            conn.execute("SELECT COUNT(*) FROM media_sources WHERE state = 'live'").fetchone()[0]
        )
        total_sources = int(conn.execute("SELECT COUNT(*) FROM media_sources").fetchone()[0])
        monitored_channels = int(conn.execute("SELECT COUNT(*) FROM event_channels").fetchone()[0])
        pending_reviews_count = int(
            conn.execute("SELECT COUNT(*) FROM pending_reviews WHERE status = 'pending'").fetchone()[0]
        )

        cctv_counts = {
            r["brand_id"]: int(r["c"])
            for r in conn.execute(
                """
                SELECT d.brand_id, COUNT(*) AS c
                FROM detection_events d
                LEFT JOIN media_sources s ON s.id = d.source_id
                WHERE COALESCE(s.source_type, 'cctv') = 'cctv'
                GROUP BY d.brand_id
                """
            ).fetchall()
        }
        ls_counts = {
            r["brand_id"]: int(r["c"])
            for r in conn.execute(
                "SELECT brand_id, COUNT(*) AS c FROM livestream_timestamps GROUP BY brand_id"
            ).fetchall()
        }
        social_counts = {
            r["brand_id"]: int(r["c"])
            for r in conn.execute(
                "SELECT brand_id, COUNT(*) AS c FROM social_captures GROUP BY brand_id"
            ).fetchall()
        }
        alert_counts: dict[str, int] = {}
        for a in alerts:
            bid = a.get("brand_id")
            if bid:
                alert_counts[bid] = alert_counts.get(bid, 0) + 1
    finally:
        conn.close()

    avg_pct = (
        round(sum(float(b["contract_completion_pct"]) for b in brands) / len(brands), 1)
        if brands
        else None
    )

    tiles = [
        BrandSummaryTile(
            id=b["id"],
            name=b["name"],
            tier=b["tier"],
            logo_url=b.get("logo_url"),
            exposure_score=float(b["exposure_score"]),
            contract_completion_pct=float(b["contract_completion_pct"]),
            health=b["health"],
            cctv_hits=cctv_counts.get(b["id"], 0),
            livestream_timestamps_count=ls_counts.get(b["id"], 0),
            social_captures_count=social_counts.get(b["id"], 0),
            open_alerts=alert_counts.get(b["id"], 0),
        )
        for b in brands
    ]

    return DashboardSummary(
        phase="phase-4",
        cv_connected=True,
        status_connected=True,
        active_feeds=active_feeds,
        total_sources=total_sources,
        monitored_brands=len(brands),
        monitored_channels=monitored_channels,
        avg_contract_completion_pct=avg_pct,
        open_alerts=len(alerts),
        pending_reviews_count=pending_reviews_count,
        brands=tiles,
        recent_alerts=alerts[:15],
    )


@app.websocket("/ws/live")
@app.websocket("/ws/events")
async def websocket_events(websocket: WebSocket) -> None:
    try:
        await broadcaster.connect(websocket)
        while True:
            if websocket.url.path == "/ws/live":
                try:
                    data = await asyncio.wait_for(websocket.receive_text(), timeout=2)
                except asyncio.TimeoutError:
                    # Sample once per interval, never buffer video frames or per-frame events.
                    await asyncio.wait_for(websocket.send_json({
                        "type": "cv.telemetry", "payload": {"sources": stream_worker.live_snapshot()},
                    }), timeout=5)
                    continue
            else:
                data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_json({"type": "pong"})
    except (WebSocketDisconnect, asyncio.TimeoutError):
        pass
    finally:
        broadcaster.disconnect(websocket)


FRONTEND_DIST_DIR = (Path(__file__).resolve().parent.parent / "frontend" / "dist").resolve()

if (FRONTEND_DIST_DIR / "index.html").is_file():
    @app.api_route("/{full_path:path}", methods=["GET", "HEAD"])
    async def serve_spa(full_path: str) -> FileResponse:
        if full_path.startswith(("api/", "media/", "ws/")) or full_path in ("api", "media", "ws"):
            raise HTTPException(status_code=404, detail="Not found")
        candidate = (FRONTEND_DIST_DIR / full_path).resolve()
        if full_path and candidate.is_relative_to(FRONTEND_DIST_DIR) and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(FRONTEND_DIST_DIR / "index.html")
