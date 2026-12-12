from datetime import datetime
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


SourceType = Literal["cctv", "youtube_live", "social_post", "tiktok", "tagged_post"]
SourceState = Literal["idle", "live", "paused", "error"]
DetectionKind = Literal["logo_screentime", "audio_shoutout", "stand_people", "social_mention"]
BrandHealth = Literal["on_track", "at_risk", "behind", "completed"]
AlertSeverity = Literal["info", "warning", "critical"]


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    service: str = "hackstage-api"
    phase: str = "phase-1-bridge"
    timestamp: datetime
    modules: dict[str, str]


class MediaSource(BaseModel):
    id: str
    name: str
    source_type: SourceType
    url: Optional[str] = None
    state: SourceState = "idle"
    fps: Optional[float] = None
    last_checked_at: Optional[datetime] = None


class DetectionEvent(BaseModel):
    id: str
    source_id: str
    brand_id: str
    kind: DetectionKind
    value: float = Field(..., description="Seconds of screentime, person count, or mention count")
    confidence: float = Field(ge=0.0, le=1.0, default=0.0)
    evidence_url: Optional[str] = None
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class ContractObligation(BaseModel):
    id: str
    brand_id: str
    metric_kind: DetectionKind
    label: str
    target_value: float
    current_value: float = 0.0
    unit: str


class BrandProgress(BaseModel):
    id: str
    name: str
    tier: str = "partner"
    exposure_score: float = 0.0
    logo_screentime_sec: float = 0.0
    audio_shoutouts: int = 0
    stand_people_count: int = 0
    social_mentions: int = 0
    contract_completion_pct: float = 0.0
    health: BrandHealth = "on_track"
    obligations: list[ContractObligation] = Field(default_factory=list)


class AlertNotification(BaseModel):
    id: str
    brand_id: Optional[str] = None
    source_module: Literal["cv", "status", "system"]
    severity: AlertSeverity = "info"
    title: str
    message: str
    suggestion: Optional[str] = None
    acknowledged: bool = False
    created_at: datetime


class DashboardSummary(BaseModel):
    phase: str = "phase-1-bridge"
    cv_connected: bool = False
    status_connected: bool = False
    active_feeds: Optional[int] = None
    monitored_brands: Optional[int] = None
    avg_contract_completion_pct: Optional[float] = None
    open_alerts: Optional[int] = None
    recent_alerts: list[AlertNotification] = Field(default_factory=list)
