import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Camera, Radar, ShieldCheck } from "lucide-react";
import { VenueMapSection } from "../components/VenueMapSection";
import type { BrandHealth, BrandSummaryTile, DashboardSummary } from "../types/contracts";

const HEALTH_STYLE: Record<BrandHealth, string> = {
  on_track: "border-[#80D39B]/40 bg-[#80D39B]/15 text-[#80D39B]",
  at_risk: "border-[#726E97]/45 bg-[#726E97]/20 text-[#CBC7EB]",
  behind: "border-[#E14D62]/45 bg-[#E14D62]/15 text-rose-300",
  completed: "border-[#80D39B]/40 bg-[#80D39B]/15 text-[#80D39B]",
};

function HealthPill({ health }: { health: BrandHealth }) {
  return (
    <span
      className={`rounded-[2px] border px-2 py-0.5 font-mono text-[10px] font-semibold tracking-[0.04em] uppercase ${HEALTH_STYLE[health]}`}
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
        className="h-9 w-9 shrink-0 rounded-[4px] border border-white/[0.14] bg-[#171614] object-contain"
      />
    );
  }
  return (
    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-white/[0.14] bg-gradient-to-br from-[#2B2926] to-[#171614] font-mono text-[11px] font-bold tracking-[0.04em] text-white">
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
      label: "Active Feeds",
      tag: summary && summary.total_sources > 0 && summary.active_feeds === summary.total_sources ? "100% UP" : "STREAM",
      tagColor: "text-[#80D39B]",
      value: summary ? `${summary.active_feeds} / ${summary.total_sources}` : "--",
      unit: null,
      sub: "CV sources live",
      dotClass: "bg-[#726E97]",
      hairlineColor: "#726E97",
      hairlinePct:
        summary && summary.total_sources > 0
          ? Math.min(100, (summary.active_feeds / summary.total_sources) * 100)
          : 100,
    },
    {
      label: "Partner Brands",
      tag: "MONITORED",
      tagColor: "text-zinc-500",
      value: summary ? String(summary.monitored_brands) : "--",
      unit: null,
      sub: summary ? `${summary.monitored_channels} monitored channels` : "Monitored channels",
      dotClass: "bg-[#80D39B] shadow-[0_0_7px_rgba(128,211,155,0.65)]",
      hairlineColor: "#80D39B",
      hairlinePct: 100,
    },
    {
      label: "Avg Contract Progress",
      tag: "INDEX",
      tagColor: "text-zinc-500",
      value:
        summary && summary.avg_contract_completion_pct !== null
          ? summary.avg_contract_completion_pct.toFixed(0)
          : "--",
      unit: summary && summary.avg_contract_completion_pct !== null ? "%" : null,
      sub: "Across all active brands",
      dotClass: "bg-[#7F557D]",
      hairlineColor: "#7F557D",
      hairlinePct:
        summary && summary.avg_contract_completion_pct !== null
          ? Math.min(100, Math.max(0, summary.avg_contract_completion_pct))
          : 0,
    },
    {
      label: "Open Alerts",
      tag: "QUEUE",
      tagColor: "text-zinc-500",
      value: summary ? String(summary.open_alerts) : "--",
      unit: null,
      sub: "CV + Brand SLA triggers",
      dotClass: "bg-[#E14D62]",
      hairlineColor: "#E14D62",
      hairlinePct: summary && summary.open_alerts > 0 ? Math.min(100, summary.open_alerts * 10) : 15,
    },
  ];

  const brands = summary?.brands ?? [];

  return (
    <div className="space-y-4">
      {/* Clean Operations Overview Header + 3 Hero Module Tiles */}
      <section className="border-b border-white/[0.07] pb-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-[23px] font-semibold leading-tight tracking-[-0.02em] text-zinc-50">
              Operations Overview
            </h1>
            <p className="mt-1 text-[12.5px] text-zinc-400">
              Live status and partner brand metrics across Computer Vision, Channels &amp; Scrapers, and Brands.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 self-start rounded-[3px] border border-white/[0.07] bg-white/[0.02] px-2.5 py-1.5 font-mono text-[11px] text-zinc-400 sm:self-auto">
            <span className="h-1.5 w-1.5 rounded-full bg-[#80D39B] shadow-[0_0_7px_rgba(128,211,155,0.65)]" />
            <span>
              FESTIVAL DESK · <strong className="font-semibold text-zinc-200">LIVE</strong>
            </span>
          </div>
        </div>

        {/* 3 Elevated Flat-Square Hero Module Tiles */}
        <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-3">
          {/* Tile 1: Computer Vision (#726E97) */}
          <Link
            to="/cv"
            className="group relative flex items-center justify-between gap-3.5 overflow-hidden rounded-[3px] border border-white/[0.14] border-t-white/[0.32] bg-gradient-to-br from-[#7975A0] to-[#68648C] px-[18px] py-4 text-left text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_8px_20px_rgba(0,0,0,0.28)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.26),0_12px_26px_rgba(114,110,151,0.26)]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[3px] border border-white/[0.12] bg-black/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
                <Camera className="h-[19px] w-[19px]" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-semibold tracking-[-0.015em] text-white">
                  Computer Vision
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-white/80">
                  {summary
                    ? `${summary.active_feeds} / ${summary.total_sources} Sources · Live CCTVs · OCR`
                    : "Live CCTVs · OCR · Feeds"}
                </div>
              </div>
            </div>
            <ArrowUpRight
              className="h-4 w-4 shrink-0 text-white/85 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              strokeWidth={1.8}
            />
          </Link>

          {/* Tile 2: Channels & Scrapers (#252320 with 2px #726E97 left accent bar) */}
          <Link
            to="/channels"
            className="group relative flex items-center justify-between gap-3.5 overflow-hidden rounded-[3px] border border-white/[0.08] border-l-2 border-l-[#726E97] bg-[#252320] px-[18px] py-4 text-left text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_8px_20px_rgba(0,0,0,0.26)] transition-all duration-200 hover:-translate-y-0.5 hover:border-white/[0.14] hover:border-l-[#8C88B5] hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.08),0_12px_24px_rgba(0,0,0,0.36)]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[3px] border border-[#726E97]/30 bg-[#726E97]/15 text-[#C5C2DE] shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]">
                <Radar className="h-[19px] w-[19px]" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-semibold tracking-[-0.015em] text-white">
                  Channels &amp; Scrapers
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-zinc-400">
                  {summary
                    ? `${summary.monitored_channels} Channels · Social · Tags · Live TS`
                    : "Social · Tags · Live TS"}
                </div>
              </div>
            </div>
            <ArrowUpRight
              className="h-4 w-4 shrink-0 text-zinc-200 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              strokeWidth={1.8}
            />
          </Link>

          {/* Tile 3: Brands (#7F557D) */}
          <Link
            to="/status"
            className="group relative flex items-center justify-between gap-3.5 overflow-hidden rounded-[3px] border border-white/[0.14] border-t-white/[0.32] bg-gradient-to-br from-[#865A84] to-[#724A70] px-[18px] py-4 text-left text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.18),0_8px_20px_rgba(0,0,0,0.28)] transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.26),0_12px_26px_rgba(127,85,125,0.28)]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[3px] border border-white/[0.12] bg-black/25 shadow-[inset_0_1px_0_rgba(255,255,255,0.08)]">
                <ShieldCheck className="h-[19px] w-[19px]" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-semibold tracking-[-0.015em] text-white">
                  Brands
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-white/80">
                  {summary
                    ? `${summary.monitored_brands} Partners · ${
                        summary.avg_contract_completion_pct !== null
                          ? `${summary.avg_contract_completion_pct.toFixed(0)}% Avg`
                          : "Goals · ROI"
                      }`
                    : "Sponsors · Goals · ROI"}
                </div>
              </div>
            </div>
            <ArrowUpRight
              className="h-4 w-4 shrink-0 text-white/85 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              strokeWidth={1.8}
            />
          </Link>
        </div>
      </section>

      {error && (
        <div className="rounded-[4px] border border-[#E14D62]/40 bg-[#E14D62]/10 px-3.5 py-2 text-xs text-rose-300">
          Could not load dashboard summary: {error}
        </div>
      )}

      {/* 4-Card Telemetry KPI Strip */}
      <section aria-label="Telemetry KPIs" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((cell) => (
          <div
            key={cell.label}
            className="relative overflow-hidden rounded-[4px] border border-white/[0.07] bg-[#1D1C1A] px-4 py-3.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_4px_14px_rgba(0,0,0,0.2)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold tracking-[0.08em] text-zinc-400 uppercase">
                <span className={`h-1.5 w-1.5 rounded-full ${cell.dotClass}`} />
                {cell.label}
              </span>
              <span className={`font-mono text-[10px] tracking-[0.03em] ${cell.tagColor}`}>
                {cell.tag}
              </span>
            </div>

            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="font-mono text-[25px] font-semibold leading-none tracking-[-0.02em] text-zinc-50 tabular-nums">
                {cell.value}
              </span>
              {cell.unit && (
                <span className="font-mono text-[13px] font-medium text-zinc-500">
                  {cell.unit}
                </span>
              )}
            </div>

            <div className="mt-1.5 font-mono text-[11px] text-zinc-500">{cell.sub}</div>

            {/* 2px Bottom Accent Hairline */}
            <div className="absolute right-0 bottom-0 left-0 h-[2px] bg-white/[0.04]">
              <div
                className="h-full transition-all duration-300"
                style={{
                  width: `${cell.hairlinePct}%`,
                  backgroundColor: cell.hairlineColor,
                }}
              />
            </div>
          </div>
        ))}
      </section>

      {/* 8 + 4 Main Workspace Grid */}
      <section className="grid grid-cols-1 items-stretch gap-5 xl:grid-cols-12">
        {/* Left 8 Cols: VenueMapSection */}
        <div className="xl:col-span-8">
          <VenueMapSection />
        </div>

        {/* Right 4 Cols: Partner Brands Card Stack */}
        <div className="flex flex-col overflow-hidden rounded-[4px] border border-white/[0.07] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_8px_24px_rgba(0,0,0,0.28)] xl:col-span-4">
          <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#21201D] px-4 py-2.5">
            <span className="text-[12.5px] font-semibold tracking-tight text-zinc-100">
              Partner Brands
            </span>
            <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
              {brands.length} active
            </span>
          </div>

          {brands.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
              <p className="text-sm font-medium text-zinc-100">
                No brands registered yet.
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                Add partner brands in Brands or configure organizer channels in Channels &amp; Scrapers.
              </p>
              <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                <Link
                  to="/status"
                  className="rounded-[3px] bg-[#7F557D] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#8E628C]"
                >
                  Open Brands
                </Link>
                <Link
                  to="/channels"
                  className="rounded-[3px] border border-white/[0.1] bg-[#252320] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#302D29]"
                >
                  Open Channels &amp; Scrapers
                </Link>
              </div>
            </div>
          ) : (
            <div className="flex flex-1 flex-col gap-3 p-3">
              {brands.map((b) => {
                const progressPct = Math.min(100, Math.max(0, b.contract_completion_pct));
                return (
                  <button
                    key={b.id}
                    type="button"
                    onClick={() => navigate(`/brands/${b.id}`)}
                    className="group flex flex-col gap-2.5 rounded-[4px] border border-white/[0.07] bg-[#23211E] p-3.5 text-left shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-all hover:-translate-y-0.5 hover:border-[#726E97]/55"
                  >
                    <div className="flex items-center gap-2.5">
                      <BrandLogo brand={b} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-semibold tracking-tight text-zinc-50">
                          {b.name}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10.5px] text-zinc-400">
                          {b.tier}
                        </div>
                      </div>
                      <HealthPill health={b.health} />
                    </div>

                    {/* Exposure Score Progress Bar */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
                        <span>Exposure Score</span>
                        <span className="font-semibold text-zinc-100 tabular-nums">
                          {b.exposure_score.toFixed(1)}{" "}
                          <span className="font-normal text-zinc-500">
                            · {b.contract_completion_pct.toFixed(0)}%
                          </span>
                        </span>
                      </div>
                      <div className="h-[5px] overflow-hidden rounded-[2px] border border-white/[0.04] bg-[#141311]">
                        <div
                          className="h-full bg-gradient-to-r from-[#726E97] to-[#7F557D] transition-all duration-300"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>

                    {/* 3-Metric Row */}
                    <div className="grid grid-cols-3 gap-2 border-t border-white/[0.07] pt-2.5">
                      <div className="min-w-0">
                        <div className="font-mono text-[12.5px] font-semibold text-zinc-100 tabular-nums">
                          {b.cctv_hits}
                        </div>
                        <div className="truncate font-mono text-[10px] text-zinc-500">
                          Logo Screentime
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="font-mono text-[12.5px] font-semibold text-zinc-100 tabular-nums">
                          {b.livestream_timestamps_count}
                        </div>
                        <div className="truncate font-mono text-[10px] text-zinc-500">
                          Stand Visitors
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="font-mono text-[12.5px] font-semibold text-zinc-100 tabular-nums">
                          {b.social_captures_count}
                        </div>
                        <div className="truncate font-mono text-[10px] text-zinc-500">
                          Social Mentions
                        </div>
                      </div>
                    </div>

                    {/* View Mini-Dash Footer */}
                    <div className="flex items-center justify-between border-t border-white/[0.05] pt-2 font-mono text-[11px] font-medium text-[#B4B0D6] transition-colors group-hover:text-white">
                      <span>View Mini-Dash</span>
                      <ArrowRight
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                        strokeWidth={1.8}
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
