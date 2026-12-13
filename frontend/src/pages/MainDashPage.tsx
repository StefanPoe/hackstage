import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowRight, ArrowUpRight, Camera, Radar, ShieldCheck } from "lucide-react";
import { VenueMapSection } from "../components/VenueMapSection";
import type { BrandHealth, BrandSummaryTile, DashboardSummary } from "../types/contracts";

const HEALTH_STYLE: Record<BrandHealth, string> = {
  on_track: "border-[#22C98B]/40 bg-[#22C98B]/15 text-[#22C98B]",
  at_risk: "border-[#FF874D]/45 bg-[#FF874D]/15 text-[#FF874D]",
  behind: "border-[#FF5757]/45 bg-[#FF5757]/15 text-[#FF5757]",
  completed: "border-[#22C98B]/40 bg-[#22C98B]/15 text-[#22C98B]",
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
        className="h-9 w-9 shrink-0 rounded-[4px] border border-white/[0.08] bg-[#303033] object-contain"
      />
    );
  }
  return (
    <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-white/[0.08] bg-[#303033] font-mono text-[11px] font-bold tracking-[0.04em] text-[#F8F8F8]">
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
      tagColor: "text-[#22C98B]",
      value: summary ? `${summary.active_feeds} / ${summary.total_sources}` : "--",
      unit: null,
      sub: "CV sources live",
      dotClass: "bg-[#22C98B] shadow-[0_0_7px_rgba(34,201,139,0.65)]",
      hairlineColor: "#22C98B",
      hairlinePct:
        summary && summary.total_sources > 0
          ? Math.min(100, (summary.active_feeds / summary.total_sources) * 100)
          : 100,
    },
    {
      label: "Partner Brands",
      tag: "MONITORED",
      tagColor: "text-[#B8B8BE]",
      value: summary ? String(summary.monitored_brands) : "--",
      unit: null,
      sub: summary ? `${summary.monitored_channels} monitored channels` : "Monitored channels",
      dotClass: "bg-[#FFBE32]",
      hairlineColor: "#FFBE32",
      hairlinePct: 100,
    },
    {
      label: "Avg Contract Progress",
      tag: "INDEX",
      tagColor: "text-[#B8B8BE]",
      value:
        summary && summary.avg_contract_completion_pct !== null
          ? summary.avg_contract_completion_pct.toFixed(0)
          : "--",
      unit: summary && summary.avg_contract_completion_pct !== null ? "%" : null,
      sub: "Across all active brands",
      dotClass: "bg-[#FF874D]",
      hairlineColor: "#FF874D",
      hairlinePct:
        summary && summary.avg_contract_completion_pct !== null
          ? Math.min(100, Math.max(0, summary.avg_contract_completion_pct))
          : 0,
    },
    {
      label: "Open Alerts",
      tag: "QUEUE",
      tagColor: "text-[#B8B8BE]",
      value: summary ? String(summary.open_alerts) : "--",
      unit: null,
      sub: "CV + Brand SLA triggers",
      dotClass: "bg-[#FF5757]",
      hairlineColor: "#FF5757",
      hairlinePct: summary && summary.open_alerts > 0 ? Math.min(100, summary.open_alerts * 10) : 15,
    },
  ];

  const brands = summary?.brands ?? [];

  return (
    <div className="space-y-4">
      {/* Clean Operations Overview Header + 3 Hero Module Tiles */}
      <section className="border-b border-[#222222]/10 pb-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-[23px] font-semibold leading-tight tracking-[-0.02em] text-[#222222]">
              Operations Overview
            </h1>
            <p className="mt-1 text-[12.5px] text-[#55555C]">
              Live status and partner brand metrics across Computer Vision, Channels &amp; Scrapers, and Brands.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 self-start rounded-[3px] border border-white/[0.08] bg-[#303033] px-2.5 py-1.5 font-mono text-[11px] text-[#B8B8BE] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] sm:self-auto">
            <span className="h-1.5 w-1.5 rounded-full bg-[#22C98B] shadow-[0_0_7px_rgba(34,201,139,0.65)]" />
            <span>
              FESTIVAL DESK · <strong className="font-semibold text-[#F8F8F8]">LIVE</strong>
            </span>
          </div>
        </div>

        {/* 3 Elevated Flat-Square Hero Module Tiles */}
        <div className="mt-4 grid grid-cols-1 gap-3.5 md:grid-cols-3">
          {/* Tile 1: Computer Vision (#F5A000 -> #FFC247) */}
          <Link
            to="/cv"
            className="group relative flex items-center justify-between gap-3.5 overflow-hidden rounded-[3px] border border-[#222222]/15 bg-[#F5A000] px-[18px] py-4 text-left text-[#222222] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-all duration-200 hover:-translate-y-0.5 hover:bg-[#FFC247] hover:shadow-[0_12px_26px_rgba(245,160,0,0.28)]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[3px] border border-[#222222]/15 bg-[#222222]/10 text-[#222222]">
                <Camera className="h-[19px] w-[19px]" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-bold tracking-[-0.015em] text-[#222222]">
                  Computer Vision
                </div>
                <div className="mt-1 truncate font-mono text-[11px] font-medium text-[#222222]/80">
                  {summary
                    ? `${summary.active_feeds} / ${summary.total_sources} Sources · Live CCTVs · OCR`
                    : "Live CCTVs · OCR · Feeds"}
                </div>
              </div>
            </div>
            <ArrowUpRight
              className="h-4 w-4 shrink-0 text-[#222222] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              strokeWidth={1.8}
            />
          </Link>

          {/* Tile 2: Channels & Scrapers (#303033 with 3px #F5A000 left accent bar) */}
          <Link
            to="/channels"
            className="group relative flex items-center justify-between gap-3.5 overflow-hidden rounded-[3px] border border-white/[0.08] border-l-[3px] border-l-[#F5A000] bg-[#303033] px-[18px] py-4 text-left text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-all duration-200 hover:-translate-y-0.5 hover:border-white/[0.16] hover:border-l-[#FFC247] hover:shadow-[0_12px_24px_rgba(34,34,34,0.2)]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[3px] border border-white/[0.08] bg-[#3D3D41] text-[#F5A000]">
                <Radar className="h-[19px] w-[19px]" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-semibold tracking-[-0.015em] text-[#F8F8F8]">
                  Channels &amp; Scrapers
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-[#B8B8BE]">
                  {summary
                    ? `${summary.monitored_channels} Channels · Social · Tags · Live TS`
                    : "Social · Tags · Live TS"}
                </div>
              </div>
            </div>
            <ArrowUpRight
              className="h-4 w-4 shrink-0 text-[#F8F8F8] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              strokeWidth={1.8}
            />
          </Link>

          {/* Tile 3: Brands (#303033 with 3px #FFBE32 left accent bar) */}
          <Link
            to="/status"
            className="group relative flex items-center justify-between gap-3.5 overflow-hidden rounded-[3px] border border-white/[0.08] border-l-[3px] border-l-[#FFBE32] bg-[#303033] px-[18px] py-4 text-left text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-all duration-200 hover:-translate-y-0.5 hover:border-white/[0.16] hover:border-l-[#FFE0A3] hover:shadow-[0_12px_24px_rgba(34,34,34,0.2)]"
          >
            <div className="flex min-w-0 items-center gap-3.5">
              <div className="flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-[3px] border border-white/[0.08] bg-[#3D3D41] text-[#FFBE32]">
                <ShieldCheck className="h-[19px] w-[19px]" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <div className="truncate text-base font-semibold tracking-[-0.015em] text-[#F8F8F8]">
                  Brands
                </div>
                <div className="mt-1 truncate font-mono text-[11px] text-[#B8B8BE]">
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
              className="h-4 w-4 shrink-0 text-[#F8F8F8] transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5"
              strokeWidth={1.8}
            />
          </Link>
        </div>
      </section>

      {error && (
        <div className="rounded-[4px] border border-[#FF5757]/45 bg-[#303033] px-3.5 py-2 text-xs text-[#FF5757] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
          Could not load dashboard summary: {error}
        </div>
      )}

      {/* 4-Card Telemetry KPI Strip */}
      <section aria-label="Telemetry KPIs" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {kpis.map((cell) => (
          <div
            key={cell.label}
            className="relative overflow-hidden rounded-[4px] border border-white/[0.08] bg-[#303033] px-4 py-3.5 shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-semibold tracking-[0.08em] text-[#B8B8BE] uppercase">
                <span className={`h-1.5 w-1.5 rounded-full ${cell.dotClass}`} />
                {cell.label}
              </span>
              <span className={`font-mono text-[10px] tracking-[0.03em] ${cell.tagColor}`}>
                {cell.tag}
              </span>
            </div>

            <div className="mt-2 flex items-baseline gap-1.5">
              <span className="font-mono text-[25px] font-semibold leading-none tracking-[-0.02em] text-[#F8F8F8] tabular-nums">
                {cell.value}
              </span>
              {cell.unit && (
                <span className="font-mono text-[13px] font-medium text-[#B8B8BE]">
                  {cell.unit}
                </span>
              )}
            </div>

            <div className="mt-1.5 font-mono text-[11px] text-[#B8B8BE]">{cell.sub}</div>

            {/* 2px Bottom Accent Hairline */}
            <div className="absolute right-0 bottom-0 left-0 h-[2px] bg-white/[0.06]">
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

        {/* Right 4 Cols: Partner Brands Card Stack (fixed height matching VenueMapSection, scrollable) */}
        <div className="relative xl:col-span-4">
          <div className="flex max-h-[480px] flex-col overflow-hidden rounded-[4px] border border-white/[0.08] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] xl:absolute xl:inset-0 xl:max-h-none">
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#303033] px-4 py-2.5">
              <span className="text-[12.5px] font-semibold tracking-tight text-[#F8F8F8]">
                Partner Brands
              </span>
              <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">
                {brands.length} active
              </span>
            </div>

            {brands.length === 0 ? (
              <div className="flex flex-1 flex-col items-center justify-center px-5 py-10 text-center">
                <p className="text-sm font-medium text-[#F8F8F8]">
                  No brands registered yet.
                </p>
                <p className="mt-1 text-xs text-[#B8B8BE]">
                  Add partner brands in Brands or configure organizer channels in Channels &amp; Scrapers.
                </p>
                <div className="mt-4 flex flex-wrap justify-center gap-2.5">
                  <Link
                    to="/status"
                    className="rounded-[3px] bg-[#F5A000] px-3.5 py-2 text-xs font-bold text-[#222222] transition-colors hover:bg-[#FFC247]"
                  >
                    Open Brands
                  </Link>
                  <Link
                    to="/channels"
                    className="rounded-[3px] border border-white/[0.08] bg-[#3D3D41] px-3.5 py-2 text-xs font-medium text-[#F8F8F8] transition-colors hover:border-white/[0.18]"
                  >
                    Open Channels &amp; Scrapers
                  </Link>
                </div>
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
                {brands.map((b) => {
                  const progressPct = Math.min(100, Math.max(0, b.contract_completion_pct));
                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => navigate(`/brands/${b.id}`)}
                      className="group flex shrink-0 flex-col gap-2.5 rounded-[4px] border border-white/[0.08] bg-[#3D3D41] p-3.5 text-left shadow-[0_4px_12px_rgba(0,0,0,0.18)] transition-all hover:-translate-y-0.5 hover:border-[#F5A000]/55"
                    >
                    <div className="flex items-center gap-2.5">
                      <BrandLogo brand={b} />
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[13.5px] font-semibold tracking-tight text-[#F8F8F8]">
                          {b.name}
                        </div>
                        <div className="mt-0.5 truncate font-mono text-[10.5px] text-[#B8B8BE]">
                          {b.tier}
                        </div>
                      </div>
                      <HealthPill health={b.health} />
                    </div>

                    {/* Exposure Score Progress Bar */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between font-mono text-[11px] text-[#B8B8BE]">
                        <span>Exposure Score</span>
                        <span className="font-semibold text-[#F8F8F8] tabular-nums">
                          {b.exposure_score.toFixed(1)}{" "}
                          <span className="font-normal text-[#B8B8BE]">
                            · {b.contract_completion_pct.toFixed(0)}%
                          </span>
                        </span>
                      </div>
                      <div className="h-[5px] overflow-hidden rounded-[2px] border border-white/[0.06] bg-[#303033]">
                        <div
                          className="h-full bg-gradient-to-r from-[#F5A000] to-[#FFBE32] transition-all duration-300"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>

                    {/* 3-Metric Row */}
                    <div className="grid grid-cols-3 gap-2 border-t border-white/[0.08] pt-2.5">
                      <div className="min-w-0">
                        <div className="font-mono text-[12.5px] font-semibold text-[#F8F8F8] tabular-nums">
                          {b.cctv_hits}
                        </div>
                        <div className="truncate font-mono text-[10px] text-[#B8B8BE]">
                          Logo Screentime
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="font-mono text-[12.5px] font-semibold text-[#F8F8F8] tabular-nums">
                          {b.livestream_timestamps_count}
                        </div>
                        <div className="truncate font-mono text-[10px] text-[#B8B8BE]">
                          Stand Visitors
                        </div>
                      </div>
                      <div className="min-w-0">
                        <div className="font-mono text-[12.5px] font-semibold text-[#F8F8F8] tabular-nums">
                          {b.social_captures_count}
                        </div>
                        <div className="truncate font-mono text-[10px] text-[#B8B8BE]">
                          Social Mentions
                        </div>
                      </div>
                    </div>

                    {/* View Mini-Dash Footer */}
                    <div className="flex items-center justify-between border-t border-white/[0.06] pt-2 font-mono text-[11px] font-medium text-[#FFE0A3] transition-colors group-hover:text-[#FFC247]">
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
        </div>
      </section>
    </div>
  );
}
