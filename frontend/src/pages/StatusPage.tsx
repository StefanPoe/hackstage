import { Link } from "react-router-dom";
import { ArrowLeft, ShieldCheck } from "lucide-react";

const STATUS_MODULES = [
  {
    id: "01",
    title: "Partner Brands & Contract Obligations",
    endpoint: "GET /api/status/brands",
    detail:
      "Per-brand exposure score, logo screentime, audio shoutouts, stand visitors, and real-time deliverable completion %.",
  },
  {
    id: "02",
    title: "Live Feedback Log",
    endpoint: "WS /ws/events (status.*)",
    detail:
      "Real-time operational log recording every brand visibility milestone and event floor signal.",
  },
  {
    id: "03",
    title: "Alert Log & AI Suggestions",
    endpoint: "GET /api/status/alerts",
    detail:
      "Automated alerts and corrective recommendations generated from cross-module CV and contract data.",
  },
];

export function StatusPage() {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/90 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded border border-zinc-700 bg-zinc-900 text-zinc-200">
            <ShieldCheck className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-white">
              Sponsor Status
            </h1>
            <p className="text-xs text-zinc-400">
              Brand obligations, live feedback, and alert engine (stub ready for Phase 2 build).
            </p>
          </div>
        </div>

        <Link
          to="/"
          className="inline-flex items-center gap-1.5 rounded-md border border-zinc-700 bg-zinc-900 px-3 py-1.5 font-mono text-xs text-zinc-200 transition-colors hover:border-zinc-500 hover:bg-zinc-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Main Dash
        </Link>
      </div>

      <div className="overflow-hidden rounded-lg border border-zinc-800/90 bg-[#111114]">
        <div className="border-b border-zinc-800/90 bg-[#141418] px-4 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
          Planned Status Modules
        </div>
        <div className="divide-y divide-zinc-800/70">
          {STATUS_MODULES.map((m) => (
            <div
              key={m.id}
              className="flex flex-col justify-between gap-2 px-4 py-3.5 sm:flex-row sm:items-center"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-zinc-500">{m.id}</span>
                  <span className="text-sm font-medium text-zinc-100">{m.title}</span>
                </div>
                <p className="mt-0.5 text-xs text-zinc-400">{m.detail}</p>
              </div>
              <code className="shrink-0 rounded border border-zinc-800 bg-[#0B0B0D] px-2.5 py-1 font-mono text-[11px] text-zinc-400">
                {m.endpoint}
              </code>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
