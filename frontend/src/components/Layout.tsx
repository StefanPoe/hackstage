import { useEffect, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import {
  Activity,
  Camera,
  LayoutDashboard,
  Radio,
  ShieldCheck,
  Wifi,
  WifiOff,
} from "lucide-react";
import type { SystemLinkState } from "../hooks/useSystemLink";

interface LayoutProps {
  system: SystemLinkState;
}

const NAV_ITEMS = [
  {
    to: "/",
    label: "Main Dash",
    sub: "Bridge & Overview",
    icon: LayoutDashboard,
    badge: "Bridge",
    accent: "text-slate-200",
  },
  {
    to: "/cv",
    label: "Computer Vision",
    sub: "CCTV · Live · Social",
    icon: Camera,
    badge: "Phase 2",
    accent: "text-cyan-400",
  },
  {
    to: "/status",
    label: "Status",
    sub: "Brands · Alerts · AI",
    icon: ShieldCheck,
    badge: "Phase 2",
    accent: "text-emerald-400",
  },
];

function routeMeta(pathname: string) {
  if (pathname.startsWith("/cv")) {
    return { title: "Computer Vision", section: "MONITORING ENGINE" };
  }
  if (pathname.startsWith("/status")) {
    return { title: "Sponsor Status", section: "OBLIGATIONS & ALERTS" };
  }
  return { title: "Main Dash", section: "COMMAND BRIDGE" };
}

export function Layout({ system }: LayoutProps) {
  const location = useLocation();
  const meta = routeMeta(location.pathname);
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setClock(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
        }),
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  return (
    <div className="flex min-h-screen text-slate-100">
      {/* Left Navigation Sidebar */}
      <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col border-r border-slate-800/80 bg-[#0A101B]/95 backdrop-blur-md">
        <div className="flex items-center gap-3 border-b border-slate-800/80 px-5 py-5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-cyan-500/30 bg-cyan-500/10 text-cyan-400 shadow-[0_0_20px_rgba(34,211,238,0.15)]">
            <Radio className="h-5 w-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold tracking-wide text-white">
                HACKSTAGE
              </span>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-medium text-cyan-300">
                v0.1
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Sponsor Broadcast Control
            </p>
          </div>
        </div>

        <nav className="flex-1 space-y-1.5 px-3 py-4">
          <div className="px-2 pb-1.5 font-mono text-[10px] uppercase tracking-widest text-slate-500">
            Workspaces
          </div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                className={({ isActive }) =>
                  [
                    "group flex items-center justify-between rounded-lg border px-3 py-2.5 transition-all",
                    isActive
                      ? "border-slate-700/90 bg-slate-800/75 text-white shadow-sm"
                      : "border-transparent text-slate-400 hover:border-slate-800 hover:bg-slate-900/60 hover:text-slate-200",
                  ].join(" ")
                }
              >
                <div className="flex items-center gap-3">
                  <Icon className={`h-4 w-4 ${item.accent}`} />
                  <div>
                    <div className="text-sm font-medium leading-tight">
                      {item.label}
                    </div>
                    <div className="text-[11px] text-slate-500">{item.sub}</div>
                  </div>
                </div>
                <span className="rounded-md border border-slate-700/70 bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                  {item.badge}
                </span>
              </NavLink>
            );
          })}
        </nav>

        {/* Bottom Telemetry Pipe Status */}
        <div className="border-t border-slate-800/80 p-4">
          <div className="rounded-xl border border-slate-800/90 bg-[#0D1524] p-3">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
                System Link
              </span>
              <Activity className="h-3.5 w-3.5 text-slate-500" />
            </div>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-slate-400">FastAPI</span>
                <span
                  className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${
                    system.apiOnline ? "text-emerald-400" : "text-amber-400"
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      system.apiOnline
                        ? "bg-emerald-400 shadow-[0_0_8px_#34d399]"
                        : "bg-amber-400"
                    }`}
                  />
                  {system.apiOnline ? "ONLINE" : "OFFLINE"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-slate-400">Event Bus</span>
                <span
                  className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${
                    system.wsOnline ? "text-cyan-400" : "text-slate-500"
                  }`}
                >
                  {system.wsOnline ? (
                    <Wifi className="h-3 w-3" />
                  ) : (
                    <WifiOff className="h-3 w-3" />
                  )}
                  {system.wsOnline ? "WS LIVE" : "WAITING"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </aside>

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Broadcast Bar */}
        <header className="flex h-16 shrink-0 items-center justify-between border-b border-slate-800/80 bg-[#090F1A]/85 px-6 backdrop-blur-md">
          <div className="flex items-center gap-3">
            <span className="font-mono text-[11px] uppercase tracking-widest text-slate-500">
              {meta.section}
            </span>
            <span className="text-slate-700">/</span>
            <h1 className="text-base font-semibold text-white">{meta.title}</h1>
          </div>

          <div className="flex items-center gap-3">
            <span className="rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1 font-mono text-[11px] text-amber-300">
              PHASE 1 · BRIDGE SHELL
            </span>
            <div className="rounded-lg border border-slate-800 bg-[#0E1625] px-3 py-1 font-mono text-xs text-slate-300 tabular-nums">
              {clock}
            </div>
          </div>
        </header>

        <main className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-6xl">
            <Outlet />
          </div>
        </main>
      </div>
    </div>
  );
}
