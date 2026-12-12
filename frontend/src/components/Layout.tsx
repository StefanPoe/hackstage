import { useEffect, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { Bell } from "lucide-react";
import { SponsurfLogo } from "./SponsurfLogo";
import type { SystemLinkState } from "../hooks/useSystemLink";

interface LayoutProps {
  system: SystemLinkState;
}

function routeBreadcrumb(pathname: string) {
  if (pathname.startsWith("/cv")) return "computer-vision";
  if (pathname.startsWith("/channels")) return "channels";
  if (pathname.startsWith("/learning")) return "self-improvement";
  if (pathname.startsWith("/status")) return "brands";
  if (pathname.startsWith("/brands/")) return "brand-dash";
  return "main-dash";
}

function formatClock(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    return "--:--:--";
  }
}

export function Layout({ system }: LayoutProps) {
  const location = useLocation();
  const crumb = routeBreadcrumb(location.pathname);
  const [clock, setClock] = useState(() => formatClock(new Date().toISOString()));
  const [connectedAt] = useState(() => formatClock(new Date().toISOString()));

  useEffect(() => {
    const id = window.setInterval(() => {
      setClock(formatClock(new Date().toISOString()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const alerts = system.summary?.recent_alerts ?? [];
  const totalCount = alerts.length + system.liveEvents.length + 1;

  return (
    <div className="flex min-h-screen bg-[#171614] text-zinc-100">
      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Compact Top Bar */}
        <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center justify-between border-b border-[#2F2D2A] bg-[#121110]/95 px-6 backdrop-blur">
          <div className="flex items-center gap-3">
            <Link to="/" className="flex items-center gap-2.5">
              <SponsurfLogo className="h-7 w-7" />
              <span className="text-[13px] font-semibold tracking-wider text-zinc-100">
                SPONSURF
              </span>
            </Link>
            <span className="font-mono text-xs text-zinc-600">/</span>
            <span className="font-mono text-xs font-medium text-[#B4B0D6]">
              {crumb}
            </span>
          </div>

          <div className="flex items-center gap-4 font-mono text-[11px]">
            <div className="flex items-center gap-2 text-zinc-300">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  system.apiOnline && system.wsOnline
                    ? "bg-[#B4B0D6]"
                    : "bg-zinc-500"
                }`}
              />
              <span>
                {system.apiOnline && system.wsOnline ? "SYNCED" : "CONNECTING"}
              </span>
            </div>
            <div className="h-3.5 w-px bg-[#2F2D2A]" />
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
      <aside className="sticky top-0 flex h-screen w-80 shrink-0 flex-col border-l border-[#2F2D2A] bg-[#121110]">
        {/* Notification Header */}
        <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#2F2D2A] px-4">
          <div className="flex items-center gap-2">
            <Bell className="h-3.5 w-3.5 text-[#C9A0C7]" />
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-200">
              Notification Log
            </span>
          </div>
          <span className="rounded border border-[#7F557D]/60 bg-[#7F557D]/25 px-1.5 py-0.5 font-mono text-[10px] text-[#DEC0DC] tabular-nums">
            {totalCount}
          </span>
        </div>

        {/* Live Feed Stream */}
        <div className="flex-1 space-y-2 overflow-y-auto p-3">
          {/* Open Alerts from Status Engine */}
          {alerts.map((alert) => {
            const sevClass =
              alert.severity === "critical"
                ? "border-rose-500/50 bg-rose-500/15 text-rose-300"
                : alert.severity === "warning"
                  ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                  : "border-[#7F557D]/60 bg-[#7F557D]/25 text-[#DEC0DC]";
            return (
              <div
                key={alert.id}
                className="rounded-md border border-[#2F2D2A] bg-[#1E1D1B] p-3"
              >
                <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                  <span className={`rounded border px-1.5 py-0.5 uppercase ${sevClass}`}>
                    {alert.severity}
                  </span>
                  <span className="text-zinc-400 tabular-nums">
                    {formatClock(alert.created_at)}
                  </span>
                </div>
                <div className="mt-2 text-xs font-medium text-zinc-100">
                  {alert.title}
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                  {alert.message}
                </p>
                {alert.suggestion && (
                  <div className="mt-2 rounded border border-[#726E97]/50 bg-[#726E97]/20 px-2 py-1.5 text-[11px] text-[#CFCCE8]">
                    {alert.suggestion}
                  </div>
                )}
              </div>
            );
          })}

          {/* Real-time WebSocket Detections & Scan Events */}
          {system.liveEvents.map((ev) => (
            <div
              key={ev.id}
              className="rounded-md border border-[#2F2D2A] bg-[#1E1D1B] p-3"
            >
              <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
                <span className="rounded border border-[#726E97]/60 bg-[#726E97]/25 px-1.5 py-0.5 text-[#CFCCE8]">
                  {ev.module}
                </span>
                <span className="text-zinc-400 tabular-nums">
                  {formatClock(ev.timestamp)}
                </span>
              </div>
              <div className="mt-1.5 text-xs font-medium text-zinc-100">
                {ev.title}
              </div>
              <p className="mt-0.5 text-[11px] leading-relaxed text-zinc-400">
                {ev.message}
              </p>
              {ev.module === "LEARN" && (
                <Link
                  to="/learning"
                  className="mt-2 inline-flex items-center rounded border border-[#726E97]/50 bg-[#726E97]/20 px-2 py-0.5 font-mono text-[10px] text-[#E0DEF2] transition hover:border-[#B4B0D6]"
                >
                  Open Self-Improvement →
                </Link>
              )}
            </div>
          ))}

          {/* System Heartbeat Entry */}
          <div className="rounded-md border border-[#2F2D2A] bg-[#1E1D1B] p-3">
            <div className="flex items-center justify-between gap-2 font-mono text-[10px]">
              <span className="rounded border border-[#726E97]/60 bg-[#726E97]/25 px-1.5 py-0.5 text-[#CFCCE8]">
                SYS
              </span>
              <span className="text-zinc-400 tabular-nums">{connectedAt}</span>
            </div>
            <div className="mt-2 font-mono text-[11px] font-medium text-zinc-100">
              {system.wsOnline ? "ws.connected" : "ws.waiting"}
            </div>
            <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
              {system.wsOnline
                ? "Linked to /ws/events. Live CV hits, channel scrapes, and brand alerts stream here."
                : "Connecting to FastAPI backend on 127.0.0.1:8000..."}
            </p>
          </div>
        </div>

        {/* Compact Backend Link Footer */}
        <div className="border-t border-[#2F2D2A] p-3">
          <div className="rounded-md border border-[#2F2D2A] bg-[#1E1D1B] px-3 py-2.5 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
            <div className="mb-2 flex items-center justify-between">
              <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                Backend Link
              </span>
              <span className="font-mono text-[10px] text-zinc-500">:8000</span>
            </div>
            <div className="space-y-1.5 font-mono text-[11px]">
              <div className="flex items-center justify-between">
                <span className="text-zinc-400">REST API</span>
                <span className="flex items-center gap-1.5 text-zinc-200">
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      system.apiOnline ? "bg-[#C9A0C7]" : "bg-zinc-600"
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
                      system.wsOnline ? "bg-[#B4B0D6]" : "bg-zinc-600"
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
