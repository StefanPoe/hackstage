import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  ScrollText,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { SponsurfLogo } from "./SponsurfLogo";
import type { SystemLinkState } from "../hooks/useSystemLink";
import type { DashboardSummary } from "../types/contracts";

interface LayoutProps {
  system: SystemLinkState;
}

function routeBreadcrumb(pathname: string) {
  if (pathname.startsWith("/cv")) return "computer-vision";
  if (pathname.startsWith("/channels")) return "channels";
  if (pathname.startsWith("/learning")) return "self-improvement";
  if (pathname.startsWith("/logs")) return "logs";
  if (pathname.startsWith("/status")) return "brands";
  if (pathname.startsWith("/brands/")) return "brand-dash";
  return "operations-overview";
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
  const [navSummary, setNavSummary] = useState<DashboardSummary | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadNavSummary = useCallback(async () => {
    try {
      const res = await fetch("/api/dashboard/summary");
      if (!res.ok) return;
      setNavSummary((await res.json()) as DashboardSummary);
    } catch {
      // Non-blocking: falls back to system.summary
    }
  }, []);

  useEffect(() => {
    void loadNavSummary();
    const timer = window.setInterval(() => void loadNavSummary(), 10000);
    let ws: WebSocket | null = null;
    try {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);
      ws.onmessage = () => void loadNavSummary();
    } catch {
      ws = null;
    }
    return () => {
      window.clearInterval(timer);
      ws?.close();
    };
  }, [loadNavSummary]);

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

  const activeSummary = navSummary ?? system.summary;
  const openAlertsCount = activeSummary?.open_alerts ?? 0;
  const pendingReviewsCount = activeSummary?.pending_reviews_count ?? 0;
  const alerts = system.summary?.recent_alerts ?? [];
  const alertCount = alerts.length + system.liveEvents.length;
  const isSynced = system.apiOnline && system.wsOnline;

  return (
    <div className="flex min-h-screen flex-col text-zinc-100">
      {/* Frosted Obsidian Top Navigation Bar */}
      <header className="sticky top-0 z-40 flex h-[52px] shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#171614]/85 px-5 backdrop-blur-md sm:px-7">
        <div className="flex min-w-0 items-center gap-2.5">
          <Link to="/" className="flex shrink-0 items-center gap-2.5">
            <SponsurfLogo className="h-7 w-7" />
            <span className="text-[13.5px] font-bold tracking-[0.06em] text-zinc-100">
              SPONSURF
            </span>
          </Link>
          <span className="font-mono text-xs text-zinc-600">/</span>
          <span className="truncate font-mono text-xs font-medium text-zinc-400">
            {crumb}
          </span>
        </div>

        <div className="flex items-center gap-2.5">
          {/* SYNCED pulse pill + live Fira Code clock */}
          <div className="hidden h-[30px] items-center gap-2.5 rounded-[3px] border border-white/[0.07] bg-white/[0.025] px-2.5 font-mono text-[11px] sm:inline-flex">
            <span className="inline-flex items-center gap-2 font-medium tracking-[0.04em] text-zinc-200">
              <span className="relative flex h-2 w-2 items-center justify-center">
                {isSynced && (
                  <span className="absolute -inset-0.5 animate-ping rounded-full bg-[#80D39B]/55" />
                )}
                <span
                  className={`relative h-1.5 w-1.5 rounded-full ${
                    isSynced
                      ? "bg-[#80D39B] shadow-[0_0_8px_rgba(128,211,155,0.75)]"
                      : "bg-zinc-500"
                  }`}
                />
              </span>
              <span>{isSynced ? "SYNCED" : "CONNECTING"}</span>
            </span>
            <span className="h-3.5 w-px bg-white/[0.07]" />
            <span className="font-medium tracking-[0.02em] text-zinc-200 tabular-nums">
              {clock}
            </span>
          </div>

          {/* Compact flat-square Logs button */}
          <Link
            to="/logs"
            title="View live system feedback and alert logs"
            className={`inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-[3px] border px-2.5 font-mono text-[11.5px] font-medium text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors ${
              location.pathname.startsWith("/logs")
                ? "border-[#726E97]/70 bg-[#2B2926]"
                : "border-white/[0.07] bg-[#21201D] hover:border-white/[0.14] hover:bg-[#2B2926]"
            }`}
          >
            <ScrollText className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.75} />
            <span className="hidden md:inline">Logs</span>
            {openAlertsCount > 0 && (
              <span className="inline-flex h-[18px] min-w-[20px] items-center justify-center rounded-[2px] bg-[#7F557D] px-1.5 text-[10.5px] font-semibold leading-none text-white tabular-nums">
                {openAlertsCount}
              </span>
            )}
          </Link>

          {/* Compact flat-square Self-Improvement button */}
          <Link
            to="/learning"
            title="Review uncertain detections and train SPONSURF"
            className={`inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-[3px] border px-2.5 font-mono text-[11.5px] font-medium text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors ${
              location.pathname.startsWith("/learning")
                ? "border-[#726E97]/70 bg-[#2B2926]"
                : "border-white/[0.07] bg-[#21201D] hover:border-white/[0.14] hover:bg-[#2B2926]"
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.75} />
            <span className="hidden md:inline">Self-Improvement</span>
            {pendingReviewsCount > 0 && (
              <span className="inline-flex h-[18px] min-w-[20px] items-center justify-center rounded-[2px] bg-[#7F557D] px-1.5 text-[10.5px] font-semibold leading-none text-white tabular-nums">
                {pendingReviewsCount}
              </span>
            )}
          </Link>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 px-5 py-5 pb-16 sm:px-7">
        <div className="mx-auto max-w-[1384px]">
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
            className="mb-2.5 flex max-h-[70vh] w-[360px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-[4px] border border-white/[0.1] bg-[#171614]/95 shadow-[0_16px_40px_rgba(0,0,0,0.6)] backdrop-blur-md"
          >
            {/* Compact Header Bar */}
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.07] bg-[#1D1C1A]/90 px-3.5 py-2.5">
              <span className="text-xs font-semibold text-zinc-100">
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
                      system.wsOnline ? "bg-[#80D39B]" : "bg-zinc-600"
                    }`}
                  />
                  <span>WS</span>
                </span>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close alerts"
                  className="rounded p-0.5 text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100"
                >
                  <X className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>

            {/* Scrollable Alerts & Live Feed */}
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {alerts.length === 0 && system.liveEvents.length === 0 ? (
                <div className="rounded-[4px] border border-white/[0.07] bg-[#1D1C1A] p-4 text-center">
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
                        ? "border-[#E14D62]/50 bg-[#E14D62]/15 text-rose-300"
                        : alert.severity === "warning"
                          ? "border-[#7F557D]/60 bg-[#7F557D]/20 text-fuchsia-200"
                          : "border-white/[0.08] bg-[#242320] text-zinc-400";
                    return (
                      <div
                        key={alert.id}
                        className="rounded-[4px] border border-white/[0.07] bg-[#1D1C1A] p-3"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                          <span className={`rounded-[2px] border px-2 py-0.5 ${sevClass}`}>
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
                          <div className="mt-2 rounded-[3px] border border-white/[0.06] bg-[#242320] px-2.5 py-2 text-[11px] text-zinc-300">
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
                      className="rounded-[4px] border border-white/[0.07] bg-[#1D1C1A] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="rounded-[2px] border border-white/[0.08] bg-[#242320] px-2 py-0.5 text-zinc-300">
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
                          className="mt-2 inline-flex items-center rounded-[3px] border border-white/[0.08] bg-[#242320] px-2 py-1 font-mono text-[11px] text-zinc-100 transition-colors hover:border-[#726E97]/60 hover:bg-[#2A2926]"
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

        {/* Collapsed / Trigger Button — Frosted Obsidian Glass with centered #7F557D glow */}
        <div className="relative">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1 rounded-[5px] bg-[#7F557D]/55 blur-md"
          />
          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            aria-expanded={isOpen}
            aria-label="Toggle alerts and live feed"
            className="relative flex h-[38px] items-center gap-2.5 rounded-[4px] border border-[#7F557D]/65 bg-[#171614]/90 px-3.5 text-zinc-100 shadow-[0_0_24px_rgba(127,85,125,0.45),0_0_8px_rgba(127,85,125,0.35),inset_0_1px_0_rgba(255,255,255,0.12)] backdrop-blur-md transition-all hover:-translate-y-0.5 hover:border-[#7F557D] hover:shadow-[0_0_30px_rgba(127,85,125,0.6),0_0_12px_rgba(127,85,125,0.45),inset_0_1px_0_rgba(255,255,255,0.16)]"
          >
            <AlertTriangle className="h-3.5 w-3.5 text-[#c9a0c7]" strokeWidth={2} />
            <span className="font-mono text-[11.5px] font-semibold tracking-[0.06em]">
              ALERTS
            </span>
            <span
              className={`flex h-5 min-w-[22px] items-center justify-center rounded-[2px] px-1.5 font-mono text-[11px] font-bold tabular-nums ${
                alertCount > 0
                  ? "bg-[#7F557D] text-white"
                  : "bg-[#252320] text-zinc-400"
              }`}
            >
              {alertCount}
            </span>
            {isOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-zinc-400" strokeWidth={2} />
            ) : (
              <ChevronUp className="h-3.5 w-3.5 text-zinc-400" strokeWidth={2} />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
