import { useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import { AlertTriangle, ChevronDown, ChevronUp, X } from "lucide-react";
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
  const [isOpen, setIsOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      setClock(formatClock(new Date().toISOString()));
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    if (!isOpen) return;

    function handleMouseDown(event: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(event.target as Node)
      ) {
        setIsOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setIsOpen(false);
      }
    }

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const alerts = system.summary?.recent_alerts ?? [];
  const alertCount = alerts.length + system.liveEvents.length;

  return (
    <div className="flex min-h-screen flex-col bg-[#171614] text-zinc-100">
      {/* Compact Top Bar */}
      <header className="sticky top-0 z-10 flex h-12 shrink-0 items-center justify-between border-b border-[#2F2D2A] bg-[#121110]/95 px-6 backdrop-blur">
        <div className="flex items-center gap-3">
          <Link to="/" className="flex items-center gap-2">
            <SponsurfLogo className="h-7 w-7" />
            <span className="text-[13px] font-semibold tracking-tight text-zinc-100">
              SPONSURF
            </span>
          </Link>
          <span className="font-mono text-xs text-zinc-500">/</span>
          <span className="font-mono text-xs font-medium text-zinc-400">
            {crumb}
          </span>
        </div>

        <div className="flex items-center gap-4 font-mono text-[11px]">
          <div className="flex items-center gap-2 text-zinc-400">
            <span
              className={`h-2 w-2 rounded-full ${
                system.apiOnline && system.wsOnline
                  ? "bg-[#726E97]"
                  : "bg-zinc-500"
              }`}
            />
            <span>
              {system.apiOnline && system.wsOnline ? "SYNCED" : "CONNECTING"}
            </span>
          </div>
          <div className="h-4 w-px bg-[#2F2D2A]" />
          <span className="text-zinc-400 tabular-nums">{clock}</span>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 p-6">
        <div className="mx-auto max-w-6xl">
          <Outlet />
        </div>
      </main>

      {/* Floating Bottom-Right Alerts Overlay */}
      <div
        ref={containerRef}
        className="fixed right-5 bottom-5 z-50 flex flex-col items-end"
      >
        {isOpen && (
          <div
            role="dialog"
            aria-label="Alerts and Live Feed"
            className="mb-2 flex max-h-[70vh] w-[360px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-md border border-[#2F2D2A] bg-[#121110] shadow-xl"
          >
            {/* Compact Header Bar */}
            <div className="flex shrink-0 items-center justify-between border-b border-[#2F2D2A] bg-[#1E1D1B] px-3 py-2.5">
              <span className="text-xs font-medium text-zinc-100">
                Alerts &amp; Live Feed
              </span>

              <div className="flex items-center gap-3 font-mono text-[11px]">
                <span
                  className="flex items-center gap-1.5 text-zinc-400"
                  title={system.apiOnline ? "REST API UP" : "REST API DOWN"}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      system.apiOnline ? "bg-[#7F557D]" : "bg-zinc-600"
                    }`}
                  />
                  <span>REST</span>
                </span>
                <span
                  className="flex items-center gap-1.5 text-zinc-400"
                  title={system.wsOnline ? "WebSocket LIVE" : "WebSocket WAIT"}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      system.wsOnline ? "bg-[#726E97]" : "bg-zinc-600"
                    }`}
                  />
                  <span>WS</span>
                </span>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close alerts"
                  className="rounded p-0.5 text-zinc-400 transition-colors hover:bg-[#2A2926] hover:text-zinc-100"
                >
                  <X className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>

            {/* Scrollable Alerts & Live Feed */}
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {alerts.length === 0 && system.liveEvents.length === 0 ? (
                <div className="rounded-md border border-[#2F2D2A] bg-[#1E1D1B] p-4 text-center">
                  <div className="text-xs font-medium text-zinc-300">
                    No active alerts or live events
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-zinc-500">
                    {system.wsOnline
                      ? "ws.connected — listening on /ws/events"
                      : "ws.waiting — connecting to :8000"}
                  </p>
                </div>
              ) : (
                <>
                  {/* Open Alerts from Status Engine */}
                  {alerts.map((alert) => {
                    const sevClass =
                      alert.severity === "critical"
                        ? "border-rose-500/50 bg-rose-500/15 text-rose-300"
                        : alert.severity === "warning"
                          ? "border-amber-500/50 bg-amber-500/15 text-amber-300"
                          : "border-[#2F2D2A] bg-[#242320] text-zinc-400";
                    return (
                      <div
                        key={alert.id}
                        className="rounded-md border border-[#2F2D2A] bg-[#1E1D1B] p-3"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                          <span className={`rounded border px-2 py-1 ${sevClass}`}>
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
                          <div className="mt-2 rounded border border-[#2F2D2A] bg-[#242320] px-2 py-2 text-[11px] text-zinc-400">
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
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="rounded border border-[#2F2D2A] bg-[#242320] px-2 py-1 text-zinc-400">
                          {ev.module}
                        </span>
                        <span className="text-zinc-400 tabular-nums">
                          {formatClock(ev.timestamp)}
                        </span>
                      </div>
                      <div className="mt-2 text-xs font-medium text-zinc-100">
                        {ev.title}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-zinc-400">
                        {ev.message}
                      </p>
                      {ev.module === "LEARN" && (
                        <Link
                          to="/learning"
                          onClick={() => setIsOpen(false)}
                          className="mt-2 inline-flex items-center rounded border border-[#2F2D2A] bg-[#242320] px-2 py-1 font-mono text-[11px] text-zinc-100 transition-colors hover:border-[#3F3D38] hover:bg-[#2A2926]"
                        >
                          Open Self-Improvement →
                        </Link>
                      )}
                    </div>
                  ))}
                </>
              )}
            </div>
          </div>
        )}

        {/* Collapsed / Trigger Button */}
        <div className="relative">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-1.5 left-1/2 h-3 w-4/5 -translate-x-1/2 rounded-full bg-[#726E97]/85 blur-md"
          />
          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            aria-expanded={isOpen}
            aria-label="Toggle alerts and live feed"
            className="relative flex items-center gap-2.5 rounded-md border border-[#726E97]/65 bg-[#1E1D1B] px-4 py-2.5 text-zinc-100 transition-colors hover:border-[#726E97] hover:bg-[#2A2926]"
          >
            <AlertTriangle className="h-4 w-4 text-zinc-300" strokeWidth={1.5} />
            <span className="font-mono text-xs font-semibold tracking-wider">
              ALERTS
            </span>
            <span
              className={`flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 font-mono text-[11px] font-semibold tabular-nums ${
                alertCount > 0
                  ? "bg-rose-500 text-white"
                  : "bg-[#2F2D2A] text-zinc-400"
              }`}
            >
              {alertCount}
            </span>
            {isOpen ? (
              <ChevronDown className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
            ) : (
              <ChevronUp className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
