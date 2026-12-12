import { Link } from "react-router-dom";
import { ArrowUpRight, Camera, ShieldCheck } from "lucide-react";

const KPI_CELLS = [
  { label: "ACTIVE FEEDS", value: "--", source: "CV", dot: "bg-[#7C98B3]" },
  { label: "PARTNER BRANDS", value: "--", source: "STATUS", dot: "bg-[#80D39B]" },
  { label: "AVG CONTRACT PROGRESS", value: "--", source: "STATUS", dot: "bg-[#80D39B]" },
  { label: "OPEN ALERTS", value: "--", source: "CV + STATUS", dot: "bg-[#F9A03F]" },
];

const CV_CHANNELS = [
  { name: "CCTV / Venue Cameras", route: "/api/cv/sources?type=cctv", status: "IDLE" },
  { name: "YouTube Livestreams", route: "/api/cv/sources?type=youtube_live", status: "IDLE" },
  { name: "Event Social Pages & Posts", route: "/api/cv/sources?type=social_post", status: "IDLE" },
  { name: "TikToks & Tagged Posts", route: "/api/cv/sources?type=tiktok", status: "IDLE" },
];

const STATUS_STREAMS = [
  { name: "Brand Contract Obligations", metric: "Completion %", status: "IDLE" },
  { name: "Exposure Score & Logo Screentime", metric: "sec / score", status: "IDLE" },
  { name: "Audio Shoutouts & Stand Visitors", metric: "count", status: "IDLE" },
  { name: "Live Feedback & AI Alert Suggestions", metric: "rules engine", status: "IDLE" },
];

export function MainDashPage() {
  return (
    <div className="space-y-6">
      {/* Page Header with CV & Status Buttons Directly Underneath */}
      <div className="border-b border-[#343D38] pb-5">
        <h1 className="text-xl font-semibold tracking-tight text-white">
          Main Dash
        </h1>
        <p className="mt-1 text-xs text-zinc-400">
          Central bridge between Computer Vision feeds and Sponsor Status. Aggregated
          statistics will bind here automatically.
        </p>

        <div className="mt-4 flex flex-wrap items-center gap-2.5">
          <Link
            to="/cv"
            className="btn-chrome-steel inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium text-[#D6E4F0]"
          >
            <Camera className="h-3.5 w-3.5 text-[#7C98B3]" />
            Computer Vision
            <ArrowUpRight className="h-3.5 w-3.5 text-[#F9A03F]" />
          </Link>
          <Link
            to="/status"
            className="btn-chrome-mint inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium text-[#D8F3E1]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[#80D39B]" />
            Status
            <ArrowUpRight className="h-3.5 w-3.5 text-[#F9A03F]" />
          </Link>
        </div>
      </div>

      {/* Unified 4-Cell Telemetry Strip */}
      <section className="grid grid-cols-2 divide-y divide-[#343D38] overflow-hidden rounded-lg border border-[#343D38] bg-[#252B28] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {KPI_CELLS.map((cell) => (
          <div key={cell.label} className="px-4 py-3.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-mono text-[10px] tracking-wider text-zinc-300">
                <span className={`h-1.5 w-1.5 rounded-full ${cell.dot}`} />
                {cell.label}
              </span>
              <span className="font-mono text-[10px] text-zinc-500">
                {cell.source}
              </span>
            </div>
            <div className="mt-2 font-mono text-2xl font-semibold text-zinc-400 tabular-nums">
              {cell.value}
            </div>
          </div>
        ))}
      </section>

      {/* Two Operational Module Panels */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Computer Vision Module Panel (#7C98B3) */}
        <div className="flex flex-col overflow-hidden rounded-lg border border-[#343D38] border-t-2 border-t-[#7C98B3] bg-[#252B28]">
          <div className="flex items-center justify-between border-b border-[#343D38] bg-[#2B322E] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <Camera className="h-4 w-4 text-[#7C98B3]" />
              <span className="text-sm font-semibold text-zinc-100">
                Computer Vision
              </span>
              <span className="rounded border border-[#7C98B3]/40 bg-[#7C98B3]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#A8C1D8]">
                STANDBY
              </span>
            </div>
            <Link
              to="/cv"
              className="btn-chrome inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-100"
            >
              OPEN MODULE
              <ArrowUpRight className="h-3 w-3 text-[#F9A03F]" />
            </Link>
          </div>

          <div className="divide-y divide-[#343D38]/75">
            {CV_CHANNELS.map((ch) => (
              <div
                key={ch.name}
                className="flex items-center justify-between px-4 py-2.5 text-xs"
              >
                <div>
                  <div className="font-medium text-zinc-200">{ch.name}</div>
                  <div className="font-mono text-[10px] text-zinc-400">
                    {ch.route}
                  </div>
                </div>
                <span className="flex items-center gap-1.5 font-mono text-[10px] text-zinc-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                  {ch.status}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-auto flex items-center justify-between border-t border-[#343D38] bg-[#1B201D] px-4 py-2 font-mono text-[11px] text-zinc-400">
            <span>/api/cv</span>
            <Link to="/cv" className="text-[#7C98B3] hover:text-[#A8C1D8]">
              Configure feeds →
            </Link>
          </div>
        </div>

        {/* Sponsor Status Module Panel (#80D39B) */}
        <div className="flex flex-col overflow-hidden rounded-lg border border-[#343D38] border-t-2 border-t-[#80D39B] bg-[#252B28]">
          <div className="flex items-center justify-between border-b border-[#343D38] bg-[#2B322E] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 text-[#80D39B]" />
              <span className="text-sm font-semibold text-zinc-100">
                Sponsor Status
              </span>
              <span className="rounded border border-[#80D39B]/40 bg-[#80D39B]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#A7E6BA]">
                STANDBY
              </span>
            </div>
            <Link
              to="/status"
              className="btn-chrome inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-100"
            >
              OPEN MODULE
              <ArrowUpRight className="h-3 w-3 text-[#F9A03F]" />
            </Link>
          </div>

          <div className="divide-y divide-[#343D38]/75">
            {STATUS_STREAMS.map((row) => (
              <div
                key={row.name}
                className="flex items-center justify-between px-4 py-2.5 text-xs"
              >
                <div>
                  <div className="font-medium text-zinc-200">{row.name}</div>
                  <div className="font-mono text-[10px] text-zinc-400">
                    {row.metric}
                  </div>
                </div>
                <span className="flex items-center gap-1.5 font-mono text-[10px] text-zinc-400">
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                  {row.status}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-auto flex items-center justify-between border-t border-[#343D38] bg-[#1B201D] px-4 py-2 font-mono text-[11px] text-zinc-400">
            <span>/api/status</span>
            <Link to="/status" className="text-[#80D39B] hover:text-[#A7E6BA]">
              Inspect brands & alerts →
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
