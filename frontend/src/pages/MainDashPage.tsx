import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowUpRight, Camera, Radar, ScrollText, ShieldCheck, SlidersHorizontal } from "lucide-react";
import { VenueMapSection } from "../components/VenueMapSection";
import type { BrandHealth, BrandSummaryTile, DashboardSummary } from "../types/contracts";

const HEALTH_STYLE: Record<BrandHealth, string> = {
  on_track: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  at_risk: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  behind: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  completed: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
};

function HealthPill({ health }: { health: BrandHealth }) {
  return (
    <span
      className={`rounded border px-2 py-1 font-mono text-[11px] ${HEALTH_STYLE[health]}`}
    >
      {health.replace("_", " ")}
    </span>
  );
}

function BrandLogo({ brand }: { brand: BrandSummaryTile }) {
  if (brand.logo_url) {
    return (
      <img
        src={brand.logo_url}
        alt={brand.name}
        className="h-10 w-10 rounded-md border border-[#2F2D2A] bg-[#171614] object-contain"
      />
    );
  }
  return (
    <div className="flex h-10 w-10 items-center justify-center rounded-md border border-[#2F2D2A] bg-[#171614] text-sm font-semibold text-zinc-100">
      {brand.name.slice(0, 2).toUpperCase()}
    </div>
  );
}

export function MainDashPage() {
  const navigate = useNavigate();
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard/summary");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setSummary((await res.json()) as DashboardSummary);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load summary");
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10000);
    let ws: WebSocket | null = null;
    try {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);
      ws.onmessage = () => void load();
    } catch {
      ws = null;
    }
    return () => {
      window.clearInterval(timer);
      ws?.close();
    };
  }, [load]);

  const kpis = [
    {
      label: "Active feeds",
      value: summary ? `${summary.active_feeds} / ${summary.total_sources}` : "--",
      sub: "CV sources live",
      dot: "bg-[#726E97]",
    },
    {
      label: "Partner brands",
      value: summary ? String(summary.monitored_brands) : "--",
      sub: summary ? `${summary.monitored_channels} monitored channels` : "monitored channels",
      dot: "bg-[#7F557D]",
    },
    {
      label: "Avg contract progress",
      value:
        summary && summary.avg_contract_completion_pct !== null
          ? `${summary.avg_contract_completion_pct.toFixed(0)}%`
          : "--",
      sub: "across all brands",
      dot: "bg-[#7F557D]",
    },
    {
      label: "Open alerts",
      value: summary ? String(summary.open_alerts) : "--",
      sub: "CV + Brands",
      dot: "bg-zinc-400",
    },
  ];

  const brands = summary?.brands ?? [];

  return (
    <div className="space-y-6">
      <div className="border-b border-[#2F2D2A] pb-6">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
              Operations Overview
            </h1>
            <p className="mt-1 text-xs text-zinc-400">
              Live status and partner brand metrics across Computer Vision, Channels &amp; Scrapers, and Brands.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 self-start">
            <Link
              to="/logs"
              className="inline-flex shrink-0 items-center gap-2 rounded-none border border-[#2F2D2A] bg-[#2A2926] px-3 py-2 font-mono text-[11px] font-medium text-zinc-100 transition-colors hover:bg-[#363430]"
              title="View live system feedback and alert logs"
            >
              <ScrollText className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
              <span>Logs</span>
              {(summary?.open_alerts ?? 0) > 0 && (
                <span className="rounded-none bg-[#7F557D] px-2 py-1 text-[11px] font-semibold text-white tabular-nums">
                  {summary?.open_alerts}
                </span>
              )}
            </Link>
            <Link
              to="/learning"
              className="inline-flex shrink-0 items-center gap-2 rounded-none border border-[#2F2D2A] bg-[#2A2926] px-3 py-2 font-mono text-[11px] font-medium text-zinc-100 transition-colors hover:bg-[#363430]"
              title="Review uncertain detections and train SPONSURF"
            >
              <SlidersHorizontal className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
              <span>Self-Improvement</span>
              {(summary?.pending_reviews_count ?? 0) > 0 && (
                <span className="rounded-none bg-[#7F557D] px-2 py-1 text-[11px] font-semibold text-white tabular-nums">
                  {summary?.pending_reviews_count}
                </span>
              )}
            </Link>
          </div>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
          <Link
            to="/cv"
            className="group flex items-center justify-between gap-3 rounded-none bg-[#726E97] px-5 py-4 text-left transition-colors hover:bg-[#807CA6]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-none bg-black/20 text-white">
                <Camera className="h-[18px] w-[18px]" strokeWidth={1.5} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-semibold tracking-tight text-white">
                  Computer Vision
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-white/80">
                  Live CCTVs · OCR · Feeds
                </div>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-white/85 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" strokeWidth={1.5} />
          </Link>

          <Link
            to="/channels"
            className="group flex items-center justify-between gap-3 rounded-none bg-[#32302D] px-5 py-4 text-left transition-colors hover:bg-[#3F3D39]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-none bg-black/25 text-white">
                <Radar className="h-[18px] w-[18px]" strokeWidth={1.5} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-semibold tracking-tight text-white">
                  Channels &amp; Scrapers
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-zinc-400">
                  Social · Tags · Live TS
                </div>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-zinc-100 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" strokeWidth={1.5} />
          </Link>

          <Link
            to="/status"
            className="group flex items-center justify-between gap-3 rounded-none bg-[#7F557D] px-5 py-4 text-left transition-colors hover:bg-[#8E628C]"
          >
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-none bg-black/20 text-white">
                <ShieldCheck className="h-[18px] w-[18px]" strokeWidth={1.5} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-semibold tracking-tight text-white">
                  Brands
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-white/80">
                  Sponsors · Goals · ROI
                </div>
              </div>
            </div>
            <ArrowUpRight className="h-4 w-4 shrink-0 text-white/85 transition-transform group-hover:-translate-y-0.5 group-hover:translate-x-0.5" strokeWidth={1.5} />
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          Could not load dashboard summary: {error}
        </div>
      )}

      <section className="grid grid-cols-2 divide-y divide-[#2F2D2A] overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {kpis.map((cell) => (
          <div key={cell.label} className="p-4">
            <span className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
              <span className={`h-2 w-2 rounded-full ${cell.dot}`} />
              {cell.label}
            </span>
            <div className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
              {cell.value}
            </div>
            <div className="mt-1 font-mono text-[11px] text-zinc-500">{cell.sub}</div>
          </div>
        ))}
      </section>

      <VenueMapSection />

      <section className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
        <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
          <span className="text-xs font-medium text-zinc-100">
            Partner brands
          </span>
          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
            {brands.length} brands
          </span>
        </div>

        {brands.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm text-zinc-100">No brands registered yet.</p>
            <p className="mt-1 text-xs text-zinc-500">
              Add partner brands in Brands or configure organizer channels in Channels &amp; Scrapers.
            </p>
            <div className="mt-4 flex flex-wrap justify-center gap-3">
              <Link
                to="/status"
                className="rounded-none bg-[#7F557D] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#8E628C]"
              >
                Open Brands
              </Link>
              <Link
                to="/channels"
                className="rounded-none bg-[#32302D] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#3F3D39]"
              >
                Open Channels &amp; Scrapers
              </Link>
            </div>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2 xl:grid-cols-3">
            {brands.map((b) => (
              <button
                key={b.id}
                type="button"
                onClick={() => navigate(`/brands/${b.id}`)}
                className="rounded-lg border border-[#2F2D2A] bg-[#242320] p-4 text-left transition-colors hover:border-[#726E97]"
              >
                <div className="flex items-center gap-3">
                  <BrandLogo brand={b} />
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-sm font-semibold text-zinc-100">{b.name}</div>
                    <div className="font-mono text-[11px] text-zinc-500">{b.tier}</div>
                  </div>
                  <HealthPill health={b.health} />
                </div>

                <div className="mt-3 flex items-center justify-between font-mono text-[11px] text-zinc-400">
                  <span>Exposure score</span>
                  <span className="text-sm font-semibold text-zinc-100 tabular-nums">
                    {b.exposure_score.toFixed(1)}
                  </span>
                </div>

                <div className="mt-2">
                  <div className="flex justify-between font-mono text-[11px] text-zinc-400">
                    <span>Contract completion</span>
                    <span className="tabular-nums">{b.contract_completion_pct.toFixed(0)}%</span>
                  </div>
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-[#171614]">
                    <div
                      className="h-full rounded-full bg-[#7F557D]"
                      style={{ width: `${Math.min(100, Math.max(0, b.contract_completion_pct))}%` }}
                    />
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-4 divide-x divide-[#2F2D2A] border-t border-[#2F2D2A] pt-3">
                  {[
                    { label: "CCTV", value: b.cctv_hits },
                    { label: "Live TS", value: b.livestream_timestamps_count },
                    { label: "Social", value: b.social_captures_count },
                    { label: "Alerts", value: b.open_alerts },
                  ].map((metric) => (
                    <div key={metric.label} className="px-2 text-center first:pl-0 last:pr-0">
                      <div className="font-mono text-sm font-semibold text-zinc-100 tabular-nums">
                        {metric.value}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-zinc-500">
                        {metric.label}
                      </div>
                    </div>
                  ))}
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
