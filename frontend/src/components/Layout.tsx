import { useCallback, useEffect, useRef, useState } from "react";
import { Link, Outlet, useLocation } from "react-router-dom";
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  LogOut,
  ScrollText,
  ShieldCheck,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { SponsurfLogo } from "./SponsurfLogo";
import { useAuth } from "../context/AuthContext";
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
  const { user, isSponsor, hasToken, logout } = useAuth();
  const crumb = isSponsor ? "sponsor-portal" : routeBreadcrumb(location.pathname);
  const homePath =
    isSponsor && user?.brand_id
      ? `/brands/${encodeURIComponent(user.brand_id)}`
      : "/";
  const [clock, setClock] = useState(() => formatClock(new Date().toISOString()));
  const [isOpen, setIsOpen] = useState(false);
  const [navSummary, setNavSummary] = useState<DashboardSummary | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const loadNavSummary = useCallback(async () => {
    if (isSponsor) return;
    try {
      const res = await fetch("/api/dashboard/summary");
      if (!res.ok) return;
      setNavSummary((await res.json()) as DashboardSummary);
    } catch {
      // Non-blocking: falls back to system.summary
    }
  }, [isSponsor]);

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
    <div className="flex min-h-screen flex-col bg-[#F2F0EF] text-[#222222]">
      {/* Frosted Light-Canvas Top Navigation Bar */}
      <header className="sticky top-0 z-40 flex h-[52px] shrink-0 items-center justify-between border-b border-[#222222]/10 bg-[#F2F0EF]/92 px-5 backdrop-blur-md sm:px-7">
        <div className="flex min-w-0 items-center gap-2">
          <Link to={homePath} className="flex shrink-0 items-center">
            <SponsurfLogo className="h-7 w-auto object-contain" />
          </Link>
          <span className="font-mono text-xs text-[#222222]/40">/</span>
          <span className="truncate font-mono text-xs font-medium text-[#222222]">
            {crumb}
          </span>
        </div>

        <div className="flex items-center gap-4">
          {/* SYNCED pulse pill + live clock */}
          <div className="hidden h-[30px] items-center gap-2 rounded-[3px] border border-white/[0.08] bg-[#303033] px-2.5 font-mono text-[11px] text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] sm:inline-flex">
            <span className="inline-flex items-center gap-2 font-medium tracking-[0.04em] text-[#F8F8F8]">
              <span className="relative flex h-2 w-2 items-center justify-center">
                {isSynced && (
                  <span className="absolute -inset-0.5 animate-ping rounded-full bg-[#22C98B]/55" />
                )}
                <span
                  className={`relative h-1.5 w-1.5 rounded-full ${
                    isSynced
                      ? "bg-[#22C98B] shadow-[0_0_8px_rgba(34,201,139,0.75)]"
                      : "bg-[#B8B8BE]"
                  }`}
                />
              </span>
              <span>{isSynced ? "SYNCED" : "CONNECTING"}</span>
            </span>
            <span className="h-3.5 w-px bg-white/[0.08]" />
            <span className="font-medium tracking-[0.02em] text-[#F8F8F8] tabular-nums">
              {clock}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {!isSponsor ? (
              <>
                {/* Compact flat-square Logs button */}
                <Link
                  to="/logs"
                  title="View live system feedback and alert logs"
                  className={`inline-flex h-[30px] shrink-0 items-center gap-2 rounded-[3px] border px-2.5 font-mono text-[11.5px] font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors ${
                    location.pathname.startsWith("/logs")
                      ? "border-[#F5A000]/75 bg-[#3D3D41]"
                      : "border-white/[0.08] bg-[#303033] hover:border-white/[0.16] hover:bg-[#3D3D41]"
                  }`}
                >
                  <ScrollText className="h-3.5 w-3.5 text-[#B8B8BE]" strokeWidth={1.75} />
                  <span className="hidden md:inline">Logs</span>
                  {openAlertsCount > 0 && (
                    <span className="inline-flex h-[18px] min-w-[20px] items-center justify-center rounded-[2px] bg-[#FF5757] px-1.5 text-[10.5px] font-semibold leading-none text-white tabular-nums">
                      {openAlertsCount}
                    </span>
                  )}
                </Link>

                {/* Compact flat-square Self-Improvement button */}
                <Link
                  to="/learning"
                  title="Review uncertain detections and train SPONSURF"
                  className={`inline-flex h-[30px] shrink-0 items-center gap-2 rounded-[3px] border px-2.5 font-mono text-[11.5px] font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors ${
                    location.pathname.startsWith("/learning")
                      ? "border-[#F5A000]/75 bg-[#3D3D41]"
                      : "border-white/[0.08] bg-[#303033] hover:border-white/[0.16] hover:bg-[#3D3D41]"
                  }`}
                >
                  <SlidersHorizontal className="h-3.5 w-3.5 text-[#B8B8BE]" strokeWidth={1.75} />
                  <span className="hidden md:inline">Self-Improvement</span>
                  {pendingReviewsCount > 0 && (
                    <span className="inline-flex h-[18px] min-w-[20px] items-center justify-center rounded-[2px] bg-[#FFE0A3] px-1.5 text-[10.5px] font-semibold leading-none text-[#222222] tabular-nums">
                      {pendingReviewsCount}
                    </span>
                  )}
                </Link>
              </>
            ) : (
              <span className="inline-flex h-[30px] shrink-0 items-center gap-1.5 rounded-[3px] border border-[#F5A000]/50 bg-[#303033] px-2.5 text-[11px] font-medium text-[#FFE0A3] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
                <ShieldCheck className="h-3.5 w-3.5 text-[#F5A000]" strokeWidth={1.75} />
                <span>Sponsor Portal</span>
              </span>
            )}

            {user && hasToken && (
              <button
                type="button"
                onClick={() => void logout()}
                title={`Signed in as ${user.email} — Sign out`}
                className="inline-flex h-[30px] shrink-0 cursor-pointer items-center gap-1.5 rounded-[3px] border border-white/[0.08] bg-[#303033] px-2.5 text-[11.5px] font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors hover:border-white/[0.16] hover:bg-[#3D3D41]"
              >
                <LogOut className="h-3.5 w-3.5 text-[#B8B8BE]" strokeWidth={1.75} />
                <span className="hidden sm:inline">Sign Out</span>
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 px-4 py-6 pb-16 sm:px-6">
        <div className="mx-auto max-w-[1384px]">
          <Outlet />
        </div>
      </main>

      {/* Floating Bottom-Right Alerts Overlay (Organizer / Admin only) */}
      {!isSponsor && (
      <div
        ref={containerRef}
        className="fixed right-5 bottom-5 z-50 flex flex-col items-end"
      >
        {isOpen && (
          <div
            role="dialog"
            aria-label="Alerts and Live Feed"
            className="mb-2.5 flex max-h-[70vh] w-[360px] max-w-[calc(100vw-2.5rem)] flex-col overflow-hidden rounded-[4px] border border-white/[0.08] bg-[#303033] shadow-[0_8px_22px_rgba(34,34,34,0.22)] backdrop-blur-md"
          >
            {/* Compact Header Bar */}
            <div className="flex shrink-0 items-center justify-between border-b border-white/[0.08] bg-[#3D3D41] px-3.5 py-2.5">
              <span className="text-xs font-semibold text-[#F8F8F8]">
                Alerts &amp; Live Feed
              </span>

              <div className="flex items-center gap-4 font-mono text-[11px]">
                <span
                  className="flex items-center gap-2 text-[#B8B8BE]"
                  title={system.apiOnline ? "REST API UP" : "REST API DOWN"}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      system.apiOnline ? "bg-[#22C98B]" : "bg-[#B8B8BE]"
                    }`}
                  />
                  <span>REST</span>
                </span>
                <span
                  className="flex items-center gap-2 text-[#B8B8BE]"
                  title={system.wsOnline ? "WebSocket LIVE" : "WebSocket WAIT"}
                >
                  <span
                    className={`h-2 w-2 rounded-full ${
                      system.wsOnline ? "bg-[#22C98B]" : "bg-[#B8B8BE]"
                    }`}
                  />
                  <span>WS</span>
                </span>
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close alerts"
                  className="rounded p-0.5 text-[#B8B8BE] transition-colors hover:bg-white/[0.06] hover:text-[#F8F8F8]"
                >
                  <X className="h-4 w-4" strokeWidth={1.5} />
                </button>
              </div>
            </div>

            {/* Scrollable Alerts & Live Feed */}
            <div className="flex-1 space-y-2 overflow-y-auto p-3">
              {alerts.length === 0 && system.liveEvents.length === 0 ? (
                <div className="rounded-[4px] border border-white/[0.08] bg-[#3D3D41] p-4 text-center">
                  <div className="text-xs font-medium text-[#F8F8F8]">
                    No active alerts or live events
                  </div>
                  <p className="mt-1 font-mono text-[11px] text-[#B8B8BE]">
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
                        ? "border-[#FF5757]/50 bg-[#FF5757]/15 text-[#FF5757]"
                        : alert.severity === "warning"
                          ? "border-[#FF874D]/55 bg-[#FF874D]/15 text-[#FF874D]"
                          : "border-white/[0.08] bg-[#303033] text-[#B8B8BE]";
                    return (
                      <div
                        key={alert.id}
                        className="rounded-[4px] border border-white/[0.08] bg-[#3D3D41] p-3"
                      >
                        <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                          <span className={`rounded-[2px] border px-2 py-0.5 ${sevClass}`}>
                            {alert.severity}
                          </span>
                          <span className="text-[#B8B8BE] tabular-nums">
                            {formatClock(alert.created_at)}
                          </span>
                        </div>
                        <div className="mt-2 text-xs font-medium text-[#F8F8F8]">
                          {alert.title}
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed text-[#B8B8BE]">
                          {alert.message}
                        </p>
                        {alert.suggestion && (
                          <div className="mt-2 rounded-[3px] border border-white/[0.08] bg-[#303033] px-2.5 py-2 text-[11px] text-[#FFE0A3]">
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
                      className="rounded-[4px] border border-white/[0.08] bg-[#3D3D41] p-3"
                    >
                      <div className="flex items-center justify-between gap-2 font-mono text-[11px]">
                        <span className="rounded-[2px] border border-white/[0.08] bg-[#303033] px-2 py-0.5 text-[#F8F8F8]">
                          {ev.module}
                        </span>
                        <span className="text-[#B8B8BE] tabular-nums">
                          {formatClock(ev.timestamp)}
                        </span>
                      </div>
                      <div className="mt-2 text-xs font-medium text-[#F8F8F8]">
                        {ev.title}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-[#B8B8BE]">
                        {ev.message}
                      </p>
                      {ev.module === "LEARN" && (
                        <Link
                          to="/learning"
                          onClick={() => setIsOpen(false)}
                          className="mt-2 inline-flex items-center rounded-[3px] border border-white/[0.08] bg-[#303033] px-2 py-1 font-mono text-[11px] text-[#FFE0A3] transition-colors hover:border-[#F5A000]/60 hover:bg-[#303033]/80"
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

        {/* Collapsed / Trigger Button — Charcoal with #F5A000 wrap-around glow */}
        <div className="relative">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -inset-1 rounded-[5px] bg-[#F5A000]/45 blur-md"
          />
          <button
            type="button"
            onClick={() => setIsOpen((prev) => !prev)}
            aria-expanded={isOpen}
            aria-label="Toggle alerts and live feed"
            className="relative flex h-[38px] items-center gap-2 rounded-[4px] border border-[#F5A000]/75 bg-[#303033] px-3.5 text-[#F8F8F8] shadow-[0_0_24px_rgba(245,160,0,0.38),0_0_8px_rgba(245,160,0,0.28),0_8px_22px_rgba(34,34,34,0.18)] backdrop-blur-md transition-all hover:-translate-y-0.5 hover:border-[#FFC247] hover:shadow-[0_0_30px_rgba(245,160,0,0.52),0_0_12px_rgba(245,160,0,0.38),0_8px_22px_rgba(34,34,34,0.22)]"
          >
            <AlertTriangle className="h-3.5 w-3.5 text-[#F5A000]" strokeWidth={2} />
            <span className="font-mono text-[11.5px] font-semibold tracking-[0.06em]">
              ALERTS
            </span>
            <span
              className={`flex h-5 min-w-[22px] items-center justify-center rounded-[2px] px-1.5 font-mono text-[11px] font-bold tabular-nums ${
                alertCount > 0
                  ? "bg-[#FF5757] text-white"
                  : "bg-[#3D3D41] text-[#B8B8BE]"
              }`}
            >
              {alertCount}
            </span>
            {isOpen ? (
              <ChevronDown className="h-3.5 w-3.5 text-[#B8B8BE]" strokeWidth={2} />
            ) : (
              <ChevronUp className="h-3.5 w-3.5 text-[#B8B8BE]" strokeWidth={2} />
            )}
          </button>
        </div>
      </div>
      )}
    </div>
  );
}
