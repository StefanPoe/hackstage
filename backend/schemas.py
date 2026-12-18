from datetime import datetime
from typing import Any, Literal, Optional
from pydantic import BaseModel, Field


SourceType = Literal["cctv", "youtube_live", "social_post", "tiktok", "tagged_post"]
SourceState = Literal["idle", "live", "paused", "error"]
DetectionKind = Literal["logo_screentime", "audio_shoutout", "stand_people", "social_mention"]
BrandHealth = Literal["on_track", "at_risk", "behind", "completed"]
AlertSeverity = Literal["info", "warning", "critical"]
ChannelPlatform = Literal["instagram", "youtube", "tiktok", "hashtag", "location"]
SocialContentType = Literal["post", "story", "reel", "tiktok", "hashtag", "location"]


class HealthResponse(BaseModel):
    status: Literal["ok"] = "ok"
    service: str = "sponsurf-api"
    phase: str = "phase-3"
    timestamp: datetime
    modules: dict[str, str]


DEFAULT_PERIMETER: list[list[float]] = [
    [0.15, 0.35],
    [0.85, 0.35],
    [0.85, 0.92],
    [0.15, 0.92],
]

AllowedMinDwellSec = Literal[5, 15, 30]


class StreamSettings(BaseModel):
    role: Literal["stand", "stage"] = "stand"
    webrtc_url: Optional[str] = None
    mjpeg_url: Optional[str] = None


class MediaSource(StreamSettings):
    id: str
    name: str
    source_type: SourceType
    url: Optional[str] = None
    state: SourceState = "idle"
    fps: Optional[float] = None
    last_checked_at: Optional[datetime] = None
    perimeter: list[list[float]] = Field(default_factory=lambda: [list(pt) for pt in DEFAULT_PERIMETER])
    min_dwell_sec: int = 5
    description: Optional[str] = None
    brand_id: Optional[str] = None
    brand_name: Optional[str] = None


class SourcePerimeterUpdate(BaseModel):
    perimeter: Optional[list[list[float]]] = None
    min_dwell_sec: Optional[AllowedMinDwellSec] = None


class MediaSourceCreate(StreamSettings):
    name: str
    source_type: SourceType
    url: Optional[str] = None
    fps: Optional[float] = 1.0
    perimeter: Optional[list[list[float]]] = None
    min_dwell_sec: AllowedMinDwellSec = 5
    description: Optional[str] = None
    brand_id: Optional[str] = None
    state: Optional[SourceState] = None


class MediaSourceUpdate(StreamSettings):
    name: Optional[str] = None
    description: Optional[str] = None
    url: Optional[str] = None
    brand_id: Optional[str] = None
    state: Optional[SourceState] = None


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


class DealTerms(BaseModel):
    # Commercial terms only. Measured values always come from detections.
    model_config = {"extra": "allow"}
    id: str = Field(pattern=r"^[a-zA-Z0-9_-]+$", max_length=128)
    title: str
    season: int
    tier: Literal["platinum", "gold", "silver", "bronze"]
    status: Literal["lead", "proposal", "negotiation", "signed", "active", "completed", "lost"]
    fee: float = Field(ge=0)
    inKind: float = Field(ge=0)
    events: Literal["season"] | list[str]
    deliverables: list[dict[str, Any]]
    payments: list[dict[str, Any]]
    activity: list[dict[str, Any]]
    documents: list[dict[str, Any]]


class Portfolio(BaseModel):
    category: str
    since: int
    contact: dict[str, str]
    deals: list[DealTerms] = Field(max_length=100)


class BrandCreate(BaseModel):
    nibiru: Optional[Portfolio] = None
    name: str = Field(min_length=1, max_length=120)
    tier: str = "partner"
    keywords: list[str] = Field(default_factory=list)
    obligations: list[ContractObligationInput] = Field(default_factory=list)
    event_start_date: Optional[str] = None
    event_end_date: Optional[str] = None


class BrandUpdate(BaseModel):
    nibiru: Optional[Portfolio] = None
    name: Optional[str] = None
    tier: Optional[str] = None
    keywords: Optional[list[str]] = None
    obligations: Optional[list[ContractObligationInput]] = None
    event_start_date: Optional[str] = None
    event_end_date: Optional[str] = None


class BrandProgress(BaseModel):
    id: str
    name: str
    tier: str = "partner"
    logo_url: Optional[str] = None
    keywords: list[str] = Field(default_factory=list)
    event_start_date: Optional[str] = None
    event_end_date: Optional[str] = None
    exposure_score: float = 0.0
    logo_screentime_sec: float = 0.0
    audio_shoutouts: int = 0
    stand_people_count: int = 0
    social_mentions: int = 0
    contract_completion_pct: float = 0.0
    health: BrandHealth = "on_track"
    obligations: list[ContractObligation] = Field(default_factory=list)
    kpi_breakdown: Optional[dict[str, Any]] = None


class OrganizerBrand(BrandProgress):
    # This field must never be serialized by BrandMiniDash or event broadcasts.
    nibiru: Optional[Portfolio] = None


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


class EventChannelCreate(BaseModel):
    platform: ChannelPlatform
    identifier: str = Field(min_length=1, max_length=200, description="@username, #hashtag, or festival location")
    display_name: Optional[str] = None
    content_types: list[str] = Field(default_factory=list)
    date_from: Optional[str] = Field(default=None, description="Start date YYYY-MM-DD (inclusive)")
    date_to: Optional[str] = Field(default=None, description="End date YYYY-MM-DD (inclusive); null = today")


class EventChannelDateUpdate(BaseModel):
    date_from: Optional[str] = Field(default=None, description="Start date YYYY-MM-DD (inclusive)")
    date_to: Optional[str] = Field(default=None, description="End date YYYY-MM-DD (inclusive); null = today")


class EventChannel(BaseModel):
    id: str
    platform: ChannelPlatform
    identifier: str
    display_name: str
    content_types: list[str] = Field(default_factory=list)
    date_from: Optional[str] = None
    date_to: Optional[str] = None
    status: str = "idle"
    last_scanned_at: Optional[datetime] = None
    items_found: int = 0
    created_at: datetime


class LivestreamTimestamp(BaseModel):
    id: str
    brand_id: str
    brand_name: Optional[str] = None
    channel_id: Optional[str] = None
    source_id: Optional[str] = None
    livestream_title: str
    livestream_url: str
    deep_link_url: Optional[str] = None
    timestamp_sec: int = 0
    timestamp_label: str
    method: str = "ocr"
    confidence: float = Field(ge=0.0, le=1.0, default=0.0)
    created_at: datetime


class SocialCapture(BaseModel):
    id: str
    brand_id: str
    brand_name: Optional[str] = None
    channel_id: Optional[str] = None
    platform: str
    content_type: str = "post"
    author_handle: str
    post_url: Optional[str] = None
    caption: str = ""
    hashtag_or_location: Optional[str] = None
    screenshot_url: Optional[str] = None
    confidence: float = Field(ge=0.0, le=1.0, default=0.0)
    captured_at: datetime


class BrandCctvAssignment(BaseModel):
    source_ids: list[str] = Field(default_factory=list)


class BrandMiniDash(BaseModel):
    brand: BrandProgress
    cctv_sources: list[MediaSource] = Field(default_factory=list)
    all_cctv_sources: list[MediaSource] = Field(default_factory=list)
    assigned_cctv_ids: list[str] = Field(default_factory=list)
    cctv_detections: list[DetectionEvent] = Field(default_factory=list)
    livestream_timestamps: list[LivestreamTimestamp] = Field(default_factory=list)
    social_captures: list[SocialCapture] = Field(default_factory=list)
    recent_alerts: list[AlertNotification] = Field(default_factory=list)


class BrandSummaryTile(BaseModel):
    id: str
    name: str
    tier: str
    logo_url: Optional[str] = None
    exposure_score: float = 0.0
    contract_completion_pct: float = 0.0
    health: BrandHealth = "on_track"
    cctv_hits: int = 0
    livestream_timestamps_count: int = 0
    social_captures_count: int = 0
    open_alerts: int = 0


class DashboardSummary(BaseModel):
    phase: str = "phase-3"
    cv_connected: bool = True
    status_connected: bool = True
    active_feeds: int = 0
    total_sources: int = 0
    monitored_brands: int = 0
    monitored_channels: int = 0
    avg_contract_completion_pct: Optional[float] = None
    open_alerts: int = 0
    pending_reviews_count: int = 0
    brands: list[BrandSummaryTile] = Field(default_factory=list)
    recent_alerts: list[AlertNotification] = Field(default_factory=list)


# ---------------------------------------------------------------------------
# Phase 4: Human-in-the-Loop Self-Improvement (Active Learning)
# ---------------------------------------------------------------------------

ReviewStatus = Literal["pending", "accepted", "denied"]
LearningRuleType = Literal[
    "positive_template",
    "positive_keyword",
    "negative_keyword",
    "negative_hash",
]


class PendingReview(BaseModel):
    id: str
    source_id: str
    source_name: str = ""
    brand_id: str
    brand_name: str
    kind: DetectionKind = "logo_screentime"
    value: float = 1.5
    confidence: float = Field(ge=0.0, le=1.0)
    method: str = "orb"
    matched_text: Optional[str] = None
    bbox: list[float] = Field(default_factory=list)
    crop_url: Optional[str] = None
    evidence_url: Optional[str] = None
    status: ReviewStatus = "pending"
    resolved_brand_id: Optional[str] = None
    created_at: str
    resolved_at: Optional[str] = None


class ReviewAcceptRequest(BaseModel):
    brand_id: Optional[str] = None


class BrandLearningRule(BaseModel):
    id: str
    brand_id: str
    brand_name: Optional[str] = None
    rule_type: LearningRuleType
    value: str
    source_review_id: Optional[str] = None
    created_at: str


class BrandLearningStats(BaseModel):
    brand_id: str
    brand_name: str
    pending: int = 0
    accepted: int = 0
    denied: int = 0
    templates_count: int = 0
    positive_keywords_count: int = 0
    negative_rules_count: int = 0


class LearningSummary(BaseModel):
    pending_count: int = 0
    accepted_count: int = 0
    denied_count: int = 0
    accuracy_pct: Optional[float] = None
    templates_learned: int = 0
    positive_keywords_learned: int = 0
    negative_rules_learned: int = 0
    per_brand: list[BrandLearningStats] = Field(default_factory=list)
