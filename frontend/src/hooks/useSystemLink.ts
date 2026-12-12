import { useEffect, useState } from "react";
import type { DashboardSummary, HealthResponse } from "../types/contracts";

export interface SystemLinkState {
  apiOnline: boolean;
  wsOnline: boolean;
  health: HealthResponse | null;
  summary: DashboardSummary | null;
  lastWsEvent: string | null;
}

export function useSystemLink(): SystemLinkState {
  const [apiOnline, setApiOnline] = useState(false);
  const [wsOnline, setWsOnline] = useState(false);
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [lastWsEvent, setLastWsEvent] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function poll() {
      try {
        const [hRes, sRes] = await Promise.all([
          fetch("/api/health"),
          fetch("/api/dashboard/summary"),
        ]);
        if (!active) return;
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
        if (active) setApiOnline(false);
      }
    }

    poll();
    const timer = window.setInterval(poll, 10000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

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
        if (!disposed) {
          try {
            const parsed = JSON.parse(event.data) as { type?: string };
            setLastWsEvent(parsed.type ?? "event");
          } catch {
            setLastWsEvent("message");
          }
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
  }, []);

  return { apiOnline, wsOnline, health, summary, lastWsEvent };
}
