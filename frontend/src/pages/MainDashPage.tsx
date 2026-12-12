import { Link } from "react-router-dom";
import {
  Activity,
  ArrowRight,
  BellRing,
  Camera,
  CheckCircle2,
  Radio,
  ShieldCheck,
  Sparkles,
  Tv,
  Users,
} from "lucide-react";
import type { SystemLinkState } from "../hooks/useSystemLink";

interface MainDashPageProps {
  system: SystemLinkState;
}

const KPI_SLOTS = [
  {
    label: "Active Feeds",
    source: "Waiting for CV",
    icon: Tv,
    accent: "text-cyan-400",
  },
  {
    label: "Monitored Brands",
    source: "Waiting for Status",
    icon: ShieldCheck,
    accent: "text-emerald-400",
  },
  {
    label: "Contract Health",
    source: "Waiting for Status",
    icon: CheckCircle2,
    accent: "text-emerald-400",
  },
  {
    label: "Open Alerts & AI Tips",
    source: "Waiting for CV + Status",
    icon: BellRing,
    accent: "text-amber-400",
  },
];

export function MainDashPage({ system }: MainDashPageProps) {
  return (
    <div className="space-y-6">
      {/* Compact Mission Header */}
      <section className="flex flex-col justify-between gap-4 rounded-2xl border border-slate-800/90 bg-[#0D1422]/90 p-6 sm:flex-row sm:items-center">
        <div>
          <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-slate-700/80 bg-slate-900/90 px-3 py-1 font-mono text-[11px] text-slate-300">
            <Radio className="h-3.5 w-3.5 text-cyan-400" />
            MAIN DASH · CENTRAL BRIDGE
          </div>
          <h2 className="text-2xl font-semibold tracking-tight text-white">
            Hackstage Control Center
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-slate-400">
            Phase 1 bridge connecting the <span className="text-cyan-300">Computer Vision</span>{" "}
            monitoring engine and <span className="text-emerald-300">Sponsor Status</span>{" "}
            tracker. Live cross-module statistics and AI notifications will light up here once
            both engines are built.
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <Link
            to="/cv"
            className="inline-flex items-center gap-2 rounded-lg border border-cyan-500/40 bg-cyan-500/10 px-4 py-2 text-sm font-medium text-cyan-200 transition hover:bg-cyan-500/20"
          >
            <Camera className="h-4 w-4" />
            Open CV
          </Link>
          <Link
            to="/status"
            className="inline-flex items-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-2 text-sm font-medium text-emerald-200 transition hover:bg-emerald-500/20"
          >
            <ShieldCheck className="h-4 w-4" />
            Open Status
          </Link>
        </div>
      </section>

      {/* Primary Bridge Cards: Computer Vision & Status */}
      <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Computer Vision Bridge Card */}
        <Link
          to="/cv"
          className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0E1625] p-6 transition-all hover:border-cyan-500/50 hover:shadow-[0_0_32px_rgba(34,211,238,0.12)]"
        >
          <div>
            <div className="mb-4 flex items-center justify-between">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
                <Camera className="h-5 w-5" />
              </div>
              <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 font-mono text-[11px] text-cyan-300">
                MODULE 01 · CV
              </span>
            </div>

            <h3 className="text-xl font-semibold text-white">
              Computer Vision
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Monitors live venue CCTVs, YouTube livestreams, and event social media
              channels (posts, TikToks, and tagged posts) to detect sponsor logos,
              screentime, stand traffic, and shoutouts.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              {[
                "CCTV Feeds",
                "YouTube Livestreams",
                "Social Pages & Posts",
                "TikToks",
                "Tagged Posts",
              ].map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1 font-mono text-[11px] text-slate-300"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-slate-800/80 pt-4">
            <span className="font-mono text-xs text-slate-500">
              /api/cv · Stub Ready
            </span>
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-cyan-300 transition-transform group-hover:translate-x-1">
              Launch Computer Vision
              <ArrowRight className="h-4 w-4" />
            </span>
          </div>
        </Link>

        {/* Sponsor Status Bridge Card */}
        <Link
          to="/status"
          className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border border-slate-800/90 bg-[#0E1625] p-6 transition-all hover:border-emerald-500/50 hover:shadow-[0_0_32px_rgba(16,185,129,0.12)]"
        >
          <div>
            <div className="mb-4 flex items-center justify-between">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-emerald-400">
                <ShieldCheck className="h-5 w-5" />
              </div>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-[11px] text-emerald-300">
                MODULE 02 · STATUS
              </span>
            </div>

            <h3 className="text-xl font-semibold text-white">
              Sponsor Status
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">
              Tracks every collaborating event brand in real time — exposure score, logo
              screentime, audio shoutouts, stand visitors, contract obligation progress,
              plus a live feedback & AI alert suggestion log.
            </p>

            <div className="mt-4 flex flex-wrap gap-2">
              {[
                "Exposure Score",
                "Logo Screentime",
                "Audio Shoutouts",
                "Stand People",
                "Contract Obligations",
                "AI Alert Suggestions",
              ].map((tag) => (
                <span
                  key={tag}
                  className="rounded-md border border-slate-800 bg-slate-900/90 px-2.5 py-1 font-mono text-[11px] text-slate-300"
                >
                  {tag}
                </span>
              ))}
            </div>
          </div>

          <div className="mt-6 flex items-center justify-between border-t border-slate-800/80 pt-4">
            <span className="font-mono text-xs text-slate-500">
              /api/status · Stub Ready
            </span>
            <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-300 transition-transform group-hover:translate-x-1">
              Launch Sponsor Status
              <ArrowRight className="h-4 w-4" />
            </span>
          </div>
        </Link>
      </section>

      {/* Placeholder KPI Strip (Wired in Phase 3) */}
      <section>
        <div className="mb-3 flex items-center justify-between">
          <h3 className="font-mono text-xs uppercase tracking-widest text-slate-400">
            Cross-Module Statistics (Phase 3 Slots)
          </h3>
          <span className="font-mono text-[11px] text-slate-500">
            Auto-populates once CV & Status emit live data
          </span>
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {KPI_SLOTS.map((kpi) => {
            const Icon = kpi.icon;
            return (
              <div
                key={kpi.label}
                className="rounded-xl border border-dashed border-slate-800 bg-[#0B111D]/80 p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-slate-400">
                    {kpi.label}
                  </span>
                  <Icon className={`h-4 w-4 ${kpi.accent} opacity-75`} />
                </div>
                <div className="mt-3 font-mono text-2xl font-semibold text-slate-600 tabular-nums">
                  --
                </div>
                <div className="mt-2 inline-flex items-center gap-1.5 rounded bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-500">
                  <Activity className="h-3 w-3" />
                  {kpi.source}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Placeholder Live Notifications & AI Suggestions Feed */}
      <section className="rounded-2xl border border-dashed border-slate-800 bg-[#0B111D]/80 p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800/80 pb-4">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-amber-400" />
            <h3 className="text-sm font-semibold text-slate-200">
              Live Notifications & AI Suggestions
            </h3>
          </div>
          <div className="flex items-center gap-2 font-mono text-[11px]">
            <span
              className={`rounded-full border px-2.5 py-0.5 ${
                system.wsOnline
                  ? "border-cyan-500/30 bg-cyan-500/10 text-cyan-300"
                  : "border-slate-700 bg-slate-900 text-slate-500"
              }`}
            >
              {system.wsOnline
                ? `WS /ws/events CONNECTED (${system.lastWsEvent ?? "ready"})`
                : "WS /ws/events WAITING"}
            </span>
          </div>
        </div>

        <div className="flex flex-col items-center justify-center py-10 text-center">
          <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full border border-slate-800 bg-slate-900/90 text-slate-500">
            <Users className="h-5 w-5" />
          </div>
          <p className="text-sm font-medium text-slate-300">
            Waiting for Computer Vision & Status modules
          </p>
          <p className="mt-1 max-w-md text-xs text-slate-500">
            Once CV detections and Brand Status rules are active, real-time contract
            alerts, exposure milestones, and actionable AI suggestions will stream into
            this feed automatically.
          </p>
        </div>
      </section>
    </div>
  );
}
