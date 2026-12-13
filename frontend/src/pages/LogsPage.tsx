import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  Check,
  Plus,
  RefreshCw,
  ScrollText,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import type {
  AlertNotification,
  AlertSeverity,
  BrandProgress,
  FeedbackEntry,
} from "../types/contracts";

type AlertFilter = "all" | "active" | "warning" | "critical";

const SEVERITY_STYLE: Record<AlertSeverity, { label: string; cls: string }> = {
  info: { label: "Info", cls: "border-white/[0.07] bg-[#141311] text-zinc-400" },
  warning: { label: "Warning", cls: "border-amber-500/40 bg-amber-500/15 text-amber-300" },
  critical: { label: "Critical", cls: "border-rose-500/40 bg-rose-500/15 text-rose-300" },
};

const FILTER_OPTIONS: Array<{ key: AlertFilter; label: string }> = [
  { key: "all", label: "All" },
  { key: "active", label: "Active" },
  { key: "warning", label: "Warning" },
  { key: "critical", label: "Critical" },
];

const inputCls =
  "w-full rounded-none border border-white/[0.08] bg-[#141311] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#7F557D] focus:outline-none";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") {
        detail = body.detail;
      } else if (Array.isArray(body.detail)) {
        detail = body.detail
          .map((d: { msg?: string }) => d.msg ?? "invalid input")
          .join("; ");
      }
    } catch {
      /* keep default */
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : "Something went wrong";
}

function LogPanel({
  title,
  icon,
  right,
  children,
  accent = "#7F557D",
}: {
  title: string;
  icon: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  accent?: string;
}) {
  return (
    <section
      className="flex flex-col overflow-hidden rounded-lg border border-white/[0.07] border-t-2 bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
      style={{ borderTopColor: accent }}
    >
      <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] bg-[#22211F] px-4 py-3">
        <div className="flex items-center gap-2 text-xs font-medium text-zinc-100">
          {icon}
          {title}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

export function LogsPage() {
  const [brands, setBrands] = useState<BrandProgress[]>([]);
  const [feedback, setFeedback] = useState<FeedbackEntry[]>([]);
  const [alerts, setAlerts] = useState<AlertNotification[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [wsOnline, setWsOnline] = useState(false);
  const [note, setNote] = useState("");
  const [noteBrand, setNoteBrand] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkMsg, setCheckMsg] = useState<string | null>(null);
  const [alertFilter, setAlertFilter] = useState<AlertFilter>("active");
  const [ackingId, setAckingId] = useState<string | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    setSyncing(true);
    try {
      const [f, a, b] = await Promise.all([
        api<FeedbackEntry[]>("/api/status/feedback?limit=150"),
        api<AlertNotification[]>("/api/status/alerts?limit=150"),
        api<BrandProgress[]>("/api/status/brands"),
      ]);
      if (!mounted.current) return;
      setFeedback(f);
      setAlerts(a);
      setBrands(b);
      setApiError(null);
    } catch (e) {
      if (mounted.current) setApiError(errMsg(e));
    } finally {
      if (mounted.current) {
        setLoaded(true);
        setSyncing(false);
      }
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [refresh]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnect: number | null = null;
    let disposed = false;

    function connect() {
      if (disposed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);
      ws.onopen = () => {
        if (disposed) return;
        setWsOnline(true);
        void refresh();
      };
      ws.onmessage = (ev) => {
        if (disposed) return;
        let msg: { type?: string; payload?: Record<string, unknown> };
        try {
          msg = JSON.parse(ev.data as string) as typeof msg;
        } catch {
          return;
        }
        const payload = msg.payload ?? {};
        if (msg.type === "status.feedback") {
          const entry = payload.entry as FeedbackEntry | undefined;
          if (entry) {
            setFeedback((prev) =>
              prev.some((f) => f.id === entry.id) ? prev : [entry, ...prev].slice(0, 200),
            );
          }
        } else if (msg.type === "status.alert") {
          const alert = payload.alert as AlertNotification | undefined;
          if (alert) {
            setAlerts((prev) =>
              prev.some((a) => a.id === alert.id)
                ? prev.map((a) => (a.id === alert.id ? alert : a))
                : [alert, ...prev].slice(0, 200),
            );
          }
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        setWsOnline(false);
        reconnect = window.setTimeout(connect, 4000);
      };
      ws.onerror = () => ws?.close();
    }

    connect();
    return () => {
      disposed = true;
      if (reconnect) window.clearTimeout(reconnect);
      ws?.close();
    };
  }, [refresh]);

  async function submitNote(e: FormEvent) {
    e.preventDefault();
    const message = note.trim();
    if (!message) return;
    setNoteBusy(true);
    try {
      const entry = await api<FeedbackEntry>("/api/status/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          brand_id: noteBrand || null,
          source_module: "status",
          category: "note",
          message,
        }),
      });
      setFeedback((prev) => (prev.some((f) => f.id === entry.id) ? prev : [entry, ...prev]));
      setNote("");
      setApiError(null);
    } catch (err) {
      setApiError(errMsg(err));
    } finally {
      setNoteBusy(false);
    }
  }

  async function runCheck() {
    setChecking(true);
    setCheckMsg(null);
    try {
      const created = await api<AlertNotification[]>("/api/status/alerts/evaluate", {
        method: "POST",
      });
      setAlerts((prev) => {
        const known = new Set(prev.map((a) => a.id));
        return [...created.filter((a) => !known.has(a.id)), ...prev];
      });
      setCheckMsg(
        brands.length === 0
          ? "Add a brand first - nothing to evaluate yet."
          : created.length > 0
            ? `${created.length} new alert${created.length === 1 ? "" : "s"} generated.`
            : "All obligations on pace - no new alerts.",
      );
      void refresh();
    } catch (e) {
      setCheckMsg(errMsg(e));
    } finally {
      setChecking(false);
    }
  }

  async function acknowledgeAlert(id: string) {
    setAckingId(id);
    try {
      const updated = await api<AlertNotification>(`/api/status/alerts/${id}/acknowledge`, {
        method: "POST",
      });
      setAlerts((prev) => prev.map((a) => (a.id === id ? updated : a)));
      setApiError(null);
    } catch (e) {
      setApiError(errMsg(e));
    } finally {
      setAckingId(null);
    }
  }

  const openAlertsCount = useMemo(
    () => alerts.filter((a) => !a.acknowledged).length,
    [alerts],
  );

  const visibleAlerts = useMemo(() => {
    switch (alertFilter) {
      case "active":
        return alerts.filter((a) => !a.acknowledged);
      case "warning":
        return alerts.filter((a) => a.severity === "warning");
      case "critical":
        return alerts.filter((a) => a.severity === "critical");
      default:
        return alerts;
    }
  }, [alerts, alertFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-none border border-white/[0.07] bg-[#141311] text-zinc-400">
            <ScrollText className="h-4 w-4" strokeWidth={1.5} />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
              Live Log &amp; Alert Log
            </h1>
            <p className="text-xs text-zinc-400">
              Real-time system feedback stream, manual floor notes, and contract pace alerts.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="flex items-center gap-2 rounded-none border border-white/[0.07] bg-[#1D1C1A] px-2.5 py-1.5 font-mono text-[11px] text-zinc-400 tabular-nums">
            <span className={`h-1.5 w-1.5 rounded-full ${wsOnline ? "bg-[#80D39B] shadow-[0_0_6px_rgba(128,211,155,0.5)]" : "bg-zinc-500"}`} />
            {wsOnline ? "Live" : "Offline"}
          </span>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={syncing}
            className="inline-flex items-center gap-2 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-2 font-mono text-xs text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27] disabled:opacity-60"
          >
            <RefreshCw className={`h-3.5 w-3.5 text-zinc-400 ${syncing ? "animate-spin" : ""}`} strokeWidth={1.5} />
            Sync
          </button>
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-2 font-mono text-xs text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.5} />
            Main Dash
          </Link>
        </div>
      </div>

      {apiError && (
        <div className="flex items-start justify-between gap-3 rounded-none border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          <span>{apiError}</span>
          <button type="button" onClick={() => setApiError(null)} aria-label="Dismiss">
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {!loaded ? (
        <div className="rounded-lg border border-white/[0.07] bg-[#1D1C1A] px-4 py-12 text-center font-mono text-xs text-zinc-500 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
          Loading logs…
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <LogPanel
            title="Live Log"
            icon={<Send className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />}
            accent="#726E97"
            right={
              <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                {feedback.length} entries
              </span>
            }
          >
            <form
              onSubmit={(e) => void submitNote(e)}
              className="flex flex-wrap gap-2 border-b border-white/[0.06] px-4 py-3"
            >
              <select
                className={`${inputCls} w-auto`}
                value={noteBrand}
                onChange={(e) => setNoteBrand(e.target.value)}
                aria-label="Brand for note"
              >
                <option value="">General</option>
                {brands.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
              <input
                className={`${inputCls} min-w-0 flex-1`}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Log a manual floor note…"
              />
              <button
                type="submit"
                disabled={noteBusy || !note.trim()}
                className="inline-flex items-center gap-1 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-2 font-mono text-xs text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27] disabled:opacity-50"
              >
                <Plus className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.5} />
                Add
              </button>
            </form>
            <div className="max-h-[36rem] divide-y divide-white/[0.06] overflow-y-auto">
              {feedback.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-zinc-500">
                  No feedback yet. Detections and notes will stream in here live.
                </div>
              ) : (
                feedback.map((f) => (
                  <div key={f.id} className="flex gap-3 px-4 py-3 text-xs transition-colors hover:bg-white/[0.025]">
                    <span className="shrink-0 font-mono text-[11px] text-zinc-500 tabular-nums">
                      {fmtTime(f.created_at)}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-none border border-white/[0.06] bg-[#141311] px-2 py-0.5 font-mono text-[11px] text-zinc-400 tabular-nums">
                          {f.source_module}
                        </span>
                        <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{f.category}</span>
                        {f.brand_name && (
                          <span className="rounded-none border border-white/[0.06] bg-[#141311] px-2 py-0.5 font-mono text-[11px] text-zinc-100 tabular-nums">
                            {f.brand_name}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-zinc-100">{f.message}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </LogPanel>

          <LogPanel
            title="Alert Log"
            icon={<BellRing className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />}
            accent="#7F557D"
            right={
              <button
                type="button"
                onClick={() => void runCheck()}
                disabled={checking}
                className="inline-flex items-center gap-2 rounded-none bg-[#7F557D] px-3 py-1 font-mono text-[11px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors hover:bg-[#8E628C] disabled:opacity-60"
              >
                <Sparkles className="h-3.5 w-3.5 text-white" strokeWidth={1.5} />
                {checking ? "Checking…" : "Run AI Check"}
              </button>
            }
          >
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] px-4 py-2.5">
              <div className="flex flex-wrap items-center gap-1">
                {FILTER_OPTIONS.map((opt) => {
                  const active = alertFilter === opt.key;
                  return (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setAlertFilter(opt.key)}
                      className={`rounded-none border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                        active
                          ? "border-[#7F557D] bg-[#7F557D] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]"
                          : "border-white/[0.07] bg-[#141311] text-zinc-400 hover:border-white/[0.14] hover:bg-[#22211F] hover:text-zinc-100"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                {checkMsg ?? `${openAlertsCount} active`}
              </span>
            </div>

            <div className="max-h-[36rem] divide-y divide-white/[0.06] overflow-y-auto">
              {visibleAlerts.length === 0 ? (
                <div className="px-4 py-10 text-center text-xs text-zinc-500">
                  No alerts matching this filter.
                </div>
              ) : (
                visibleAlerts.map((a) => {
                  const sev = SEVERITY_STYLE[a.severity];
                  return (
                    <div
                      key={a.id}
                      className={`px-4 py-3 text-xs transition-colors hover:bg-white/[0.025] ${a.acknowledged ? "opacity-55" : ""}`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-none border px-2 py-0.5 font-mono text-[11px] tabular-nums ${sev.cls}`}
                            >
                              {sev.label}
                            </span>
                            <span className="font-medium text-zinc-100">{a.title}</span>
                            {a.brand_name && (
                              <span className="rounded-none border border-white/[0.06] bg-[#141311] px-2 py-0.5 font-mono text-[11px] text-zinc-100 tabular-nums">
                                {a.brand_name}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-zinc-400">{a.message}</p>
                        </div>
                        <span className="shrink-0 font-mono text-[11px] text-zinc-500 tabular-nums">
                          {fmtTime(a.created_at)}
                        </span>
                      </div>
                      {a.suggestion && (
                        <div className="mt-2 flex gap-2 rounded-none border border-white/[0.06] bg-[#141311] px-3 py-2 text-zinc-100">
                          <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-zinc-400" strokeWidth={1.5} />
                          <span>{a.suggestion}</span>
                        </div>
                      )}
                      {!a.acknowledged && (
                        <div className="mt-2 flex justify-end">
                          <button
                            type="button"
                            disabled={ackingId === a.id}
                            onClick={() => void acknowledgeAlert(a.id)}
                            className="inline-flex items-center gap-1 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-1 font-mono text-[11px] text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27] disabled:opacity-50"
                          >
                            <Check className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
                            {ackingId === a.id ? "Acknowledging…" : "Acknowledge"}
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
            <div className="mt-auto flex items-center gap-2 border-t border-white/[0.06] bg-[#141311] px-4 py-2 font-mono text-[11px] text-zinc-500">
              <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.5} />
              Suggestions are generated from CV detections vs. contract pace.
            </div>
          </LogPanel>
        </div>
      )}
    </div>
  );
}
