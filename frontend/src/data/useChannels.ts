import { useCallback, useEffect, useRef, useState } from "react";
import { publicDemo, request } from "./backend";
import { useStore } from "./store";
import type { EventChannel } from "../types/contracts";

const base = "/api/channels";

export function useChannels<T>(feed: "livestream-timestamps" | "social-captures") {
  const { live, notify } = useStore();
  const [data, setData] = useState<{ channels: EventChannel[]; items: T[] }>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const refresh = useCallback(async () => {
    if (publicDemo) return setData({ channels: [], items: [] });
    controller.current?.abort();
    const next = new AbortController();
    controller.current = next;
    try {
      const [channels, items] = await Promise.all([
        request<EventChannel[]>(base, "GET", undefined, next.signal),
        request<T[]>(base + "/" + feed + "?limit=500", "GET", undefined, next.signal),
      ]);
      if (!next.signal.aborted) {
        setData({ channels: channels.filter(c => c.id !== "ch_main_stage_yt_live"), items });
        setError("");
      }
    } catch (e) {
      if (!next.signal.aborted) setError(e instanceof Error ? e.message : "Could not load channels");
    }
  }, [feed]);
  useEffect(() => {
    void refresh();
    return () => controller.current?.abort();
  }, [refresh, live.snapshot]);
  async function change(path: string, method: "DELETE" | "POST", payload?: unknown) {
    if (busy || publicDemo) return false;
    setBusy(true);
    try {
      await request(base + path, method, payload);
      await live.refresh();
      return true;
    } catch (e) {
      notify(e instanceof Error ? e.message : "Channel update failed");
      return false;
    } finally { setBusy(false); }
  }
  return { data, error, busy, change };
}
