import type { BrandProgress, DetectionKind, PendingReview } from "../types/contracts";
import type { Deal, Deliverable, KpiKind, Partner, ReviewItem, Tier } from "./types";
import { isKpi } from "../lib/kpi";
import { PARTNERS } from "./mock";

export const publicDemo = location.hostname === "demo.sponsurf.ro";

export async function request<T>(url: string, method = "GET", data?: unknown, signal?: AbortSignal): Promise<T> {
  const res = await fetch(url, {
    method, signal,
    ...(data === undefined ? {} : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) }),
  });
  if (!res.ok) {
    const error = await res.json().catch(() => null);
    const message = typeof error?.detail === "string" ? error.detail : error?.detail?.[0]?.msg;
    throw new Error(message || "Request failed (" + res.status + ")");
  }
  return res.status === 204 ? undefined as T : res.json();
}

export type LiveBrand = BrandProgress & {
  nibiru?: Pick<Partner, "category" | "contact" | "since"> & { deals: Deal[] } | null;
};

export const metrics: Record<KpiKind, DetectionKind> = {
  stand_visitors: "stand_people", logo_screentime: "logo_screentime",
  social_mentions: "social_mention", shoutouts: "audio_shoutout",
};
const kinds: Record<DetectionKind, KpiKind> = {
  stand_people: "stand_visitors", logo_screentime: "logo_screentime",
  social_mention: "social_mentions", audio_shoutout: "shoutouts",
};
const methods = { stand_visitors: "camera", logo_screentime: "camera", social_mentions: "social_scan", shoutouts: "audio" } as const;

export function measured(brand: BrandProgress, kind: KpiKind) {
  const kpi = brand.kpi_breakdown;
  return {
    stand_visitors: kpi?.stand_visitors.counted_visitors ?? brand.stand_people_count,
    logo_screentime: kpi?.logo_screentime.total_sec ?? brand.logo_screentime_sec,
    social_mentions: kpi?.social_mentions.total_mentions ?? brand.social_mentions,
    shoutouts: kpi?.audio_shoutouts?.total_shoutouts ?? brand.audio_shoutouts,
  }[kind];
}

export function asPartner(b: LiveBrand): Partner {
  const artwork = PARTNERS.find(p => p.name.toLowerCase() === b.name.toLowerCase());
  return {
    id: b.id, name: b.name, color: artwork?.color ?? "#5B2EFF", artworkId: artwork?.id, logo: b.logo_url,
    initials: b.name.split(/\s+/).map(w => w[0]).join("").slice(0, 2).toUpperCase(),
    category: b.nibiru?.category || "Partner", since: b.nibiru?.since ?? 2026,
    contact: b.nibiru?.contact ?? { name: "—", role: "", email: "" },
  };
}

export function asDeals(b: LiveBrand): Deal[] {
  const tier = (["platinum", "gold", "silver", "bronze"].includes(b.tier.toLowerCase()) ? b.tier.toLowerCase() : "bronze") as Tier;
  const obligations = b.obligations.map((ob): Deliverable => ({
    id: ob.id, kind: kinds[ob.metric_kind], scope: "season", label: ob.label,
    current: ob.current_value, target: ob.target_value, unit: ob.metric_kind === "logo_screentime" ? "s" : ob.unit,
    measuredBy: methods[kinds[ob.metric_kind]], health: b.health,
  }));
  const fallback: Deal = {
    id: b.id, partnerId: b.id, season: 2026, title: b.name + " contract", tier, fee: 0, inKind: 0,
    status: b.health === "completed" ? "completed" : "active", exclusivity: null, events: "season",
    deliverables: obligations, payments: [], activity: [], documents: [], owner: "", makeGood: "",
  };
  if (!b.nibiru) return [{ ...fallback, health: b.health }];
  const primary = primaryDeal(b.nibiru.deals);
  return b.nibiru.deals.map(d => {
    const active = d.id === primary?.id;
    const available = [...obligations];
    return { ...d, partnerId: b.id, tier: active ? tier : d.tier, health: active ? b.health : undefined,
      deliverables: d.deliverables.map(x => {
        if (!isKpi(x.kind)) return x;
        const index = active ? available.findIndex(ob => ob.kind === x.kind && ob.label === x.label) : -1;
        const ob = index < 0 ? undefined : available.splice(index, 1)[0];
        return { ...x, target: ob?.target ?? x.target, current: ob?.current ?? 0, health: ob?.health };
      }),
    };
  });
}

// The existing Pilot API measures one contract per brand. Keep pipeline terms
// without letting a future proposal overwrite an active contract's obligations.
export function primaryDeal(deals: Deal[]) {
  return deals.find(d => d.status === "active") ?? deals.find(d => d.status === "signed")
    ?? deals.find(d => d.status === "completed") ?? deals.find(d => d.status !== "lost");
}

export function brandPayload(partner: Partner, deals: Deal[]) {
  const primary = primaryDeal(deals);
  return {
    name: partner.name, tier: primary?.tier ?? deals[0]?.tier ?? "partner",
    obligations: (primary?.deliverables ?? []).flatMap(x => isKpi(x.kind) ? [{
      metric_kind: metrics[x.kind], label: x.label, unit: x.unit, target_value: x.target,
    }] : []),
    nibiru: {
      category: partner.category, since: partner.since, contact: partner.contact,
      deals: deals.map(d => ({ ...d, partnerId: undefined, health: undefined,
        deliverables: d.deliverables.map(x => ({ ...x, current: isKpi(x.kind) ? 0 : x.current, health: undefined })),
      })),
    },
  };
}

export function asReview(r: PendingReview): ReviewItem {
  return { id: r.id, cameraId: r.source_id, guessPartnerId: r.brand_id, confidence: r.confidence,
    kind: kinds[r.kind], at: new Date(r.created_at).toLocaleString(), hue: 0, detection: r };
}
