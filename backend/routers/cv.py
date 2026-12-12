from fastapi import APIRouter
from schemas import DetectionEvent, MediaSource

router = APIRouter(prefix="/api/cv", tags=["computer-vision"])


@router.get("/status")
async def cv_module_status() -> dict[str, object]:
    return {
        "module": "computer-vision",
        "ready": False,
        "message": "CV pipeline stub — ready for CCTV, YouTube livestream, and social media monitors in Phase 2.",
        "supported_sources": ["cctv", "youtube_live", "social_post", "tiktok", "tagged_post"],
    }


@router.get("/sources", response_model=list[MediaSource])
async def list_sources() -> list[MediaSource]:
    return []


@router.get("/detections", response_model=list[DetectionEvent])
async def list_detections() -> list[DetectionEvent]:
    return []
