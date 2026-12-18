// Domain model for the SponSURF prototype (NIBIRU, Costinești).
//
// How a deal is built:
//   Partner (a brand)  ──<  Deal (one per season: tier, fee, term, status)
//   Deal ──< Deliverable (what the brand gets: a stand, screentime, shoutouts…)
//   Deliverable.scope  = the whole season OR one festival/event inside it
//   Deliverable.assetId = the bookable thing at the venue (from Inventory)
// So a season-long "umbrella" deal can carry extra festival-specific packages,
// and an event-only deal is just a deal whose deliverables all point at one event.

export type Id = string;

export type KpiKind = "stand_visitors" | "logo_screentime" | "shoutouts" | "social_mentions";
export type DeliverableKind =
  | KpiKind
  | "naming_rights"
  | "pouring_rights"
  | "hospitality"
  | "sampling";

export type DealStatus = "lead" | "proposal" | "negotiation" | "signed" | "active" | "completed" | "lost";

export type Tier = "platinum" | "gold" | "silver" | "bronze";

export interface Zone {
  id: Id;
  name: string;
  kind: "stage" | "promenade" | "arena" | "food" | "beach" | "entrance";
  capacity: number;
}

export interface FestivalEvent {
  id: Id;
  name: string;
  short: string;
  start: string; // ISO date
  end: string;
  zones: Id[];
  color: string;
  expected: number; // expected visitors per day
  genre: string;
}

export interface Asset {
  id: Id;
  name: string;
  kind: "stand" | "led_screen" | "banner" | "naming" | "mc_slot" | "social" | "hospitality" | "pouring";
  zoneId: Id;
  detail: string;
  rate: number; // rate-card price for the whole season, EUR
  measuredBy: "camera" | "livestream" | "audio" | "social_scan" | "manual";
}

export interface Partner {
  artworkId?: string;
  logo?: string | null;
  id: Id;
  name: string;
  category: string;
  color: string;
  initials: string;
  contact: { name: string; role: string; email: string };
  since: number;
}

export interface Deliverable {
  health?: import("../types/contracts").BrandHealth;
  id: Id;
  kind: DeliverableKind;
  label: string;
  assetId?: Id;
  scope: "season" | Id; // "season" or an event id
  target: number;
  current: number;
  unit: string;
  measuredBy: Asset["measuredBy"];
}

export interface Payment {
  id: Id;
  label: string;
  due: string;
  amount: number;
  paid: boolean;
}

export interface ActivityItem {
  at: string;
  who: string;
  text: string;
}

export interface Deal {
  health?: import("../types/contracts").BrandHealth;
  id: Id;
  partnerId: Id;
  season: number;
  title: string;
  tier: Tier;
  status: DealStatus;
  fee: number;
  inKind: number;
  exclusivity: string | null;
  events: "season" | Id[];
  deliverables: Deliverable[];
  payments: Payment[];
  makeGood: string;
  owner: string;
  activity: ActivityItem[];
  documents: { name: string; size: string; at: string }[];
  probability?: number;
}

export interface Camera {
  id: Id;
  name: string;
  zoneId: Id;
  assetId?: Id;
  live: boolean;
  kind: "cctv" | "webcam" | "livestream";
}

export interface ReviewItem {
  detection?: import("../types/contracts").PendingReview;
  id: Id;
  cameraId: Id;
  guessPartnerId: Id;
  confidence: number;
  kind: KpiKind;
  at: string;
  hue: number;
}

export interface Alert {
  id: Id;
  dealId: Id;
  deliverableId: Id;
  severity: "warning" | "critical";
  fix: string;
}

export interface PackageTemplate {
  id: Id;
  name: string;
  tier: Tier;
  fromPrice: number;
  description: string;
  items: Omit<Deliverable, "id" | "current" | "scope">[];
}
