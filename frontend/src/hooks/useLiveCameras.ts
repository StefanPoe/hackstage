import { useCallback, useEffect, useState } from "react";
import type {
  BrandProgress,
  CameraRole,
  MediaSource,
  QuotaStatus,
  SourceState,
  TestStreamResponse,
} from "../types/contracts";

export interface CreateCameraInput {
  name: string;
  description?: string | null;
  url: string;
  role: CameraRole;
  brand_id?: string | null;
  active: boolean;
}

export async function testCameraStream(rawUrl: string): Promise<TestStreamResponse> {
  const url = rawUrl.trim();
  if (!url) {
    return {
      ok: false,
      width: 0,
      height: 0,
      fps: 0,
      preview_jpeg_b64: null,
      error: "Enter a stream URL to test.",
    };
  }
  try {
    const res = await fetch("/api/cv/sources/test-stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const data = (await res.json().catch(() => ({}))) as Partial<TestStreamResponse> & {
      detail?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        width: 0,
        height: 0,
        fps: 0,
        preview_jpeg_b64: null,
        error: data.error || data.detail || `Stream test failed (${res.status}).`,
      };
    }
    return {
      ok: Boolean(data.ok),
      width: typeof data.width === "number" ? data.width : 0,
      height: typeof data.height === "number" ? data.height : 0,
      fps: typeof data.fps === "number" ? data.fps : 0,
      preview_jpeg_b64:
        typeof data.preview_jpeg_b64 === "string" ? data.preview_jpeg_b64 : null,
      error: typeof data.error === "string" ? data.error : null,
    };
  } catch {
    return {
      ok: false,
      width: 0,
      height: 0,
      fps: 0,
      preview_jpeg_b64: null,
      error: "Network error reaching /api/cv/sources/test-stream.",
    };
  }
}

export function useLiveCameras() {
  const [sources, setSources] = useState<MediaSource[]>([]);
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [brands, setBrands] = useState<BrandProgress[]>([]);
  const [loading, setLoading] = useState(true);
  const [backendConnected, setBackendConnected] = useState(false);
  const [busySourceId, setBusySourceId] = useState<string | null>(null);
  const [quotaNotice, setQuotaNotice] = useState<string | null>(null);

  const fetchQuota = useCallback(async () => {
    try {
      const res = await fetch("/api/cv/sources/quota");
      if (res.ok) {
        const qData = (await res.json()) as QuotaStatus;
        setQuota(qData);
        if (qData.can_add) {
          setQuotaNotice(null);
        }
      } else if (res.status === 404) {
        setQuota(null);
      }
    } catch {
      // Keep existing quota state if unreachable
    }
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [sourcesRes, quotaRes, brandsRes] = await Promise.all([
        fetch("/api/cv/sources"),
        fetch("/api/cv/sources/quota"),
        fetch("/api/status/brands"),
      ]);

      if (sourcesRes.ok) {
        const srcData = (await sourcesRes.json()) as MediaSource[];
        setSources(srcData);
        setBackendConnected(true);
      }
      if (quotaRes.ok) {
        const qData = (await quotaRes.json()) as QuotaStatus;
        setQuota(qData);
        setBackendConnected(true);
        if (qData.can_add) {
          setQuotaNotice(null);
        }
      } else if (quotaRes.status === 404) {
        setQuota(null);
      }
      if (brandsRes.ok) {
        const bData = (await brandsRes.json()) as BrandProgress[];
        setBrands(bData);
      }
    } catch {
      // Keep existing state if backend is offline
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      try {
        const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
        ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);
      } catch {
        return;
      }

      ws.onmessage = (evt) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(evt.data) as {
            type?: string;
            payload?: Record<string, unknown>;
          };
          if (!msg.type || !msg.payload) return;
          if (msg.type === "cv.source_created" || msg.type === "cv.source_updated") {
            const updated = msg.payload as unknown as MediaSource;
            if (!updated.id) return;
            setSources((prev) => {
              const idx = prev.findIndex((s) => s.id === updated.id);
              if (idx === -1) return [updated, ...prev];
              const next = [...prev];
              next[idx] = updated;
              return next;
            });
            void fetchQuota();
          } else if (msg.type === "cv.source_deleted") {
            const deletedId = msg.payload["source_id"];
            if (typeof deletedId === "string") {
              setSources((prev) => prev.filter((s) => s.id !== deletedId));
            }
            void fetchQuota();
          }
        } catch {
          // Ignore malformed WS messages
        }
      };

      ws.onclose = () => {
        if (!disposed) {
          reconnectTimer = window.setTimeout(connect, 4000);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [fetchQuota]);

  const isQuotaFull =
    quota !== null &&
    (!quota.can_add ||
      (quota.max_cameras !== null && quota.used >= quota.max_cameras));

  const createCamera = useCallback(
    async (input: CreateCameraInput): Promise<{ ok: boolean; source?: MediaSource; error?: string }> => {
      const trimmedName = input.name.trim();
      const trimmedUrl = input.url.trim();
      if (!trimmedName) {
        return { ok: false, error: "Camera name is required." };
      }
      if (!trimmedUrl) {
        return { ok: false, error: "Stream URL is required." };
      }
      const isYoutube = /youtube\.com|youtu\.be/i.test(trimmedUrl);
      try {
        const res = await fetch("/api/cv/sources", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: trimmedName,
            description: input.description?.trim() || null,
            source_type: isYoutube ? "youtube_live" : "cctv",
            url: trimmedUrl,
            role: input.role,
            brand_id: input.brand_id || null,
            state: input.active ? "live" : "idle",
          }),
        });
        const data = (await res.json().catch(() => ({}))) as MediaSource & {
          detail?: string;
        };
        if (!res.ok) {
          if (res.status === 403) {
            const msg =
              data.detail ||
              `Pilot camera limit reached (${quota?.used ?? 5} / ${quota?.max_cameras ?? 5} slots). Turn off a camera or upgrade your Pilot plan.`;
            setQuotaNotice(msg);
            void fetchQuota();
            return { ok: false, error: msg };
          }
          return { ok: false, error: data.detail || "Failed to add camera." };
        }
        setSources((prev) => [data, ...prev.filter((s) => s.id !== data.id)]);
        void refresh();
        return { ok: true, source: data };
      } catch {
        return { ok: false, error: "Network error adding camera." };
      }
    },
    [fetchQuota, quota?.max_cameras, quota?.used, refresh],
  );

  const toggleCameraState = useCallback(
    async (cam: MediaSource): Promise<{ ok: boolean; error?: string }> => {
      const isLive = cam.state === "live";
      const nextState: SourceState = isLive ? "idle" : "live";
      if (!isLive && isQuotaFull) {
        const msg = `Pilot camera limit reached (${quota?.used ?? 0} / ${quota?.max_cameras ?? 5} slots). Turn off an active camera or upgrade your Pilot plan to activate "${cam.name}".`;
        setQuotaNotice(msg);
        return { ok: false, error: msg };
      }
      setBusySourceId(cam.id);
      setQuotaNotice(null);
      try {
        const res = await fetch(
          `/api/cv/sources/${encodeURIComponent(cam.id)}/state`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: nextState }),
          },
        );
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { detail?: string };
          const msg =
            data.detail ||
            (res.status === 403
              ? "Pilot camera slot limit reached. Turn off another camera or upgrade your Pilot plan."
              : `Failed to update camera state (${res.status}).`);
          if (res.status === 403) setQuotaNotice(msg);
          void refresh();
          return { ok: false, error: msg };
        }
        const updated = (await res.json()) as MediaSource;
        setSources((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        void refresh();
        return { ok: true };
      } catch {
        return { ok: false, error: "Network error toggling camera state." };
      } finally {
        setBusySourceId(null);
      }
    },
    [isQuotaFull, quota?.max_cameras, quota?.used, refresh],
  );

  const deleteCamera = useCallback(
    async (cam: MediaSource): Promise<{ ok: boolean; error?: string }> => {
      setBusySourceId(cam.id);
      try {
        const res = await fetch(
          `/api/cv/sources/${encodeURIComponent(cam.id)}`,
          { method: "DELETE" },
        );
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { detail?: string };
          return { ok: false, error: data.detail || "Failed to delete camera." };
        }
        setSources((prev) => prev.filter((item) => item.id !== cam.id));
        void refresh();
        return { ok: true };
      } catch {
        return { ok: false, error: "Network error deleting camera." };
      } finally {
        setBusySourceId(null);
      }
    },
    [refresh],
  );

  const updateSourceInState = useCallback((updated: MediaSource) => {
    setSources((prev) =>
      prev.map((item) => (item.id === updated.id ? updated : item)),
    );
  }, []);

  return {
    sources,
    quota,
    brands,
    loading,
    backendConnected,
    busySourceId,
    quotaNotice,
    setQuotaNotice,
    isQuotaFull,
    refresh,
    createCamera,
    toggleCameraState,
    deleteCamera,
    updateSourceInState,
  };
}
