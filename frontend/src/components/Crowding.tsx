// Current stand occupancy from camera telemetry, with simulated values on an empty database,
// shared by the Live page and the partner Cameras tab, plus the small radial gauge.
import { useEffect, useState } from "react";
import { useStore } from "../data/store";
import { isRemoteLiveStream } from "./RemoteStreamPreview";
import { ASSETS } from "../data/mock";
import { ACTIVATIONS } from "../data/promenade";
import type { Deal } from "../data/types";
import { activeDeals, zoneById } from "../lib/kpi";

/** One stand or partner pitch, with how full it is right now. */
export interface StandRow { id: string; name: string; code?: string; area: string; partnerId?: string; capacity: number; people: number; trend: number }

/** Crowding level from how full a stand is (people now ÷ comfortable capacity). */
export function level(pct: number) {
  if (pct >= 80) return { label: "Packed", color: "var(--ss-danger)" };
  if (pct >= 45) return { label: "Busy", color: "var(--ss-warning)" };
  return { label: "Quiet", color: "var(--ss-success)" };
}

/** A small number from a text, so each stand gets its own steady demo values. */
const seed = (t: string) => [...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
/** How full a stand usually is at this hour (0.1 to 1.0 of its capacity), different per stand. */
const typical = (id: string) => 0.1 + ((seed(id + "now") >>> 3) % 91) / 100;

function initial(deals: Deal[]): StandRow[] {
  const owners = (assetId: string) => activeDeals(deals).find((d) => d.deliverables.some((x) => x.assetId === assetId && x.scope === "season"));
  // Every stand: the venue stands plus the partner pitches on the Promenade (both are stand assets).
  return ASSETS.filter((a) => a.kind === "stand").map((a) => {
    const pitch = ACTIVATIONS.find((x) => x.id === a.id);
    const capacity = 40 + (seed(a.id) % 9) * 10;
    return {
      id: a.id, name: pitch?.name ?? a.name, code: pitch?.code, area: pitch ? "Promenada" : zoneById(a.zoneId)?.name ?? "",
      partnerId: pitch?.partnerId ?? owners(a.id)?.partnerId, capacity, people: Math.round(capacity * typical(a.id)), trend: 0,
    };
  });
}

/** Only demo stands have configured capacities. */
export function useStandCrowding(deals: Deal[]) {
  const { live, demo } = useStore();
  const feeds = live.readings.filter(s => s.role === "stand");
  const simulate = demo && !feeds.length && !live.snapshot?.sources.some(s => s.role !== "stage" && isRemoteLiveStream(s));
  const [stands, setStands] = useState<StandRow[]>(() => initial(deals));
  useEffect(() => {
    if (!simulate) return;
    let tick = 0;
    const t = window.setInterval(() => {
      tick++;
      setStands((rows) => rows.map((r) => {
        // Pull gently towards the stand's usual level, plus a little noise.
        const target = r.capacity * typical(r.id);
        const noise = ((seed(r.id + "t" + tick) % 7) - 3) * Math.max(1, Math.round(r.capacity / 50));
        const people = Math.max(0, Math.min(Math.round(r.capacity * 1.1), Math.round(r.people + (target - r.people) * 0.15 + noise)));
        return { ...r, people, trend: Math.sign(people - r.people) };
      }));
    }, 3000);
    return () => window.clearInterval(t);
  }, [simulate]);
  if (simulate) return stands;
  // No capacity is configured for remote cameras. Show the measured count alone.
  return feeds.filter(s => s.connected).map((s): StandRow => ({
    id: s.source_id, name: s.source_name ?? s.source_id, area: s.source_name ?? "Stand",
    partnerId: s.brand_id ?? undefined, people: s.inside_perimeter, capacity: 0, trend: s.trend ?? 0,
  }));
}

/** All of one brand's stands added together. */
export function brandCrowd(stands: StandRow[], partnerId: string) {
  const mine = stands.filter((r) => r.partnerId === partnerId);
  const people = mine.reduce((n, r) => n + r.people, 0);
  const capacity = mine.reduce((n, r) => n + r.capacity, 0);
  return { stands: mine, people, capacity, trend: mine.reduce((n, r) => n + r.trend, 0), pct: capacity ? Math.round((people / capacity) * 100) : 0 };
}

/** A small ring that fills up with how full a stand is. */
export function Gauge({ pct, size = 40 }: { pct: number; size?: number }) {
  const lv = level(pct);
  const r = 15;
  const c = 2 * Math.PI * r;
  const fill = Math.min(100, pct) / 100;
  return (
    <span className="relative grid shrink-0 place-items-center" style={{ width: size, height: size }} role="img" aria-label={`${lv.label}, ${pct}%`} title={`${lv.label}, ${pct}%`}>
      <svg viewBox="0 0 40 40" className="absolute inset-0 -rotate-90">
        <circle cx="20" cy="20" r={r} fill="none" stroke="currentColor" strokeOpacity={0.1} strokeWidth={4} />
        <circle cx="20" cy="20" r={r} fill="none" stroke={lv.color} strokeWidth={4} strokeLinecap="round" strokeDasharray={`${c * fill} ${c}`} className="transition-[stroke-dasharray] duration-700" />
      </svg>
      <span className="font-bold tabular-nums" style={{ fontSize: Math.round(size * 0.26) }}>{pct}</span>
    </span>
  );
}
