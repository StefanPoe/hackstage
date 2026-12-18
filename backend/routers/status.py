import asyncio
import uuid
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, File, HTTPException, Query, Response, UploadFile

import database
from schemas import (
    AlertNotification,
    BrandCreate,
    BrandProgress,
    OrganizerBrand,
    BrandUpdate,
    FeedbackCreate,
    FeedbackEntry,
)
from services import status_engine as engine, tenancy
from ws_manager import broadcaster

router = APIRouter(prefix="/api/status", tags=["status"])

ALLOWED_LOGO_EXT = {".png", ".jpg", ".jpeg", ".webp", ".gif", ".svg"}
MAX_LOGO_BYTES = 5 * 1024 * 1024


def _http(exc: engine.StatusError) -> HTTPException:
    if isinstance(exc, engine.NotFoundError):
        return HTTPException(status_code=404, detail=str(exc))
    if isinstance(exc, engine.ConflictError):
        return HTTPException(status_code=409, detail=str(exc))
    return HTTPException(status_code=422, detail=str(exc))


def _remove_logo_file(logo_url: Optional[str]) -> None:
    if not logo_url or not logo_url.startswith("/media/logos/"):
        return
    target = database.media_dir(database.LOGOS_DIR) / Path(logo_url).name
    try:
        target.unlink(missing_ok=True)
    except OSError:
        pass


async def _broadcast_latest_feedback(brand_id: Optional[str]) -> None:
    latest = engine.list_feedback(limit=1, brand_id=brand_id)
    if latest:
        await broadcaster.broadcast("status.feedback", {"entry": latest[0]})


@router.get("/health")
async def status_module_health() -> dict[str, object]:
    engine.bind_loop()
    summary = engine.module_summary()
    return {
        "module": "status",
        "ready": True,
        "message": "Sponsor Status online: brand obligations, live feedback log, and AI alert suggestions.",
        **summary,
    }


# ----------------------------- brands ------------------------------------- #

@router.get("/brands", response_model=list[OrganizerBrand])
async def list_brands() -> list[dict]:
    engine.bind_loop()
    return engine.list_brands(include_terms=tenancy.environment() != "demo")


@router.post("/brands", response_model=BrandProgress, status_code=201)
async def create_brand(payload: BrandCreate) -> dict:
    engine.bind_loop()
    try:
        brand = engine.create_brand(
            payload.name,
            payload.tier,
            payload.keywords,
            payload.obligations,
            event_start_date=payload.event_start_date,
            event_end_date=payload.event_end_date,
            terms=payload.nibiru,
        )
    except engine.StatusError as exc:
        raise _http(exc)
    await broadcaster.broadcast(
        "status.brand_updated", {"action": "created", "brand_id": brand["id"], "brand": brand}
    )
    await _broadcast_latest_feedback(brand["id"])
    return brand


@router.patch("/brands/{brand_id}", response_model=BrandProgress)
async def update_brand(brand_id: str, payload: BrandUpdate) -> dict:
    engine.bind_loop()
    try:
        update_kwargs: dict[str, object] = {
            "name": payload.name,
            "tier": payload.tier,
            "keywords": payload.keywords,
            "obligations": payload.obligations,
            "terms": payload.nibiru,
        }
        if "event_start_date" in payload.model_fields_set:
            update_kwargs["event_start_date"] = payload.event_start_date
        if "event_end_date" in payload.model_fields_set:
            update_kwargs["event_end_date"] = payload.event_end_date
        brand = engine.update_brand(brand_id, **update_kwargs)  # type: ignore[arg-type]
    except engine.StatusError as exc:
        raise _http(exc)
    await broadcaster.broadcast(
        "status.brand_updated", {"action": "updated", "brand_id": brand_id, "brand": brand}
    )
    await _broadcast_latest_feedback(brand_id)
    return brand


@router.delete("/brands/{brand_id}")
async def delete_brand(brand_id: str) -> dict[str, object]:
    engine.bind_loop()
    deleted, logo_url = engine.delete_brand(brand_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Brand not found")
    _remove_logo_file(logo_url)
    await broadcaster.broadcast(
        "status.brand_updated", {"action": "deleted", "brand_id": brand_id, "brand": None}
    )
    latest = engine.list_feedback(limit=1)
    if latest:
        await broadcaster.broadcast("status.feedback", {"entry": latest[0]})
    return {"deleted": True, "id": brand_id}


@router.post("/brands/{brand_id}/logo", response_model=BrandProgress)
async def upload_brand_logo(brand_id: str, file: UploadFile = File(...)) -> dict:
    engine.bind_loop()
    if engine.get_brand(brand_id) is None:
        raise HTTPException(status_code=404, detail="Brand not found")
    ext = Path(file.filename or "").suffix.lower()
    if ext not in ALLOWED_LOGO_EXT:
        raise HTTPException(status_code=415, detail="Logo must be PNG, JPG, WEBP, GIF or SVG")
    data = await file.read(MAX_LOGO_BYTES + 1)
    if not data:
        raise HTTPException(status_code=422, detail="Empty file")
    if len(data) > MAX_LOGO_BYTES:
        raise HTTPException(status_code=413, detail="Logo exceeds 5 MB limit")

    database.media_dir(database.LOGOS_DIR).mkdir(parents=True, exist_ok=True)
    filename = f"{brand_id}-{uuid.uuid4().hex[:8]}{ext}"
    (database.media_dir(database.LOGOS_DIR) / filename).write_bytes(data)
    try:
        brand, previous = engine.set_brand_logo(brand_id, filename)
    except engine.StatusError as exc:
        (database.media_dir(database.LOGOS_DIR) / filename).unlink(missing_ok=True)
        raise _http(exc)
    _remove_logo_file(previous)
    await broadcaster.broadcast(
        "status.brand_updated", {"action": "logo", "brand_id": brand_id, "brand": brand}
    )
    return brand


@router.get("/brands/{brand_id}/report.csv")
async def download_brand_report_csv(brand_id: str) -> Response:
    engine.bind_loop()
    result = await asyncio.to_thread(engine.build_brand_report_csv, brand_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Brand not found")
    filename, csv_text = result
    return Response(
        content=csv_text.encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@router.get("/brands/{brand_id}/report.pdf")
async def download_brand_report_pdf(brand_id: str) -> Response:
    engine.bind_loop()
    result = await asyncio.to_thread(engine.build_brand_report_pdf, brand_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Brand not found")
    filename, pdf_bytes = result
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


# ----------------------------- feedback ----------------------------------- #

@router.get("/feedback", response_model=list[FeedbackEntry])
async def list_feedback(
    limit: int = Query(100, ge=1, le=500), brand_id: Optional[str] = None
) -> list[dict]:
    engine.bind_loop()
    return engine.list_feedback(limit=limit, brand_id=brand_id)


@router.post("/feedback", response_model=FeedbackEntry, status_code=201)
async def create_feedback(payload: FeedbackCreate) -> dict:
    engine.bind_loop()
    try:
        entry = engine.add_feedback(
            payload.message,
            brand_id=payload.brand_id,
            source_module=payload.source_module,
            category=payload.category,
        )
    except engine.StatusError as exc:
        raise _http(exc)
    await broadcaster.broadcast("status.feedback", {"entry": entry})
    return entry


# ----------------------------- alerts ------------------------------------- #

@router.get("/alerts", response_model=list[AlertNotification])
async def list_alerts(
    acknowledged: Optional[bool] = None,
    brand_id: Optional[str] = None,
    limit: int = Query(100, ge=1, le=500),
) -> list[dict]:
    engine.bind_loop()
    return engine.list_alerts(acknowledged=acknowledged, limit=limit, brand_id=brand_id)


@router.post("/alerts/evaluate", response_model=list[AlertNotification])
async def evaluate_alerts(brand_id: Optional[str] = None) -> list[dict]:
    engine.bind_loop()
    if brand_id and engine.get_brand(brand_id) is None:
        raise HTTPException(status_code=404, detail="Brand not found")
    created = engine.evaluate_brand_alerts(brand_id)
    for alert in created:
        await broadcaster.broadcast("status.alert", {"action": "created", "alert": alert})
    for bid in {a["brand_id"] for a in created if a["brand_id"]}:
        brand = engine.get_brand(bid)
        if brand:
            await broadcaster.broadcast(
                "status.brand_updated", {"action": "evaluated", "brand_id": bid, "brand": brand}
            )
    return created


@router.patch("/alerts/{alert_id}/ack", response_model=AlertNotification)
async def acknowledge_alert(alert_id: str) -> dict:
    engine.bind_loop()
    alert = engine.ack_alert(alert_id)
    if alert is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    await broadcaster.broadcast("status.alert", {"action": "acknowledged", "alert": alert})
    return alert
