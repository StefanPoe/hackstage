import { ASSETS, DEMO_TODAY, EVENTS, SEASON, ZONES } from "../data/mock";
import type { Deal, Deliverable, DeliverableKind, FestivalEvent, Id, KpiKind } from "../data/types";
import { getPrefs, numLocale, toShown } from "./prefs";

const DAY = 86400000;
const d = (iso: string) => new Date(iso + "T00:00:00Z").getTime();
export const daysBetween = (a: string, b: string) => Math.round((d(b) - d(a)) / DAY) + 1;

export const SEASON_DAYS = daysBetween(SEASON.start, SEASON.end);
export const SEASON_DAY = daysBetween(SEASON.start, DEMO_TODAY);

export const eventById = (id: Id) => EVENTS.find((e) => e.id === id);
export const assetById = (id?: Id) => ASSETS.find((a) => a.id === id);
export const zoneById = (id?: Id) => ZONES.find((z) => z.id === id);

export type Scope = "season" | Id;

export function windowOf(scope: Scope) {
  if (scope === "season") return { start: SEASON.start, end: SEASON.end };
  const e = eventById(scope)!;
  return { start: e.start, end: e.end };
}

/** Share of a scope's time window that has passed on the demo date (0..1). */
export function elapsed(scope: Scope) {
  const w = windowOf(scope);
  if (d(DEMO_TODAY) < d(w.start)) return 0;
  if (d(DEMO_TODAY) > d(w.end)) return 1;
  return daysBetween(w.start, DEMO_TODAY) / daysBetween(w.start, w.end);
}

export function eventState(e: FestivalEvent): "past" | "live" | "upcoming" {
  if (d(DEMO_TODAY) > d(e.end)) return "past";
  if (d(DEMO_TODAY) < d(e.start)) return "upcoming";
  return "live";
}

export type PaceStatus = "met" | "on_pace" | "slipping" | "behind" | "missed" | "upcoming";

export const PACE_LABEL: Record<PaceStatus, string> = {
  met: "Met", on_pace: "On pace", slipping: "Slipping", behind: "Behind", missed: "Missed", upcoming: "Not started",
};

export const PACE_STYLE: Record<PaceStatus, { fg: string; bg: string; bar: string }> = {
  met: { fg: "text-success", bg: "bg-success/12", bar: "bg-success" },
  on_pace: { fg: "text-success", bg: "bg-success/12", bar: "bg-success" },
  slipping: { fg: "text-warning", bg: "bg-warning/14", bar: "bg-warning" },
  behind: { fg: "text-danger", bg: "bg-danger/12", bar: "bg-danger" },
  missed: { fg: "text-danger", bg: "bg-danger/12", bar: "bg-danger" },
  upcoming: { fg: "text-muted", bg: "bg-ink/[0.06]", bar: "bg-muted" },
};

export function expectedNow(x: Deliverable) {
  return x.target * elapsed(x.scope);
}

/** Pace = delivered so far vs. what should be delivered by now. */
export const livePace = { on_track: "on_pace", completed: "met", at_risk: "slipping", behind: "behind" } as const;

export function pace(x: Deliverable): PaceStatus {
  if (x.current >= x.target) return "met";
  if (x.health) return livePace[x.health];
  const f = elapsed(x.scope);
  if (f === 0) return "upcoming";
  if (f >= 1) return "missed";
  const ratio = x.current / expectedNow(x);
  if (ratio >= 0.95) return "on_pace";
  if (ratio >= 0.7) return "slipping";
  return "behind";
}

export const isGood = (s: PaceStatus) => s === "met" || s === "on_pace";
export const isBad = (s: PaceStatus) => s === "behind" || s === "missed" || s === "slipping";

export const KPI_KINDS: KpiKind[] = ["stand_visitors", "logo_screentime", "shoutouts", "social_mentions"];
export const isKpi = (k: DeliverableKind): k is KpiKind => (KPI_KINDS as string[]).includes(k);

export const KIND_LABEL: Record<DeliverableKind, string> = {
  stand_visitors: "Stand visitors",
  logo_screentime: "Logo on camera",
  shoutouts: "Stage shoutouts",
  social_mentions: "Social posts",
  naming_rights: "Naming rights",
  pouring_rights: "Pouring rights",
  hospitality: "Hospitality",
  sampling: "Sampling",
};

export const MEASURE_LABEL: Record<string, string> = {
  camera: "Counted by venue camera",
  livestream: "Counted on the livestream",
  audio: "Heard in stage audio",
  social_scan: "Found by social scan",
  manual: "Confirmed by the team",
};

/** Deliverables of a deal that fall inside a scope (season view shows all). */
export function inScope(x: Deliverable, scope: Scope) {
  return scope === "season" ? true : x.scope === scope;
}

export const activeDeals = (deals: Deal[], season = SEASON.year) =>
  deals.filter((x) => x.season === season && (x.status === "active" || x.status === "completed"));

export function dealHealth(deal: Deal, scope: Scope = "season") {
  const items = deal.deliverables.filter((x) => isKpi(x.kind) && inScope(x, scope) && elapsed(x.scope) > 0);
  const good = items.filter((x) => isGood(pace(x))).length;
  const bad = items.filter((x) => pace(x) === "behind" || pace(x) === "missed").length;
  const slipping = items.filter((x) => pace(x) === "slipping").length;
  const status: PaceStatus = items.length === 0 ? "upcoming" : bad > 0 ? "behind" : slipping > 0 ? "slipping" : "on_pace";
  return { items, good, total: items.length, status: deal.health ? livePace[deal.health] : status };
}

export function fixFor(x: Deliverable, partnerName: string) {
  const a = assetById(x.assetId);
  const where = a ? zoneById(a.zoneId)?.name : "the venue";
  switch (x.kind) {
    case "stand_visitors": return `Announce a ${partnerName} activation from the stage nearest ${where}, or move a DJ set to the stand.`;
    case "logo_screentime": return `Add ${partnerName} to more LED rotations tonight, or point a second camera at ${a?.name ?? "the banner"}.`;
    case "shoutouts": return `Add ${partnerName} to tonight's MC script for ${where}.`;
    case "social_mentions": return `Schedule a tagged ${partnerName} post on NIBIRU social today.`;
    default: return `Check ${x.label} with the ops desk.`;
  }
}

export interface AlertRow { deal: Deal; item: Deliverable; status: PaceStatus; gap: number }

export function alertsFor(deals: Deal[]): AlertRow[] {
  const rows: AlertRow[] = [];
  for (const deal of activeDeals(deals)) {
    for (const item of deal.deliverables) {
      if (!isKpi(item.kind)) continue;
      const s = pace(item);
      if (s === "behind" || s === "slipping" || (s === "missed" && deal.status === "active")) {
        const exp = s === "missed" ? item.target : expectedNow(item);
        rows.push({ deal, item, status: s, gap: 1 - item.current / exp });
      }
    }
  }
  return rows.sort((a, b) => b.gap - a.gap);
}

/** Which deal (if any) has booked an asset for a given event (season deals book every event). */
export function bookingOf(deals: Deal[], assetId: Id, eventId: Id | "season") {
  for (const deal of deals) {
    if (deal.status === "lost" || deal.status === "lead") continue;
    for (const x of deal.deliverables) {
      if (x.assetId !== assetId) continue;
      if (x.scope === "season" || eventId === "season" || x.scope === eventId) return deal;
    }
  }
  return null;
}

// ---------- formatting ----------
export const fmtNum = (n: number) => Math.round(n).toLocaleString(numLocale());
/** Puts the currency mark on a formatted number: €350k, RON 350k (English) or 350k lei (Romanian). */
function withCurrency(num: string) {
  const { currency, lang } = getPrefs();
  if (currency === "EUR") return `€${num}`;
  return lang === "ro" ? `${num} lei` : `RON ${num}`;
}
/** Short money: €420k, €1.40M. Input is always EUR; shown in the chosen currency. */
export const fmtEur = (eur: number) => {
  const n = toShown(eur);
  const dec = (x: number) => x.toFixed(2).replace(".", getPrefs().lang === "ro" ? "," : ".");
  return withCurrency(n >= 1000000 ? `${dec(n / 1000000)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : `${Math.round(n)}`);
};
/** Full money: €12,000. */
export const fmtEurFull = (eur: number) => withCurrency(Math.round(toShown(eur)).toLocaleString(numLocale()));
export function fmtValue(v: number, unit: string) {
  if (unit === "s") {
    if (v >= 3600) {
      const totalMin = Math.round(v / 60);
      return `${Math.floor(totalMin / 60)} h ${totalMin % 60} min`;
    }
    if (v >= 120) return `${Math.round(v / 60)} min`;
    return `${Math.round(v)} s`;
  }
  if (unit === "in place") return v >= 1 ? "In place" : "Not yet";
  return fmtNum(v);
}
export function fmtDate(iso: string) {
  return new Date(iso + "T00:00:00Z").toLocaleDateString(getPrefs().lang === "ro" ? "ro-RO" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}
export function fmtRange(a: string, b: string) {
  return a === b ? fmtDate(a) : `${fmtDate(a)} – ${fmtDate(b)}`;
}
export const pct = (a: number, b: number) => (b <= 0 ? 0 : Math.min(100, (a / b) * 100));

/** "12% discount" / "8% above rate card" / "At rate card". */
export function vsRateCard(fee: number, rate: number) {
  if (rate <= 0 || fee <= 0) return "";
  const d = Math.round(((rate - fee) / rate) * 100);
  return d > 0 ? `${d}% discount` : d < 0 ? `${-d}% above rate card` : "At rate card";
}

/** Booking one festival costs this share of the asset's season price. */
export const FESTIVAL_RATE = 0.3;
