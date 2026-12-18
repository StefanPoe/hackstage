import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth } from "../context/AuthContext";
import { openEventSocket } from "../lib/auth";
import type { AlertNotification, BrandLearningRule, BrandMiniDash, DashboardSummary, LearningSummary,
  MediaSource, PendingReview, StreamTelemetry } from "../types/contracts";
import { publicDemo, request, type LiveBrand } from "./backend";

export type Reading = StreamTelemetry & { brand_id?: string; source_name?: string; trend?: number };
interface Snapshot {
  brands: LiveBrand[];
  summary?: DashboardSummary;
  portal?: BrandMiniDash;
  sources: MediaSource[];
  alerts: AlertNotification[];
  queue: PendingReview[];
  rules: BrandLearningRule[];
  learning?: LearningSummary;
}
const empty: Snapshot = { brands: [], sources: [], alerts: [], queue: [], rules: [] };

export function useLiveData() {
  const { isSponsor, user } = useAuth();
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [error, setError] = useState("");
  const [readings, setReadings] = useState<Reading[]>([]);
  const [offline, setOffline] = useState<AlertNotification[]>([]);
  const controller = useRef<AbortController | null>(null);
  const brandId = user?.brand_id;
  const refresh = useCallback(async () => {
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    const get = <T,>(path: string) => request<T>(path, "GET", undefined, next.signal);
    try {
      let data: Snapshot;
      if (isSponsor) {
        if (!brandId) throw new Error("No assigned partner");
        const portal = await get<BrandMiniDash>("/api/brands/" + encodeURIComponent(brandId) + "/mini-dash");
        if (portal.brand.id !== brandId) throw new Error("Partner mismatch");
        data = { ...empty, brands: [portal.brand], portal };
      } else {
        const [summary, brands, sources] = await Promise.all([
          get<DashboardSummary>("/api/dashboard/summary"), get<LiveBrand[]>("/api/status/brands"),
          get<MediaSource[]>("/api/cv/sources"),
        ]);
        data = { ...empty, summary, brands, sources, alerts: summary.recent_alerts.filter(a => !a.acknowledged) };
        if (brands.length && !publicDemo) {
          const [queue, learning, rules, alerts] = await Promise.all([
            get<PendingReview[]>("/api/learning/queue?limit=500"), get<LearningSummary>("/api/learning/summary"),
            get<BrandLearningRule[]>("/api/learning/rules"), get<AlertNotification[]>("/api/status/alerts?acknowledged=false"),
          ]);
          Object.assign(data, { queue, learning, rules: rules.filter(r => r.rule_type.startsWith("negative_")), alerts });
        }
      }
      if (!next.signal.aborted) {
        setSnapshot(data);
        setError("");
      }
    } catch (e) {
      if (!next.signal.aborted) setError(e instanceof Error ? e.message : "Connection failed");
    } finally {
      if (controller.current === next) controller.current = null;
    }
  }, [brandId, isSponsor]);

  useEffect(() => {
    let disposed = false;
    let socket: WebSocket | undefined;
    let retry = 1000;
    let timer: number | undefined;
    let debounce: number | undefined;
    function schedule(delay = 600) {
      if (disposed || debounce !== undefined) return;
      debounce = window.setTimeout(() => {
        debounce = undefined;
        // A busy stage may emit detections faster than an HTTP round trip.
        if (controller.current) schedule();
        else void refresh();
      }, delay);
    }
    function connect() {
      if (disposed || isSponsor) return;
      socket = openEventSocket("/ws/live");
      socket.onopen = () => { if (retry > 1000) schedule(); retry = 1000; };
      socket.onmessage = event => {
        if (disposed) return;
        const { type, payload } = JSON.parse(event.data);
        if (type === "cv.telemetry") {
          const sources: Reading[] = payload.sources;
          setReadings(prev => !sources.length && !prev.length ? prev : sources.map(s => {
            const last = prev.find(p => p.source_id === s.source_id);
            return { ...s, trend: last ? Math.sign(s.inside_perimeter - last.inside_perimeter) : 0 };
          }));
          setOffline(prev => !prev.length ? prev : prev.filter(a => sources.some(s => !s.connected && a.id === "offline-" + s.source_id)));
        } else if (type === "cv.camera_offline") {
          const id = "offline-" + payload.source_id;
          setOffline(prev => [{ id, brand_id: payload.brand_id, source_module: "cv" as const, severity: "critical" as const,
            title: "Camera offline", message: payload.source_name, acknowledged: false, created_at: new Date().toISOString() },
            ...prev.filter(a => a.id !== id)]);
        } else if (type === "status.alert" && payload?.alert) {
          const alert: AlertNotification = payload.alert;
          setSnapshot(prev => {
            if (!prev) return prev;
            const rest = prev.alerts.filter(a => a.id !== alert.id);
            return { ...prev, alerts: alert.acknowledged ? rest : [alert, ...rest] };
          });
        } else if (type !== "system.connected" && type !== "status.feedback") {
          schedule(payload?.action === "detection" || type === "cv.detection" ? 3000 : 600);
        }
      };
      socket.onclose = () => {
        if (disposed) return;
        setReadings([]);
        timer = window.setTimeout(connect, retry);
        retry = Math.min(30000, retry * 2);
      };
    }
    void refresh();
    connect();
    const poll = window.setInterval(() => { if (!document.hidden && !controller.current) void refresh(); }, 30000);
    return () => {
      disposed = true;
      controller.current?.abort();
      window.clearTimeout(timer);
      window.clearTimeout(debounce);
      window.clearInterval(poll);
      socket?.close();
    };
  }, [refresh, isSponsor]);

  const acknowledge = async (id: string) => {
    if (id.startsWith("offline-")) setOffline(prev => prev.filter(a => a.id !== id));
    else {
      await request("/api/status/alerts/" + encodeURIComponent(id) + "/ack", "PATCH");
      await refresh();
    }
  };
  return { snapshot, refresh, error, readings, acknowledge, alerts: [...offline, ...(snapshot?.alerts ?? [])] };
}
