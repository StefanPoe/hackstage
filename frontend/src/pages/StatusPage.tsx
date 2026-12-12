import { Link } from "react-router-dom";
import {
  ArrowLeft,
  BellRing,
  Building2,
  MessageSquareText,
  ShieldCheck,
} from "lucide-react";

const STATUS_LANES = [
  {
    title: "Partner Brands & Contract Obligations",
    desc: "Real-time brand progress cards: exposure score, logo screentime, audio shoutouts, stand visitor counts, and deliverable % against contract targets.",
    icon: Building2,
    endpoint: "GET /api/status/brands",
  },
  {
    title: "Live Feedback Log",
    desc: "Continuous operational stream logging every milestone, brand visibility update, and event floor signal in real time.",
    icon: MessageSquareText,
    endpoint: "WS /ws/events (status.*)",
  },
  {
    title: "AI Alert & Suggestion Log",
    desc: "Cross-module alerts with concrete recovery suggestions whenever a brand falls behind its contract targets.",
    icon: BellRing,
    endpoint: "GET /api/status/alerts",
  },
];

export function StatusPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-emerald-500/25 bg-[#0D1721] p-6">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <span className="font-mono text-[11px] uppercase tracking-wider text-emerald-300">
              PHASE 2 WORKSPACE · READY FOR BUILD
            </span>
            <h2 className="mt-1 text-xl font-semibold text-white">
              Sponsor Brand Status & Alert Engine
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              This stub is wired to the Main Dash bridge and FastAPI contract. Next step:
              implement brand obligation tracking, live feedback log, and AI alert suggestions.
            </p>
          </div>
        </div>

        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Main Dash
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {STATUS_LANES.map((lane) => {
          const Icon = lane.icon;
          return (
            <div
              key={lane.title}
              className="flex flex-col justify-between rounded-xl border border-dashed border-slate-800 bg-[#0B121E] p-5"
            >
              <div>
                <div className="mb-3 flex items-center gap-2.5 text-emerald-300">
                  <Icon className="h-4 w-4" />
                  <h3 className="text-sm font-semibold text-white">{lane.title}</h3>
                </div>
                <p className="text-xs leading-relaxed text-slate-400">{lane.desc}</p>
              </div>
              <div className="mt-4 rounded-md border border-slate-800/80 bg-slate-950/80 px-2.5 py-1.5 font-mono text-[11px] text-slate-400">
                {lane.endpoint}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
