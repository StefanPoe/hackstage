from fastapi import APIRouter
from schemas import AlertNotification, BrandProgress

router = APIRouter(prefix="/api/status", tags=["status"])


@router.get("/health")
async def status_module_health() -> dict[str, object]:
    return {
        "module": "status",
        "ready": False,
        "message": "Sponsor Status stub — ready for brand obligations, live feedback log, and AI alert suggestions in Phase 2.",
    }


@router.get("/brands", response_model=list[BrandProgress])
async def list_brands() -> list[BrandProgress]:
    return []


@router.get("/alerts", response_model=list[AlertNotification])
async def list_alerts() -> list[AlertNotification]:
    return []
