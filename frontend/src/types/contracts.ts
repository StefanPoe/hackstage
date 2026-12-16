export type SourceType =
  | "cctv"
  | "youtube_live"
  | "social_post"
  | "tiktok"
  | "tagged_post";

export type SourceState = "idle" | "live" | "paused" | "error";
export type CameraRole = "stand" | "stage";

export type DetectionKind =
  | "logo_screentime"
  | "audio_shoutout"
  | "stand_people"
  | "social_mention";

export type BrandHealth = "on_track" | "at_risk" | "behind" | "completed";
export type AlertSeverity = "info" | "warning" | "critical";
export type ChannelPlatform = "instagram" | "youtube" | "tiktok" | "hashtag" | "location";

export interface HealthResponse {
  status: "ok";
  service: string;
  phase: string;
  timestamp: string;
  modules: Record<string, string>;
}

export type PerimeterPoint = [number, number];
export type AllowedMinDwellSec = 5 | 15 | 30;

export const DEFAULT_STAND_PERIMETER: PerimeterPoint[] = [
  [0.15, 0.35],
  [0.85, 0.35],
  [0.85, 0.92],
  [0.15, 0.92],
];

export interface MediaSource {
  id: string;
  name: string;
  description?: string | null;
  source_type: SourceType;
  url?: string | null;
  role?: "stand" | "stage";
  webrtc_url?: string | null;
  mjpeg_url?: string | null;
  brand_id?: string | null;
  brand_name?: string | null;
  state: SourceState;
  fps?: number | null;
  last_checked_at?: string | null;
  perimeter?: PerimeterPoint[];
  min_dwell_sec?: number;
}

export interface TestStreamResponse {
  ok: boolean;
  width: number;
  height: number;
  fps: number;
  preview_jpeg_b64: string | null;
  error: string | null;
}

export interface QuotaStatus {
  used: number;
  max_cameras: number | null;
  can_add: boolean;
}

export type UserRole = "organizer" | "sponsor" | "admin";

export interface AuthUser {
  id: string;
  email: string;
  role: UserRole;
  tenant_id?: string | null;
  brand_id?: string | null;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface LoginResponse {
  access_token: string;
  token_type?: string;
  user: AuthUser;
}

export interface TrackedPersonOverlay {
  track_id: number;
  bbox: [number, number, number, number];
  confidence: number;
  in_perimeter: boolean;
  dwell_sec: number;
  min_dwell_sec: number;
  counted: boolean;
  just_counted: boolean;
  feet_x?: number;
  feet_y?: number;
  state?: "qualified" | "counting" | "outside";
}

export interface DetectionEvent {
  id: string;
  source_id: string;
  brand_id: string;
  brand_name?: string | null;
  kind: DetectionKind;
  value: number;
  confidence: number;
  evidence_url?: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface ContractObligation {
  id: string;
  brand_id: string;
  metric_kind: DetectionKind;
  label: string;
  target_value: number;
  current_value: number;
  unit: string;
}

export interface ContractObligationInput {
  metric_kind: DetectionKind;
  label: string;
  target_value: number;
  unit: string;
}

export interface BrandCreatePayload {
  name: string;
  tier: string;
  keywords: string[];
  obligations: ContractObligationInput[];
  event_start_date?: string | null;
  event_end_date?: string | null;
}

export interface BrandKpiBreakdown {
  logo_screentime: {
    total_sec: number;
    cameras: Array<{
      source_id: string;
      source_name: string;
      screentime_sec: number;
      share_pct: number;
    }>;
  };
  stand_visitors: {
    counted_visitors: number;
    uncounted_passersby: number;
    total_entered: number;
    conversion_pct: number;
    avg_dwell_sec: number;
  };
  social_mentions: {
    total_mentions: number;
    platforms: Array<{
      platform: string;
      total_mentions: number;
    }>;
  };
  audio_shoutouts?: {
    total_shoutouts: number;
    recent_quotes: Array<{
      quote: string;
      source_title: string;
      timestamp_label?: string | null;
      deep_link_url?: string | null;
      confidence?: number;
    }>;
  };
  exposure_formula: {
    logo_points: number;
    stand_points: number;
    social_points: number;
    audio_points: number;
    kpi_score: number;
    completion_pct: number;
    total_score: number;
    formula_text: string;
  };
}

export interface BrandProgress {
  id: string;
  name: string;
  tier: string;
  logo_url?: string | null;
  keywords: string[];
  event_start_date?: string | null;
  event_end_date?: string | null;
  exposure_score: number;
  logo_screentime_sec: number;
  audio_shoutouts: number;
  stand_people_count: number;
  social_mentions: number;
  contract_completion_pct: number;
  health: BrandHealth;
  obligations: ContractObligation[];
  kpi_breakdown?: BrandKpiBreakdown | null;
}

export interface FeedbackEntry {
  id: string;
  brand_id?: string | null;
  brand_name?: string | null;
  source_module: "cv" | "status" | "system";
  category: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface AlertNotification {
  id: string;
  brand_id?: string | null;
  brand_name?: string | null;
  source_module: "cv" | "status" | "system";
  severity: AlertSeverity;
  title: string;
  message: string;
  suggestion?: string | null;
  acknowledged: boolean;
  created_at: string;
}

export interface EventChannel {
  id: string;
  platform: ChannelPlatform;
  identifier: string;
  display_name: string;
  content_types: string[];
  date_from?: string | null;
  date_to?: string | null;
  status: string;
  last_scanned_at?: string | null;
  items_found: number;
  created_at: string;
}

export interface LivestreamTimestamp {
  id: string;
  brand_id: string;
  brand_name?: string | null;
  channel_id?: string | null;
  source_id?: string | null;
  livestream_title: string;
  livestream_url: string;
  deep_link_url?: string | null;
  timestamp_sec: number;
  timestamp_label: string;
  method: string;
  confidence: number;
  created_at: string;
}

export interface SocialCapture {
  id: string;
  brand_id: string;
  brand_name?: string | null;
  channel_id?: string | null;
  platform: string;
  content_type: string;
  author_handle: string;
  post_url?: string | null;
  caption: string;
  hashtag_or_location?: string | null;
  screenshot_url?: string | null;
  confidence: number;
  captured_at: string;
}

export interface BrandMiniDash {
  brand: BrandProgress;
  cctv_sources: MediaSource[];
  all_cctv_sources: MediaSource[];
  assigned_cctv_ids: string[];
  cctv_detections: DetectionEvent[];
  livestream_timestamps: LivestreamTimestamp[];
  social_captures: SocialCapture[];
  recent_alerts: AlertNotification[];
}

export interface BrandSummaryTile {
  id: string;
  name: string;
  tier: string;
  logo_url?: string | null;
  exposure_score: number;
  contract_completion_pct: number;
  health: BrandHealth;
  cctv_hits: number;
  livestream_timestamps_count: number;
  social_captures_count: number;
  open_alerts: number;
}

export interface DashboardSummary {
  phase: string;
  cv_connected: boolean;
  status_connected: boolean;
  active_feeds: number;
  total_sources: number;
  monitored_brands: number;
  monitored_channels: number;
  avg_contract_completion_pct: number | null;
  open_alerts: number;
  pending_reviews_count?: number;
  brands: BrandSummaryTile[];
  recent_alerts: AlertNotification[];
}

export type ReviewStatus = "pending" | "accepted" | "denied";
export type LearningRuleType =
  | "positive_template"
  | "positive_keyword"
  | "negative_keyword"
  | "negative_hash";

export interface PendingReview {
  id: string;
  source_id: string;
  source_name: string;
  brand_id: string;
  brand_name: string;
  kind: DetectionKind;
  value: number;
  confidence: number;
  method: string;
  matched_text?: string | null;
  bbox: number[];
  crop_url?: string | null;
  evidence_url?: string | null;
  status: ReviewStatus;
  resolved_brand_id?: string | null;
  created_at: string;
  resolved_at?: string | null;
}

export interface BrandLearningRule {
  id: string;
  brand_id: string;
  brand_name?: string | null;
  rule_type: LearningRuleType;
  value: string;
  source_review_id?: string | null;
  created_at: string;
}

export interface BrandLearningStats {
  brand_id: string;
  brand_name: string;
  pending: number;
  accepted: number;
  denied: number;
  templates_count: number;
  positive_keywords_count: number;
  negative_rules_count: number;
}

export interface LearningSummary {
  pending_count: number;
  accepted_count: number;
  denied_count: number;
  accuracy_pct: number | null;
  templates_learned: number;
  positive_keywords_learned: number;
  negative_rules_learned: number;
  per_brand: BrandLearningStats[];
}

export interface StreamTelemetry {
  source_id: string;
  role: "stand" | "stage";
  active: boolean;
  connected: boolean;
  frames_analyzed: number;
  last_frame_at?: string | null;
  people_count: number;
  inside_perimeter: number;
  counted_visitors: number;
  avg_dwell_sec: number;
  ocr_texts: string[];
  detections_count: number;
  recent_brands: string[];
}
