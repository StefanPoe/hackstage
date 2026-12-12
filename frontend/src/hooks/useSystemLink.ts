import { useCallback, useEffect, useState } from "react";
import type { DashboardSummary, HealthResponse } from "../types/contracts";

export interface LiveNotificationItem {
  id: string;
  module: string;
  title: string;
  message: string;
  suggestion?: string | null;
  severity?: "info" | "warning" | "critical";
  timestamp: string;
}

export interface SystemLinkState {
  apiOnline: boolean;
  wsOnline: boolean;
  health: HealthResponse | null;
  summary: DashboardSummary | null;
  lastWsEvent: string | null;
  liveEvents: LiveNotificationItem[];
  refreshSummary: () => Promise<void>;
}

export function useSystemLink(): SystemLinkState {
  const [apiOnline, setApiOnline] = useState(false);
  const [wsOnline, setWsOnline] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [lastWsEvent, setLastWsEvent] = useState<string | null>(null);
  const [liveEvents, setLiveEvents] = useState<LiveNotificationItem[]>([]);

  const refreshSummary = useCallback(async () => {
    try {
      const [hRes, sRes] = await Promise.all([
        fetch("/api/health"),
        fetch("/api/dashboard/summary"),
      ]);
      if (hRes.ok && sRes.ok) {
        const [hData, sData] = (await Promise.all([
          hRes.json(),
          sRes.json(),
        ])) as [HealthResponse, DashboardSummary];
        setHealth(hData);
        setSummary(sData);
        setApiOnline(true);
      } else {
        setApiOnline(false);
      }
    } catch {
      setApiOnline(false);
    }
  }, []);

  useEffect(() => {
    refreshSummary();
    const timer = window.setInterval(refreshSummary, 8000);
    return () => window.clearInterval(timer);
  }, [refreshSummary]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    function connect() {
      if (disposed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);

      ws.onopen = () => {
        if (!disposed) setWsOnline(true);
      };

      ws.onmessage = (event) => {
        if (disposed) return;
        try {
          const parsed = JSON.parse(event.data) as {
            type?: string;
            timestamp?: string;
            payload?: Record<string, unknown>;
          };
          const evType = parsed.type ?? "event";
          setLastWsEvent(evType);

          if (evType === "pong" || evType === "system.connected") return;

          const p = parsed.payload ?? {};
          const ts = parsed.timestamp ?? new Date().toISOString();
          let item: LiveNotificationItem | null = null;

          if (evType === "cv.detection") {
            const brand = String(p.brand_name ?? p.brand_id ?? "Brand");
            const kind = String(p.kind ?? "detection").replace("_", " ");
            const val = p.value !== undefined ? ` (${p.value})` : "";
            item = {
              id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              module: "CV",
              title: `${brand} · ${kind}`,
              message: `Detected via CV${val}`,
              severity: "info",
              timestamp: ts,
            };
          } else if (evType === "status.alert") {
            item = {
              id: String(p.id ?? `ws-${Date.now()}`),
              module: "ALERT",
              title: String(p.title ?? "Sponsor Alert"),
              message: String(p.message ?? ""),
              suggestion: (p.suggestion as string | null) ?? null,
              severity: (p.severity as "info" | "warning" | "critical") ?? "warning",
              timestamp: ts,
            };
          } else if (evType === "channel.scan_complete") {
            item = {
              id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              module: "SCRAPER",
              title: `Scan complete · ${String(p.identifier ?? p.platform ?? "channel")}`,
              message: String(p.message ?? "Updated social captures & livestream timestamps."),
              severity: "info",
              timestamp: ts,
            };
          } else if (evType === "learning.review_needed") {
            const brand = String(p.brand_name ?? p.brand_id ?? "Brand");
            const pct = typeof p.confidence === "number" ? `${Math.round(p.confidence * 100)}%` : "uncertain";
            item = {
              id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              module: "LEARN",
              title: `Review needed · ${brand} (${pct})`,
              message: `Uncertain ${String(p.method ?? "CV").toUpperCase()} match queued for Accept / Deny in Self-Improvement.`,
              severity: "warning",
              timestamp: ts,
            };
          } else if (evType === "learning.review_resolved") {
            const status = String(p.status ?? "resolved").toUpperCase();
            const brand = String(p.brand_name ?? p.brand_id ?? "Brand");
            item = {
              id: `ws-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              module: "LEARN",
              title: `Self-Improvement · ${status} (${brand})`,
              message: String(p.message ?? "Updated CV memory from human feedback."),
              severity: "info",
              timestamp: ts,
            };
          } else if (evType === "status.brand_created" || evType === "status.brand_updated") {
            refreshSummary();
          }

          if (item) {
            setLiveEvents((prev) => [item!, ...prev].slice(0, 30));
            refreshSummary();
          }
        } catch {
          setLastWsEvent("message");
        }
      };

      ws.onclose = () => {
        if (!disposed) {
          setWsOnline(false);
          reconnectTimer = window.setTimeout(connect, 4000);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    }

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [refreshSummary]);

  return { apiOnline, wsOnline, health, summary, lastWsEvent, liveEvents, refreshSummary };
}
