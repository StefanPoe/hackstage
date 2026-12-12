import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { Bell } from "lucide-react";
import type { SystemLinkState } from "../hooks/useSystemLink";

interface LayoutProps {
  system: SystemLinkState;
}

function routeBreadcrumb(pathname: string) {
  if (pathname.startsWith("/cv")) return "computer-vision";
  if (pathname.startsWith("/status")) return "status";
  return "main-dash";
}

export function Layout({ system }: LayoutProps) {
  const location = useLocation();
  const crumb = routeBreadcrumb(location.pathname);
  const [clock, setClock] = useState(() =>
    new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }),
  );
  const [connectedAt] = useState(() =>
    new Date().toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    }),
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setClock(
        new Date().toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
          second: "2-digit",
          hour12: false,
        }),
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const alerts = system.summary?.recent_alerts ?? [];

  return (
    <div className="flex min-h-screen bg-[#09090B] text-zinc-100">
      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Bar */}
        <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center justify-between border-b border-zinc-800/90 bg-[#09090B]/95 px-6 backdrop-blur">
          <div className="flex items-center gap-3">
            <Link to="/" className="flex items-center gap-2.5">
              <div className="chrome-mark flex h-6 w-6 items-center justify-center rounded font-mono text-[11px] font-bold text-zinc-950">
                S
              </div>
              <span className="text-[13px] font-semibold tracking-wider text-zinc-100">
                SPONSURF
              </span>
            </Link>
            <span className="font-mono text-xs text-zinc-700">/</span>
            <span className="font-mono text-xs font-medium text-zinc-400">
              {crumb}
            </span>
          </div>

          <div className="flex items-center gap-4 font-mono text-[11px]">
            <div className="flex items-center gap-2 text-zinc-300">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  system.apiOnline && system.wsOnline
                    ? "bg-sky-400"
                    : "bg-zinc-600"
                }`}
              />
              <span>
                {system.apiOnline && system.wsOnline ? "SYNCED" : "CONNECTING"}
              </span>
            </div>
            <div className="h-3.5 w-px bg-zinc-800" />
            <span className="text-zinc-300 tabular-nums">{clock}</span>
          </div>
        </header>

        <main className="flex-1 p-6">
          <div className="mx-auto max-w-5xl">
            <Outlet />
          </div>
        </main>
      </div>

      {/* Right Sidebar: Live Notification Log */}
      <aside className="sticky top-0 flex h-screen w-80 shrink-0 flex-col border-l border-zinc-800/90 bg-[#0D0D10]">
        {/* Notification Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-zinc-800/90 px-4">
          <div className="flex items-center gap-2">
            <Bell className="h-3.5 w-3.5 text-indigo-400" />
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-200">
              Notification Log
            </span>
          </div>
          <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 font-mono text-[10px] text-indigo-300 tabular-nums">
            {alerts.length + 1}
          </span>
        </div>

        {/* Live Feed Stream */}
        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          {alerts.map((alert) => (
            <div
              key={alert.id}
              className="rounded-md border border-zinc-800 bg-[#111114] p-3"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                <span className="rounded border border-violet-500/30 bg-violet-500/10 px-1.5 py-0.5 uppercase text-violet-300">
                  {alert.source_module}
                </span>
                <span className="text-zinc-500 tabular-nums">
                  {new Date(alert.created_at).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                    second: "2-digit",
                    hour12: false,
                  })}
                </span>
              </div>
              <div className="mt-2 text-xs font-medium text-zinc-100">
                {alert.title}
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                {alert.message}
              </p>
              {alert.suggestion && (
                <div className="mt-2 rounded border border-indigo-500/20 bg-indigo-500/5 px-2 py-1.5 text-[11px] text-indigo-200">
                  {alert.suggestion}
                </div>
              )}
            </div>
          ))}

          {/* Real System Event Entry */}
          <div className="rounded-md border border-zinc-800/90 bg-[#111114] p-3">
            <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
              <span className="rounded border border-indigo-500/30 bg-indigo-500/10 px-1.5 py-0.5 text-indigo-300">
                SYS
              </span>
              <span className="text-zinc-500 tabular-nums">{connectedAt}</span>
            </div>
            <div className="mt-2 font-mono text-[11px] font-medium text-zinc-200">
              {system.wsOnline ? "ws.connected" : "ws.waiting"}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
              {system.wsOnline
                ? "Linked to /ws/events. Live CV hits, brand status updates, and AI suggestions will stream here."
                : "Connecting to FastAPI backend on 127.0.0.1:8000..."}
            </p>
          </div>
        </div>

        {/* Compact Backend Link Footer */}
        <div className="border-t border-zinc-800/90 p-3">
          <div className="rounded-md border border-zinc-800 bg-[#111114] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-500">
                Backend Link
              </span>
              <span className="font-mono text-[10px] text-zinc-600">:8000</span>
            </div>
            <div className="space-y-1.5 font-mono text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">REST API</span>
                <span className="flex items-center gap-1.5 text-zinc-200">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      system.apiOnline ? "bg-sky-400" : "bg-zinc-600"
                    }`}
                  />
                  {system.apiOnline ? "UP" : "DOWN"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">WebSocket</span>
                <span className="flex items-center gap-1.5 text-zinc-200">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      system.wsOnline ? "bg-indigo-400" : "bg-zinc-600"
                    }`}
                  />
                  {system.wsOnline ? "LIVE" : "WAIT"}
                </span>
              </div>
            </div>
          </div>
        </div>
      </aside>
    </div>
  );
}
