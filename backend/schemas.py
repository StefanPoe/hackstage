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
    service: str = "sponsurf-api"
    phase: str = "phase-2"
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


class MediaSourceCreate(BaseModel):
    name: str
    source_type: SourceType
    url: Optional[str] = None
    fps: Optional[float] = 1.0


class DetectionEvent(BaseModel):
    id: str
    source_id: str
    brand_id: str
    brand_name: Optional[str] = None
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


class ContractObligationInput(BaseModel):
    metric_kind: DetectionKind
    label: str
    target_value: float = Field(gt=0)
    unit: str


class BrandCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    tier: str = "partner"
    keywords: list[str] = Field(default_factory=list)
    obligations: list[ContractObligationInput] = Field(default_factory=list)


class BrandUpdate(BaseModel):
    name: Optional[str] = None
    tier: Optional[str] = None
    keywords: Optional[list[str]] = None
    obligations: Optional[list[ContractObligationInput]] = None


class BrandProgress(BaseModel):
    id: str
    name: str
    tier: str = "partner"
    logo_url: Optional[str] = None
    keywords: list[str] = Field(default_factory=list)
    exposure_score: float = 0.0
    logo_screentime_sec: float = 0.0
    audio_shoutouts: int = 0
    stand_people_count: int = 0
    social_mentions: int = 0
    contract_completion_pct: float = 0.0
    health: BrandHealth = "on_track"
    obligations: list[ContractObligation] = Field(default_factory=list)


class FeedbackEntry(BaseModel):
    id: str
    brand_id: Optional[str] = None
    brand_name: Optional[str] = None
    source_module: Literal["cv", "status", "system"]
    category: str = "update"
    message: str
    metadata: dict[str, Any] = Field(default_factory=dict)
    created_at: datetime


class FeedbackCreate(BaseModel):
    brand_id: Optional[str] = None
    source_module: Literal["cv", "status", "system"] = "status"
    category: str = "note"
    message: str = Field(min_length=1)


class AlertNotification(BaseModel):
    id: str
    brand_id: Optional[str] = None
    brand_name: Optional[str] = None
    source_module: Literal["cv", "status", "system"]
    severity: AlertSeverity = "info"
    title: str
    message: str
    suggestion: Optional[str] = None
    acknowledged: bool = False
    created_at: datetime


class DashboardSummary(BaseModel):
    phase: str = "phase-2"
    cv_connected: bool = False
    status_connected: bool = False
    active_feeds: Optional[int] = None
    monitored_brands: Optional[int] = None
    avg_contract_completion_pct: Optional[float] = None
    open_alerts: Optional[int] = None
    recent_alerts: list[AlertNotification] = Field(default_factory=list)
