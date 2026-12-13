import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Calendar,
  Check,
  ChevronDown,
  ExternalLink,
  FileDown,
  ImagePlus,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import type {
  BrandCreatePayload,
  BrandHealth,
  BrandKpiBreakdown,
  BrandProgress,
  ContractObligationInput,
  DetectionKind,
} from "../types/contracts";

/* ------------------------------------------------------------------ */
/* constants & helpers                                                 */
/* ------------------------------------------------------------------ */

const KIND_DEFAULTS: Record<DetectionKind, { label: string; unit: string; short: string }> = {
  logo_screentime: { label: "Logo Screentime", unit: "sec", short: "Logo screentime" },
  audio_shoutout: { label: "Audio Shoutouts", unit: "shoutouts", short: "Audio shoutouts" },
  stand_people: { label: "Stand Visitors", unit: "people", short: "Stand people" },
  social_mention: { label: "Social Mentions", unit: "mentions", short: "Social mentions" },
};
const KIND_ORDER: DetectionKind[] = [
  "logo_screentime",
  "audio_shoutout",
  "stand_people",
  "social_mention",
];
const TIERS = ["title", "gold", "silver", "bronze", "partner"];

const HEALTH_STYLE: Record<BrandHealth, { label: string; cls: string; dot: string }> = {
  completed: {
    label: "Completed",
    cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    dot: "bg-emerald-400",
  },
  on_track: {
    label: "On track",
    cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    dot: "bg-emerald-500",
  },
  at_risk: {
    label: "At risk",
    cls: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    dot: "bg-amber-400",
  },
  behind: {
    label: "Behind",
    cls: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    dot: "bg-rose-400",
  },
};

const inputCls =
  "w-full rounded-md border border-white/[0.08] bg-[#141311] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#7F557D] focus:outline-none";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") {
        detail = body.detail;
      } else if (Array.isArray(body.detail)) {
        detail = body.detail
          .map((d: { msg?: string }) => d.msg ?? "invalid input")
          .join("; ");
      }
    } catch {
      /* keep default */
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function pct(current: number, target: number): number {
  if (target <= 0) return 0;
  return Math.max(0, Math.min(100, (current / target) * 100));
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : "Something went wrong";
}

/* ------------------------------------------------------------------ */
/* small presentational pieces                                         */
/* ------------------------------------------------------------------ */

function Panel({
  title,
  icon,
  right,
  children,
  accent = "#7F557D",
}: {
  title: string;
  icon: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  accent?: string;
}) {
  return (
    <section
      className="flex flex-col overflow-hidden rounded-lg border border-white/[0.07] border-t-2 bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
      style={{ borderTopColor: accent }}
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] bg-[#22211F] px-4 py-3">
        <div className="flex items-center gap-2 text-xs font-medium text-zinc-100">
          {icon}
          {title}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

function BrandAvatar({ brand }: { brand: BrandProgress }) {
  if (brand.logo_url) {
    return (
      <img
        src={brand.logo_url}
        alt={`${brand.name} logo`}
        className="h-10 w-10 shrink-0 rounded-md border border-white/[0.07] bg-[#141311] object-contain"
      />
    );
  }
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-white/[0.07] bg-[#141311] font-mono text-sm font-semibold text-zinc-100 tabular-nums">
      {brand.name.slice(0, 1).toUpperCase()}
    </div>
  );
}

export function EventPeriodBadge({
  startDate,
  endDate,
}: {
  startDate?: string | null;
  endDate?: string | null;
}) {
  const hasRange = Boolean(startDate || endDate);
  const label =
    startDate && endDate
      ? `${startDate} → ${endDate}`
      : startDate
        ? `From ${startDate}`
        : endDate
          ? `Until ${endDate}`
          : "24h window";

  return (
    <span
      className={`inline-flex items-center gap-1 rounded border border-white/[0.06] bg-[#141311] px-2 py-1 font-mono text-[11px] tabular-nums ${
        hasRange ? "text-zinc-300" : "text-zinc-500"
      }`}
      title={hasRange ? "Brand event period" : "Default 24h rolling window"}
    >
      <Calendar className="h-3 w-3 shrink-0 text-zinc-400" strokeWidth={1.5} />
      {label}
    </span>
  );
}

export type KpiKey = "logo" | "audio" | "stand" | "social" | "exposure";

export function KpiBreakdownDrawer({
  openKey,
  brand,
}: {
  openKey: KpiKey | null;
  brand: BrandProgress;
}) {
  if (!openKey) return null;
  const bd: BrandKpiBreakdown | null | undefined = brand.kpi_breakdown;

  if (!bd) {
    return (
      <div className="rounded-none border border-white/[0.07] bg-[#141311] px-3 py-2 font-mono text-[11px] text-zinc-500 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
        Detailed KPI breakdown unavailable for this brand yet.
      </div>
    );
  }

  if (openKey === "logo") {
    const cams = bd.logo_screentime.cameras;
    return (
      <div className="space-y-2 rounded-none border border-white/[0.07] bg-[#141311] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
        <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
          <span>Logo Screentime by Camera</span>
          <span className="text-zinc-100 tabular-nums">
            Total {fmtNum(bd.logo_screentime.total_sec)}s
          </span>
        </div>
        {cams.length === 0 ? (
          <div className="font-mono text-[11px] text-zinc-500">
            No camera screentime recorded yet.
          </div>
        ) : (
          <div className="space-y-2">
            {cams.map((cam) => (
              <div key={cam.source_id} className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="truncate text-zinc-200">{cam.source_name}</span>
                  <span className="shrink-0 font-mono text-zinc-400 tabular-nums">
                    {fmtNum(cam.screentime_sec)}s · {cam.share_pct.toFixed(1)}%
                  </span>
                </div>
                <div className="h-1.5 overflow-hidden bg-[#1D1C1A]">
                  <div
                    className="h-full bg-[#726E97]"
                    style={{ width: `${Math.min(100, Math.max(0, cam.share_pct))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (openKey === "audio") {
    const audio = bd.audio_shoutouts;
    const totalShoutouts = audio?.total_shoutouts ?? brand.audio_shoutouts;
    const quotes = audio?.recent_quotes ?? [];
    return (
      <div className="space-y-2 rounded-none border border-white/[0.07] bg-[#141311] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
        <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
          <span>YouTube Spoken Shoutouts</span>
          <span className="text-zinc-100 tabular-nums">
            Total {totalShoutouts}
          </span>
        </div>
        {quotes.length === 0 ? (
          <div className="font-mono text-[11px] text-zinc-500">
            No spoken shoutouts detected yet — scan a YouTube channel or livestream in Channels &amp; Scrapers
          </div>
        ) : (
          <div className="space-y-2">
            {quotes.map((q, idx) => (
              <div
                key={`${q.source_title}-${q.timestamp_label ?? idx}`}
                className="space-y-1.5 border border-white/[0.07] bg-[#1D1C1A] px-2.5 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-[11px] font-medium text-zinc-200">
                      {q.source_title}
                    </span>
                    {typeof q.confidence === "number" && (
                      <span className="shrink-0 font-mono text-[10px] text-[#80D39B] tabular-nums">
                        {Math.round(q.confidence * 100)}%
                      </span>
                    )}
                  </div>
                  {q.deep_link_url ? (
                    <a
                      href={q.deep_link_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 rounded-none bg-[#726E97] px-2 py-0.5 font-mono text-[11px] text-white tabular-nums shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors hover:bg-[#807CA6]"
                    >
                      {q.timestamp_label ?? "Watch"}
                      <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                    </a>
                  ) : q.timestamp_label ? (
                    <span className="shrink-0 border border-white/[0.06] bg-[#141311] px-2 py-0.5 font-mono text-[11px] text-zinc-400 tabular-nums">
                      {q.timestamp_label}
                    </span>
                  ) : null}
                </div>
                <p className="text-[11px] italic text-zinc-300">
                  &ldquo;{q.quote}&rdquo;
                </p>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  if (openKey === "stand") {
    const s = bd.stand_visitors;
    const total = Math.max(0, s.total_entered);
    const countedPct = total > 0 ? Math.min(100, (s.counted_visitors / total) * 100) : 0;
    const uncountedPct = total > 0 ? Math.max(0, 100 - countedPct) : 0;
    return (
      <div className="space-y-2.5 rounded-none border border-white/[0.07] bg-[#141311] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
        <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
          <span>Stand Visitors Statistical Pool</span>
          <span className="text-zinc-100 tabular-nums">
            Avg dwell {fmtNum(s.avg_dwell_sec)}s · {s.conversion_pct.toFixed(1)}% conv.
          </span>
        </div>
        <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
          <div className="border border-white/[0.07] bg-[#1D1C1A] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]">
            <div className="text-zinc-500">Counted attendees</div>
            <div className="mt-0.5 text-sm font-semibold text-[#80D39B] tabular-nums">
              {s.counted_visitors}
            </div>
          </div>
          <div className="border border-white/[0.07] bg-[#1D1C1A] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]">
            <div className="text-zinc-500">Passersby (not counted)</div>
            <div className="mt-0.5 text-sm font-semibold text-zinc-300 tabular-nums">
              {s.uncounted_passersby}
            </div>
          </div>
          <div className="border border-white/[0.07] bg-[#1D1C1A] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]">
            <div className="text-zinc-500">Total perimeter pool</div>
            <div className="mt-0.5 text-sm font-semibold text-zinc-100 tabular-nums">
              {s.total_entered}
            </div>
          </div>
        </div>
        <div className="space-y-1">
          <div className="flex h-2 w-full overflow-hidden bg-[#1D1C1A]">
            <div className="h-full bg-[#80D39B]" style={{ width: `${countedPct}%` }} />
            <div className="h-full bg-slate-500" style={{ width: `${uncountedPct}%` }} />
          </div>
          <div className="flex justify-between font-mono text-[10px] text-zinc-500 tabular-nums">
            <span className="text-[#80D39B]">Counted ({countedPct.toFixed(0)}%)</span>
            <span className="text-slate-400">Walked through ({uncountedPct.toFixed(0)}%)</span>
          </div>
        </div>
      </div>
    );
  }

  if (openKey === "social") {
    const platforms = bd.social_mentions.platforms;
    return (
      <div className="space-y-2 rounded-none border border-white/[0.07] bg-[#141311] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
        <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
          <span>Social Mentions by Platform</span>
          <span className="text-zinc-100 tabular-nums">
            Total {bd.social_mentions.total_mentions}
          </span>
        </div>
        {platforms.length === 0 ? (
          <div className="font-mono text-[11px] text-zinc-500">
            No social platform mentions recorded yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            {platforms.map((p) => (
              <div
                key={p.platform}
                className="flex items-center justify-between border border-white/[0.07] bg-[#1D1C1A] px-2.5 py-1.5 font-mono text-[11px] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]"
              >
                <span className="capitalize text-zinc-300">{p.platform}</span>
                <span className="font-semibold text-zinc-100 tabular-nums">
                  {p.total_mentions}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    );
  }

  const f = bd.exposure_formula;
  return (
    <div className="space-y-2.5 rounded-none border border-white/[0.07] bg-[#141311] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.03)]">
      <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
        <span>Exposure Score Formula</span>
        <span className="text-zinc-100 tabular-nums">Total {fmtNum(f.total_score)} / 100</span>
      </div>
      <div className="grid grid-cols-2 gap-2 font-mono text-[11px] sm:grid-cols-4">
        <div className="border border-white/[0.07] bg-[#1D1C1A] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]">
          <div className="text-zinc-500">Logo</div>
          <div className="mt-0.5 font-semibold text-zinc-100 tabular-nums">
            {fmtNum(f.logo_points)} <span className="text-zinc-500">/35</span>
          </div>
        </div>
        <div className="border border-white/[0.07] bg-[#1D1C1A] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]">
          <div className="text-zinc-500">Stand Dwell &amp; Pool</div>
          <div className="mt-0.5 font-semibold text-zinc-100 tabular-nums">
            {fmtNum(f.stand_points)} <span className="text-zinc-500">/35</span>
          </div>
        </div>
        <div className="border border-white/[0.07] bg-[#1D1C1A] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]">
          <div className="text-zinc-500">Social Platforms</div>
          <div className="mt-0.5 font-semibold text-zinc-100 tabular-nums">
            {fmtNum(f.social_points)} <span className="text-zinc-500">/25</span>
          </div>
        </div>
        <div className="border border-white/[0.07] bg-[#1D1C1A] px-2.5 py-1.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]">
          <div className="text-zinc-500">Audio</div>
          <div className="mt-0.5 font-semibold text-zinc-100 tabular-nums">
            {fmtNum(f.audio_points)} <span className="text-zinc-500">/5</span>
          </div>
        </div>
      </div>
      <div className="border-t border-white/[0.06] pt-2 font-mono text-[11px] text-zinc-400">
        {f.formula_text}
      </div>
    </div>
  );
}

function ExpandableMetric({
  label,
  value,
  open,
  onToggle,
}: {
  label: string;
  value: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className={`rounded border px-3 py-2 text-left transition-colors ${
        open
          ? "border-[#7F557D]/80 bg-[#22211F] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
          : "border-white/[0.06] bg-[#141311] hover:border-white/[0.14] hover:bg-[#191816]"
      }`}
    >
      <div className="flex items-center justify-between gap-1 font-mono text-[11px] text-zinc-500">
        <span className="truncate">{label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 shrink-0 text-zinc-400 transition-transform ${
            open ? "rotate-180 text-zinc-100" : ""
          }`}
          strokeWidth={1.5}
        />
      </div>
      <div className="mt-1 font-mono text-sm font-semibold text-zinc-100 tabular-nums">{value}</div>
    </button>
  );
}

function BrandCard({
  brand,
  onEdit,
  onDelete,
}: {
  brand: BrandProgress;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [openKpi, setOpenKpi] = useState<KpiKey | null>(null);
  const health = HEALTH_STYLE[brand.health];

  function toggleKpi(key: KpiKey) {
    setOpenKpi((prev) => (prev === key ? null : key));
  }

  return (
    <article className="flex flex-col overflow-hidden rounded-lg border border-white/[0.07] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-colors hover:border-white/[0.14]">
      <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] bg-[#22211F] px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <BrandAvatar brand={brand} />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-zinc-100">{brand.name}</div>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <span className="rounded border border-white/[0.06] bg-[#141311] px-2 py-1 font-mono text-[11px] text-zinc-400 tabular-nums">
                {brand.tier}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[11px] tabular-nums ${health.cls}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${health.dot}`} />
                {health.label}
              </span>
              <EventPeriodBadge
                startDate={brand.event_start_date}
                endDate={brand.event_end_date}
              />
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => toggleKpi("exposure")}
          aria-expanded={openKpi === "exposure"}
          className={`shrink-0 rounded border px-2.5 py-1.5 text-right transition-colors ${
            openKpi === "exposure"
              ? "border-[#7F557D]/80 bg-[#141311]"
              : "border-transparent hover:border-white/[0.08] hover:bg-[#141311]"
          }`}
          title="View exposure score formula breakdown"
        >
          <div className="flex items-center justify-end gap-1 font-mono text-[11px] text-zinc-500">
            <span>Exposure</span>
            <ChevronDown
              className={`h-3.5 w-3.5 text-zinc-400 transition-transform ${
                openKpi === "exposure" ? "rotate-180 text-zinc-100" : ""
              }`}
              strokeWidth={1.5}
            />
          </div>
          <div className="font-mono text-2xl font-semibold leading-none text-zinc-100 tabular-nums">
            {Math.round(brand.exposure_score)}
          </div>
        </button>
      </div>

      <div className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <ExpandableMetric
            label="Logo Screentime"
            value={`${fmtNum(brand.logo_screentime_sec)}s`}
            open={openKpi === "logo"}
            onToggle={() => toggleKpi("logo")}
          />
          <ExpandableMetric
            label="Shoutouts"
            value={String(brand.audio_shoutouts)}
            open={openKpi === "audio"}
            onToggle={() => toggleKpi("audio")}
          />
          <ExpandableMetric
            label="Stand Visitors"
            value={String(brand.stand_people_count)}
            open={openKpi === "stand"}
            onToggle={() => toggleKpi("stand")}
          />
          <ExpandableMetric
            label="Social Mentions"
            value={String(brand.social_mentions)}
            open={openKpi === "social"}
            onToggle={() => toggleKpi("social")}
          />
        </div>

        <KpiBreakdownDrawer openKey={openKpi} brand={brand} />

        <div>
          <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-zinc-400">
            <span>Contract completion</span>
            <span className="text-zinc-100 tabular-nums">{fmtNum(brand.contract_completion_pct)}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[#141311]">
            <div
              className="h-full rounded-full bg-[#7F557D] transition-colors"
              style={{ width: `${brand.contract_completion_pct}%` }}
            />
          </div>
        </div>

        {brand.obligations.length === 0 ? (
          <p className="rounded border border-dashed border-white/[0.08] px-3 py-2 text-[11px] text-zinc-500">
            No contract obligations set. Edit this brand to add deliverables.
          </p>
        ) : (
          <ul className="space-y-2">
            {brand.obligations.map((o) => (
              <li key={o.id}>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-100">{o.label}</span>
                  <span className="font-mono text-zinc-400 tabular-nums">
                    {fmtNum(o.current_value)} / {fmtNum(o.target_value)} {o.unit}
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#141311]">
                  <div
                    className="h-full rounded-full bg-[#726E97] transition-colors"
                    style={{ width: `${pct(o.current_value, o.target_value)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}

        {brand.keywords.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {brand.keywords.map((k) => (
              <span
                key={k}
                className="rounded border border-white/[0.06] bg-[#141311] px-2 py-1 font-mono text-[11px] text-zinc-400 tabular-nums"
              >
                {k}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-auto flex items-center justify-end gap-2 border-t border-white/[0.06] bg-[#141311] px-4 py-2">
        {confirming ? (
          <>
            <span className="mr-auto text-[11px] text-zinc-400">Delete {brand.name} and its data?</span>
            <button
              type="button"
              onClick={onDelete}
              className="rounded-none border border-rose-500/40 bg-rose-500/15 px-3 py-1 font-mono text-[11px] text-rose-300 transition-colors hover:bg-rose-500/25"
            >
              Confirm
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded-none border border-white/[0.1] bg-[#242320] px-3 py-1 font-mono text-[11px] text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <div className="mr-auto flex items-center gap-1.5">
              <span className="font-mono text-[11px] text-zinc-500">Report:</span>
              <a
                href={`/api/status/brands/${brand.id}/report.pdf`}
                download
                className="inline-flex items-center gap-1 rounded-none border border-white/[0.1] bg-[#242320] px-2.5 py-1 font-mono text-[11px] text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
              >
                <FileDown className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
                PDF
              </a>
              <a
                href={`/api/status/brands/${brand.id}/report.csv`}
                download
                className="inline-flex items-center gap-1 rounded-none border border-white/[0.1] bg-[#242320] px-2.5 py-1 font-mono text-[11px] text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
              >
                <FileDown className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
                CSV
              </a>
            </div>
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex items-center gap-1 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-1 font-mono text-[11px] text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
            >
              <Pencil className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
              Edit
            </button>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="inline-flex items-center gap-1 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-1 font-mono text-[11px] text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
            >
              <Trash2 className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
              Delete
            </button>
          </>
        )}
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Add / Edit brand modal                                              */
/* ------------------------------------------------------------------ */

interface ObligationDraft {
  kind: DetectionKind;
  enabled: boolean;
  label: string;
  target: string;
  unit: string;
}

function draftsFor(brand: BrandProgress | null): ObligationDraft[] {
  return KIND_ORDER.map((kind) => {
    const existing = brand?.obligations.find((o) => o.metric_kind === kind);
    return {
      kind,
      enabled: Boolean(existing),
      label: existing?.label ?? KIND_DEFAULTS[kind].label,
      target: existing ? String(existing.target_value) : "",
      unit: existing?.unit ?? KIND_DEFAULTS[kind].unit,
    };
  });
}

function BrandModal({
  brand,
  onClose,
  onSaved,
}: {
  brand: BrandProgress | null;
  onClose: () => void;
  onSaved: (saved: BrandProgress) => void;
}) {
  const [name, setName] = useState(brand?.name ?? "");
  const [tier, setTier] = useState(brand?.tier ?? "partner");
  const [keywords, setKeywords] = useState(brand?.keywords.join(", ") ?? "");
  const [startDate, setStartDate] = useState(brand?.event_start_date ?? "");
  const [endDate, setEndDate] = useState(brand?.event_end_date ?? "");
  const [drafts, setDrafts] = useState<ObligationDraft[]>(() => draftsFor(brand));
  const [logo, setLogo] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(brand?.logo_url ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!logo) return;
    const url = URL.createObjectURL(logo);
    setLogoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logo]);

  function patchDraft(kind: DetectionKind, patch: Partial<ObligationDraft>) {
    setDrafts((prev) => prev.map((d) => (d.kind === kind ? { ...d, ...patch } : d)));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Brand name is required.");
      return;
    }
    if (startDate && endDate && startDate > endDate) {
      setError("Event start date must be on or before end date.");
      return;
    }
    const obligations: ContractObligationInput[] = [];
    for (const d of drafts) {
      if (!d.enabled) continue;
      const target = parseFloat(d.target);
      if (!Number.isFinite(target) || target <= 0) {
        setError(`Enter a target greater than 0 for ${KIND_DEFAULTS[d.kind].short}.`);
        return;
      }
      obligations.push({
        metric_kind: d.kind,
        label: d.label.trim() || KIND_DEFAULTS[d.kind].label,
        target_value: target,
        unit: d.unit.trim() || KIND_DEFAULTS[d.kind].unit,
      });
    }
    const payload: BrandCreatePayload = {
      name: trimmed,
      tier,
      keywords: keywords
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean),
      obligations,
      event_start_date: startDate || null,
      event_end_date: endDate || null,
    };

    setSaving(true);
    try {
      let saved = brand
        ? await api<BrandProgress>(`/api/status/brands/${brand.id}`, jsonInit("PATCH", payload))
        : await api<BrandProgress>("/api/status/brands", jsonInit("POST", payload));
      if (logo) {
        const form = new FormData();
        form.append("file", logo);
        try {
          saved = await api<BrandProgress>(`/api/status/brands/${saved.id}/logo`, {
            method: "POST",
            body: form,
          });
        } catch (logoErr) {
          onSaved(saved);
          setError(`Brand saved, but logo upload failed: ${errMsg(logoErr)}`);
          setSaving(false);
          return;
        }
      }
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={submit}
        className="my-6 w-full max-w-xl overflow-hidden rounded-lg border border-white/[0.08] border-t-2 border-t-[#7F557D] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_24px_48px_-12px_rgba(0,0,0,0.75)]"
      >
        <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#22211F] px-4 py-3">
          <span className="text-sm font-semibold text-zinc-100">
            {brand ? `Edit ${brand.name}` : "Add Brand"}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-none p-1 text-zinc-400 transition-colors hover:bg-[#2A2926] hover:text-zinc-100"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="space-y-4 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="sm:col-span-2">
              <span className="mb-1 block font-mono text-[11px] text-zinc-400">
                Brand name
              </span>
              <input
                className={inputCls}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Acme Energy"
                autoFocus
              />
            </label>
            <label>
              <span className="mb-1 block font-mono text-[11px] text-zinc-400">
                Tier
              </span>
              <select className={inputCls} value={tier} onChange={(e) => setTier(e.target.value)}>
                {(TIERS.includes(tier) ? TIERS : [...TIERS, tier]).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block font-mono text-[11px] text-zinc-400">
              Keywords (comma separated)
            </span>
            <input
              className={inputCls}
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder="acme, acme energy, #acme"
            />
          </label>

          <div>
            <span className="mb-1 block font-mono text-[11px] text-zinc-400">
              Event period
            </span>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1 block font-mono text-[10px] text-zinc-500">
                  Start date
                </span>
                <input
                  type="date"
                  className={`${inputCls} [color-scheme:dark]`}
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </label>
              <label className="block">
                <span className="mb-1 block font-mono text-[10px] text-zinc-500">
                  End date
                </span>
                <input
                  type="date"
                  className={`${inputCls} [color-scheme:dark]`}
                  value={endDate}
                  onChange={(e) => setEndDate(e.target.value)}
                />
              </label>
            </div>
            <p className="mt-1 font-mono text-[11px] text-zinc-500">
              Optional (2 calendar days start to end; defaults to 24h if blank)
            </p>
          </div>

          <div>
            <span className="mb-1 block font-mono text-[11px] text-zinc-400">
              Logo (optional)
            </span>
            <div className="flex items-center gap-3">
              {logoPreview ? (
                <img
                  src={logoPreview}
                  alt="Logo preview"
                  className="h-12 w-12 rounded-md border border-white/[0.07] bg-[#141311] object-contain"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-md border border-dashed border-white/[0.08] bg-[#141311] text-zinc-500">
                  <ImagePlus className="h-4 w-4" strokeWidth={1.5} />
                </div>
              )}
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.gif,.svg,image/*"
                onChange={(e) => setLogo(e.target.files?.[0] ?? null)}
                className="text-xs text-zinc-400 file:mr-3 file:cursor-pointer file:rounded-none file:border file:border-white/[0.1] file:bg-[#242320] file:px-3 file:py-1 file:font-mono file:text-[11px] file:text-zinc-100"
              />
            </div>
          </div>

          <div>
            <span className="mb-2 block font-mono text-[11px] text-zinc-400">
              Contract obligations
            </span>
            <div className="space-y-2">
              {drafts.map((d) => (
                <div
                  key={d.kind}
                  className={`rounded-md border px-3 py-2 ${
                    d.enabled ? "border-[#7F557D]/60 bg-[#22211F]" : "border-white/[0.06] bg-[#141311]"
                  }`}
                >
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-100">
                    <input
                      type="checkbox"
                      checked={d.enabled}
                      onChange={(e) => patchDraft(d.kind, { enabled: e.target.checked })}
                      className="accent-[#7F557D]"
                    />
                    {KIND_DEFAULTS[d.kind].short}
                  </label>
                  {d.enabled && (
                    <div className="mt-2 grid grid-cols-6 gap-2">
                      <input
                        className={`${inputCls} col-span-3`}
                        value={d.label}
                        onChange={(e) => patchDraft(d.kind, { label: e.target.value })}
                        placeholder="Label"
                        aria-label="Obligation label"
                      />
                      <input
                        className={`${inputCls} col-span-2`}
                        value={d.target}
                        onChange={(e) => patchDraft(d.kind, { target: e.target.value })}
                        placeholder="Target"
                        inputMode="decimal"
                        aria-label="Target value"
                      />
                      <input
                        className={inputCls}
                        value={d.unit}
                        onChange={(e) => patchDraft(d.kind, { unit: e.target.value })}
                        placeholder="Unit"
                        aria-label="Unit"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {error && (
            <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-white/[0.06] bg-[#141311] px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-none border border-white/[0.1] bg-[#242320] px-3 py-2 font-mono text-xs text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-none bg-[#7F557D] px-4 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors hover:bg-[#8E628C] disabled:opacity-60"
          >
            <Check className="h-3.5 w-3.5 text-white" strokeWidth={1.5} />
            {saving ? "Saving…" : brand ? "Save changes" : "Add brand"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* page                                                                */
/* ------------------------------------------------------------------ */

export function StatusPage() {
  const [brands, setBrands] = useState<BrandProgress[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [wsOnline, setWsOnline] = useState(false);
  const [modal, setModal] = useState<{ brand: BrandProgress | null } | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const b = await api<BrandProgress[]>("/api/status/brands");
      if (!mounted.current) return;
      setBrands(b);
      setApiError(null);
    } catch (e) {
      if (mounted.current) setApiError(errMsg(e));
    } finally {
      if (mounted.current) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [refresh]);

  // Live updates over /ws/events
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnect: number | null = null;
    let disposed = false;

    function connect() {
      if (disposed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);
      ws.onopen = () => {
        if (disposed) return;
        setWsOnline(true);
        void refresh();
      };
      ws.onmessage = (ev) => {
        if (disposed) return;
        let msg: { type?: string; payload?: Record<string, unknown> };
        try {
          msg = JSON.parse(ev.data as string) as typeof msg;
        } catch {
          return;
        }
        const payload = msg.payload ?? {};
        if (msg.type === "status.brand_updated") {
          const action = payload.action as string | undefined;
          const brandId = payload.brand_id as string | undefined;
          const brand = payload.brand as BrandProgress | null | undefined;
          if (action === "deleted" && brandId) {
            setBrands((prev) => prev.filter((b) => b.id !== brandId));
          } else if (brand) {
            setBrands((prev) =>
              prev.some((b) => b.id === brand.id)
                ? prev.map((b) => (b.id === brand.id ? brand : b))
                : [...prev, brand],
            );
          }
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        setWsOnline(false);
        reconnect = window.setTimeout(connect, 4000);
      };
      ws.onerror = () => ws?.close();
    }

    connect();
    return () => {
      disposed = true;
      if (reconnect) window.clearTimeout(reconnect);
      ws?.close();
    };
  }, [refresh]);

  function upsertBrand(saved: BrandProgress) {
    setBrands((prev) =>
      prev.some((b) => b.id === saved.id)
        ? prev.map((b) => (b.id === saved.id ? saved : b))
        : [...prev, saved],
    );
    void refresh();
  }

  async function deleteBrand(id: string) {
    try {
      await api<{ deleted: boolean }>(`/api/status/brands/${id}`, { method: "DELETE" });
      setBrands((prev) => prev.filter((b) => b.id !== id));
      void refresh();
    } catch (e) {
      setApiError(errMsg(e));
    }
  }

  const avgCompletion = useMemo(
    () =>
      brands.length === 0
        ? null
        : brands.reduce((s, b) => s + b.contract_completion_pct, 0) / brands.length,
    [brands],
  );
  const avgExposure = useMemo(
    () =>
      brands.length === 0
        ? null
        : brands.reduce((s, b) => s + b.exposure_score, 0) / brands.length,
    [brands],
  );
  const atRisk = brands.filter((b) => b.health === "at_risk" || b.health === "behind").length;

  const kpis = [
    { label: "Partner brands", value: String(brands.length), dot: "bg-[#7F557D]", hairline: "bg-[#7F557D]" },
    {
      label: "Avg contract progress",
      value: avgCompletion === null ? "--" : `${Math.round(avgCompletion)}%`,
      dot: "bg-[#80D39B]",
      hairline: "bg-[#80D39B]",
    },
    {
      label: "Avg exposure score",
      value: avgExposure === null ? "--" : String(Math.round(avgExposure)),
      dot: "bg-[#726E97]",
      hairline: "bg-[#726E97]",
    },
    { label: "Brands needing attention", value: String(atRisk), dot: "bg-rose-400/80", hairline: "bg-rose-400/60" },
  ];

  return (
    <div className="space-y-6">
      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-white/[0.07] bg-[#141311] text-zinc-400">
            <ShieldCheck className="h-4 w-4" strokeWidth={1.5} />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-100">Brands</h1>
            <p className="text-xs text-zinc-400">
              Brand obligations, KPI breakdowns, and sponsor reports.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-2 rounded border border-white/[0.07] bg-[#1D1C1A] px-2 py-1 font-mono text-[11px] text-zinc-400 tabular-nums">
            <span className={`h-1.5 w-1.5 rounded-full ${wsOnline ? "bg-[#80D39B] shadow-[0_0_6px_rgba(128,211,155,0.5)]" : "bg-zinc-500"}`} />
            {wsOnline ? "Live" : "Offline"}
          </span>
          <button
            type="button"
            onClick={() => setModal({ brand: null })}
            className="inline-flex items-center gap-2 rounded-none bg-[#7F557D] px-3 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors hover:bg-[#8E628C]"
          >
            <Plus className="h-3.5 w-3.5 text-white" strokeWidth={1.5} />
            Add Brand
          </button>
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-2 font-mono text-xs text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.5} />
            Main Dash
          </Link>
        </div>
      </div>

      {apiError && (
        <div className="flex items-start justify-between gap-3 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          <span>{apiError}</span>
          <button type="button" onClick={() => setApiError(null)} aria-label="Dismiss">
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {/* KPI strip */}
      <section className="grid grid-cols-2 divide-y divide-white/[0.06] overflow-hidden rounded-lg border border-white/[0.07] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {kpis.map((k) => (
          <div key={k.label} className="relative p-4">
            <span className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
              <span className={`h-1.5 w-1.5 rounded-full ${k.dot}`} />
              {k.label}
            </span>
            <div className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
              {k.value}
            </div>
            <span aria-hidden className={`pointer-events-none absolute inset-x-0 bottom-0 h-[2px] ${k.hairline}`} />
          </div>
        ))}
      </section>

      {/* brand progress */}
      <Panel
        title="Brand Progress"
        icon={<ShieldCheck className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />}
        right={
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-1 font-mono text-[11px] text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
          >
            <RefreshCw className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
            Refresh
          </button>
        }
      >
        {!loaded ? (
          <div className="px-4 py-10 text-center font-mono text-xs text-zinc-500">Loading…</div>
        ) : brands.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-md border border-white/[0.07] bg-[#141311] text-zinc-400">
              <ShieldCheck className="h-5 w-5" strokeWidth={1.5} />
            </div>
            <div>
              <div className="text-sm font-medium text-zinc-100">No sponsor brands yet</div>
              <p className="mt-1 max-w-md text-xs text-zinc-400">
                Add a partner brand with its contract obligations. Exposure, completion and
                health will update live as the Computer Vision module reports detections.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModal({ brand: null })}
              className="inline-flex items-center gap-2 rounded-none bg-[#7F557D] px-4 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors hover:bg-[#8E628C]"
            >
              <Plus className="h-3.5 w-3.5 text-white" strokeWidth={1.5} />
              Add your first brand
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 p-4 xl:grid-cols-2">
            {brands.map((b) => (
              <BrandCard
                key={b.id}
                brand={b}
                onEdit={() => setModal({ brand: b })}
                onDelete={() => void deleteBrand(b.id)}
              />
            ))}
          </div>
        )}
      </Panel>

      {modal && (
        <BrandModal
          key={modal.brand?.id ?? "new"}
          brand={modal.brand}
          onClose={() => setModal(null)}
          onSaved={upsertBrand}
        />
      )}
    </div>
  );
}
