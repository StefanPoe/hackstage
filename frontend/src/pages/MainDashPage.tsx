import { Link } from "react-router-dom";
import { ArrowUpRight, Camera, ShieldCheck } from "lucide-react";

const KPI_CELLS = [
  { label: "ACTIVE FEEDS", value: "--", source: "CV", dot: "bg-[#726E97]" },
  { label: "PARTNER BRANDS", value: "--", source: "STATUS", dot: "bg-[#7F557D]" },
  { label: "AVG CONTRACT PROGRESS", value: "--", source: "STATUS", dot: "bg-[#7F557D]" },
  { label: "OPEN ALERTS", value: "--", source: "CV + STATUS", dot: "bg-zinc-400" },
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
      <div className="border-b border-[#2F2D2A] pb-5">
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
            className="btn-chrome-indigo inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium text-[#E0DEF2]"
          >
            <Camera className="h-3.5 w-3.5 text-[#B4B0D6]" />
            Computer Vision
            <ArrowUpRight className="h-3.5 w-3.5 text-[#B4B0D6]" />
          </Link>
          <Link
            to="/status"
            className="btn-chrome-plum inline-flex items-center gap-2 rounded-md px-4 py-2 text-xs font-medium text-[#EED7ED]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[#C9A0C7]" />
            Status
            <ArrowUpRight className="h-3.5 w-3.5 text-[#C9A0C7]" />
          </Link>
        </div>
      </div>

      {/* Unified 4-Cell Telemetry Strip */}
      <section className="grid grid-cols-2 divide-y divide-[#2F2D2A] overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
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
        {/* Computer Vision Module Panel (#726E97) */}
        <div className="flex flex-col overflow-hidden rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#726E97] bg-[#1E1D1B]">
          <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <Camera className="h-4 w-4 text-[#B4B0D6]" />
              <span className="text-sm font-semibold text-zinc-100">
                Computer Vision
              </span>
              <span className="rounded border border-[#726E97]/60 bg-[#726E97]/25 px-1.5 py-0.5 font-mono text-[10px] text-[#CFCCE8]">
                STANDBY
              </span>
            </div>
            <Link
              to="/cv"
              className="btn-chrome inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-100"
            >
              OPEN MODULE
              <ArrowUpRight className="h-3 w-3 text-[#B4B0D6]" />
            </Link>
          </div>

          <div className="divide-y divide-[#2F2D2A]/80">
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

          <div className="mt-auto flex items-center justify-between border-t border-[#2F2D2A] bg-[#151412] px-4 py-2 font-mono text-[11px] text-zinc-400">
            <span>/api/cv</span>
            <Link to="/cv" className="text-[#B4B0D6] hover:text-[#DCDAEE]">
              Configure feeds →
            </Link>
          </div>
        </div>

        {/* Sponsor Status Module Panel (#7F557D) */}
        <div className="flex flex-col overflow-hidden rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#7F557D] bg-[#1E1D1B]">
          <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 text-[#C9A0C7]" />
              <span className="text-sm font-semibold text-zinc-100">
                Sponsor Status
              </span>
              <span className="rounded border border-[#7F557D]/60 bg-[#7F557D]/25 px-1.5 py-0.5 font-mono text-[10px] text-[#DEC0DC]">
                STANDBY
              </span>
            </div>
            <Link
              to="/status"
              className="btn-chrome inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-100"
            >
              OPEN MODULE
              <ArrowUpRight className="h-3 w-3 text-[#C9A0C7]" />
            </Link>
          </div>

          <div className="divide-y divide-[#2F2D2A]/80">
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

          <div className="mt-auto flex items-center justify-between border-t border-[#2F2D2A] bg-[#151412] px-4 py-2 font-mono text-[11px] text-zinc-400">
            <span>/api/status</span>
            <Link to="/status" className="text-[#C9A0C7] hover:text-[#E8CEE6]">
              Inspect brands & alerts →
            </Link>
          </div>
        </div>
      </section>
    </div>
  );
}
