import { Link } from "react-router-dom";
import { ArrowUpRight, Camera, ShieldCheck } from "lucide-react";
import type { SystemLinkState } from "../hooks/useSystemLink";

interface MainDashPageProps {
  system: SystemLinkState;
}

const KPI_CELLS = [
  { label: "ACTIVE FEEDS", value: "--", source: "CV", dot: "bg-blue-400" },
  { label: "PARTNER BRANDS", value: "--", source: "STATUS", dot: "bg-violet-400" },
  { label: "AVG CONTRACT PROGRESS", value: "--", source: "STATUS", dot: "bg-indigo-400" },
  { label: "OPEN ALERTS", value: "--", source: "CV + STATUS", dot: "bg-slate-400" },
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

export function MainDashPage({ system }: MainDashPageProps) {
  const nowStr = new Date().toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-zinc-800/90 pb-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-white">
            Main Dash
          </h1>
          <p className="mt-0.5 text-xs text-zinc-400">
            Central bridge between Computer Vision feeds and Sponsor Status. Aggregated
            statistics and alerts will bind here automatically.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <Link
            to="/cv"
            className="btn-chrome-cobalt inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium text-blue-100"
          >
            <Camera className="h-3.5 w-3.5 text-blue-300" />
            Computer Vision
            <ArrowUpRight className="h-3.5 w-3.5 text-blue-300/80" />
          </Link>
          <Link
            to="/status"
            className="btn-chrome-violet inline-flex items-center gap-1.5 rounded-md px-3.5 py-1.5 text-xs font-medium text-violet-100"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-violet-300" />
            Status
            <ArrowUpRight className="h-3.5 w-3.5 text-violet-300/80" />
          </Link>
        </div>
      </div>

      {/* Unified 4-Cell Telemetry Strip */}
      <section className="grid grid-cols-2 divide-y divide-zinc-800/90 overflow-hidden rounded-lg border border-zinc-800/90 bg-[#111114] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {KPI_CELLS.map((cell) => (
          <div key={cell.label} className="px-4 py-3.5">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 font-mono text-[10px] tracking-wider text-zinc-400">
                <span className={`h-1.5 w-1.5 rounded-full ${cell.dot} opacity-85`} />
                {cell.label}
              </span>
              <span className="font-mono text-[10px] text-zinc-600">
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
        {/* Computer Vision Module Panel */}
        <div className="flex flex-col overflow-hidden rounded-lg border border-zinc-800/90 border-t-2 border-t-blue-500/80 bg-[#111114]">
          <div className="flex items-center justify-between border-b border-zinc-800/90 bg-[#141418] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <Camera className="h-4 w-4 text-blue-400" />
              <span className="text-sm font-semibold text-zinc-100">
                Computer Vision
              </span>
              <span className="rounded border border-blue-500/30 bg-blue-500/10 px-1.5 py-0.5 font-mono text-[10px] text-blue-300">
                STANDBY
              </span>
            </div>
            <Link
              to="/cv"
              className="btn-chrome inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-100"
            >
              OPEN MODULE
              <ArrowUpRight className="h-3 w-3 text-blue-300" />
            </Link>
          </div>

          <div className="divide-y divide-zinc-800/70">
            {CV_CHANNELS.map((ch) => (
              <div
                key={ch.name}
                className="flex items-center justify-between px-4 py-2.5 text-xs"
              >
                <div>
                  <div className="font-medium text-zinc-200">{ch.name}</div>
                  <div className="font-mono text-[10px] text-zinc-500">
                    {ch.route}
                  </div>
                </div>
                <span className="flex items-center gap-1.5 font-mono text-[10px] text-zinc-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-600" />
                  {ch.status}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-auto flex items-center justify-between border-t border-zinc-800/90 bg-[#0E0E11] px-4 py-2 font-mono text-[11px] text-zinc-500">
            <span>/api/cv</span>
            <Link to="/cv" className="text-blue-300/90 hover:text-blue-200">
              Configure feeds →
            </Link>
          </div>
        </div>

        {/* Sponsor Status Module Panel */}
        <div className="flex flex-col overflow-hidden rounded-lg border border-zinc-800/90 border-t-2 border-t-violet-500/80 bg-[#111114]">
          <div className="flex items-center justify-between border-b border-zinc-800/90 bg-[#141418] px-4 py-3">
            <div className="flex items-center gap-2.5">
              <ShieldCheck className="h-4 w-4 text-violet-400" />
              <span className="text-sm font-semibold text-zinc-100">
                Sponsor Status
              </span>
              <span className="rounded border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 font-mono text-[10px] text-violet-300">
                STANDBY
              </span>
            </div>
            <Link
              to="/status"
              className="btn-chrome inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono text-[11px] font-medium text-zinc-100"
            >
              OPEN MODULE
              <ArrowUpRight className="h-3 w-3 text-violet-300" />
            </Link>
          </div>

          <div className="divide-y divide-zinc-800/70">
            {STATUS_STREAMS.map((row) => (
              <div
                key={row.name}
                className="flex items-center justify-between px-4 py-2.5 text-xs"
              >
                <div>
                  <div className="font-medium text-zinc-200">{row.name}</div>
                  <div className="font-mono text-[10px] text-zinc-500">
                    {row.metric}
                  </div>
                </div>
                <span className="flex items-center gap-1.5 font-mono text-[10px] text-zinc-500">
                  <span className="h-1.5 w-1.5 rounded-full bg-zinc-600" />
                  {row.status}
                </span>
              </div>
            ))}
          </div>

          <div className="mt-auto flex items-center justify-between border-t border-zinc-800/90 bg-[#0E0E11] px-4 py-2 font-mono text-[11px] text-zinc-500">
            <span>/api/status</span>
            <Link to="/status" className="text-violet-300/90 hover:text-violet-200">
              Inspect brands & alerts →
            </Link>
          </div>
        </div>
      </section>

      {/* Event & Notification Stream Table */}
      <section className="overflow-hidden rounded-lg border border-zinc-800/90 bg-[#111114]">
        <div className="flex items-center justify-between border-b border-zinc-800/90 bg-[#141418] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
              Notifications & Event Stream
            </span>
          </div>
          <span className="font-mono text-[10px] text-zinc-400">
            {system.wsOnline
              ? `WS /ws/events · ${system.lastWsEvent ?? "connected"}`
              : "WS /ws/events · disconnected"}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left font-mono text-xs">
            <thead>
              <tr className="border-b border-zinc-800/80 text-[10px] uppercase tracking-wider text-zinc-500">
                <th className="w-24 px-4 py-2 font-medium">Time</th>
                <th className="w-24 px-4 py-2 font-medium">Module</th>
                <th className="w-40 px-4 py-2 font-medium">Event</th>
                <th className="px-4 py-2 font-medium">Detail</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/60 text-[11px]">
              <tr className="text-zinc-300">
                <td className="px-4 py-2.5 text-zinc-500 tabular-nums">{nowStr}</td>
                <td className="px-4 py-2.5">
                  <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-[10px] text-indigo-300">
                    SYS
                  </span>
                </td>
                <td className="px-4 py-2.5 text-zinc-100">
                  {system.wsOnline ? "ws.connected" : "ws.waiting"}
                </td>
                <td className="px-4 py-2.5 text-zinc-400">
                  {system.wsOnline
                    ? "Bridge linked to FastAPI event bus. Awaiting CV detections and Status alerts."
                    : "Waiting for FastAPI backend on 127.0.0.1:8000."}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
