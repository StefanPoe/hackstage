export type SourceType =
  | "cctv"
  | "youtube_live"
  | "social_post"
  | "tiktok"
  | "tagged_post";

export type SourceState = "idle" | "live" | "paused" | "error";

export type DetectionKind =
  | "logo_screentime"
  | "audio_shoutout"
  | "stand_people"
  | "social_mention";

export type BrandHealth = "on_track" | "at_risk" | "behind" | "completed";
export type AlertSeverity = "info" | "warning" | "critical";

export interface HealthResponse {
  status: "ok";
  service: string;
  phase: string;
  timestamp: string;
  modules: Record<string, string>;
}

export interface MediaSource {
  id: string;
  name: string;
  source_type: SourceType;
  url?: string | null;
  state: SourceState;
  fps?: number | null;
  last_checked_at?: string | null;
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
}

export interface BrandProgress {
  id: string;
  name: string;
  tier: string;
  logo_url?: string | null;
  keywords: string[];
  exposure_score: number;
  logo_screentime_sec: number;
  audio_shoutouts: number;
  stand_people_count: number;
  social_mentions: number;
  contract_completion_pct: number;
  health: BrandHealth;
  obligations: ContractObligation[];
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

export interface DashboardSummary {
  phase: string;
  cv_connected: boolean;
  status_connected: boolean;
  active_feeds: number | null;
  monitored_brands: number | null;
  avg_contract_completion_pct: number | null;
  open_alerts: number | null;
  recent_alerts: AlertNotification[];
}
