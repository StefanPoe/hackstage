import { useEffect, useRef, useState } from "react";
import { RefreshCw, Radio, WifiOff } from "lucide-react";
import {
  DEFAULT_STAND_PERIMETER,
  type MediaSource,
  type PerimeterPoint,
  type StreamTelemetry,
} from "../types/contracts";

function clonePoints(points?: PerimeterPoint[]): PerimeterPoint[] {
  const base =
    points && points.length >= 3 ? points : DEFAULT_STAND_PERIMETER;
  return base.map(([x, y]) => [x, y]);
}

export function isRemoteLiveStream(source: MediaSource): boolean {
  const url = (source.url ?? "").trim();
  if (!url) return false;
  if (!/^(rtsps?|https?):\/\//i.test(url)) return false;
  if (/\.(mp4|mov|webm|m4v)(\?.*)?$/i.test(url)) return false;
  return true;
}

interface RemoteStreamPreviewProps {
  source: MediaSource;
  brandName?: string | null;
  rounded?: boolean;
  editablePerimeter?: boolean;
  onSourceUpdated?: (updated: MediaSource) => void;
}

type StreamConnectionState = "connecting" | "live" | "offline";

export function RemoteStreamPreview({
  source,
  brandName,
  rounded = true,
  editablePerimeter = false,
  onSourceUpdated,
}: RemoteStreamPreviewProps) {
  const [connectionState, setConnectionState] =
    useState<StreamConnectionState>("connecting");
  const [retryCount, setRetryCount] = useState(0);
  const [perimeter, setPerimeter] = useState<PerimeterPoint[]>(() =>
    clonePoints(source.perimeter),
  );
  const [editingPerimeter, setEditingPerimeter] = useState(false);
  const [savingPerimeter, setSavingPerimeter] = useState(false);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [telemetry, setTelemetry] = useState<StreamTelemetry | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [mountNonce] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await fetch(
          `/api/cv/sources/${encodeURIComponent(source.id)}/telemetry`,
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as StreamTelemetry;
        if (!cancelled) setTelemetry(data);
      } catch {
        // Silent retry on next poll
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 2500);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [source.id]);

  useEffect(() => {
    if (!editingPerimeter) {
      setPerimeter(clonePoints(source.perimeter));
    }
  }, [source.id, source.perimeter, editingPerimeter]);

  const webrtcUrl = source.webrtc_url?.trim() || null;
  const customMjpegUrl = source.mjpeg_url?.trim() || null;
  const frameUrl = `/api/cv/sources/${encodeURIComponent(source.id)}/frame.jpg`;
  const isHttps =
    typeof window !== "undefined" && window.location.protocol === "https:";
  const defaultMjpegUrl = isHttps
    ? `/api/cv/sources/${encodeURIComponent(source.id)}/stream`
    : null;
  const effectiveMjpegUrl = customMjpegUrl || defaultMjpegUrl;
  const [frameObjectUrl, setFrameObjectUrl] = useState<string | null>(null);
  const mjpegSrc = effectiveMjpegUrl
    ? `${effectiveMjpegUrl}${effectiveMjpegUrl.includes("?") ? "&" : "?"}s=${mountNonce}-${retryCount}`
    : null;
  const iframeSrc =
    webrtcUrl && retryCount > 0
      ? `${webrtcUrl}${webrtcUrl.includes("?") ? "&" : "?"}t=${retryCount}`
      : webrtcUrl;

  useEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setConnectionState("live");
    } else {
      setConnectionState("connecting");
    }
  }, [source.id, source.url, source.webrtc_url, source.mjpeg_url, retryCount]);

  // Poll single JPEG frames instead of holding open 6+ persistent HTTP/1.1 MJPEG sockets
  // (which exhausts Chromium's 6-connection-per-origin limit and stalls API/telemetry fetches).
  useEffect(() => {
    if (iframeSrc || mjpegSrc) return;
    let cancelled = false;
    let timerId: number | null = null;
    let currentUrl: string | null = null;
    let consecutiveErrors = 0;

    const scheduleNext = (ms: number) => {
      if (!cancelled) {
        timerId = window.setTimeout(() => void fetchFrame(), ms);
      }
    };

    const fetchFrame = async () => {
      try {
        const res = await fetch(`${frameUrl}?t=${Date.now()}`, {
          cache: "no-store",
        });
        if (cancelled) return;
        if (res.status === 204) {
          scheduleNext(500);
          return;
        }
        if (!res.ok) {
          consecutiveErrors += 1;
          if (consecutiveErrors >= 5) {
            setConnectionState("offline");
          }
          scheduleNext(1200);
          return;
        }
        const blob = await res.blob();
        if (cancelled) return;
        const nextUrl = URL.createObjectURL(blob);
        if (currentUrl) URL.revokeObjectURL(currentUrl);
        currentUrl = nextUrl;
        consecutiveErrors = 0;
        setFrameObjectUrl(nextUrl);
        setConnectionState("live");
        scheduleNext(45);
      } catch {
        if (cancelled) return;
        consecutiveErrors += 1;
        if (consecutiveErrors >= 5) {
          setConnectionState("offline");
        }
        scheduleNext(1200);
      }
    };

    void fetchFrame();
    return () => {
      cancelled = true;
      if (timerId !== null) window.clearTimeout(timerId);
      if (currentUrl) URL.revokeObjectURL(currentUrl);
    };
  }, [frameUrl, iframeSrc, mjpegSrc, retryCount]);

  const roleLabel =
    source.role === "stage"
      ? "Stage · Logos Only"
      : source.role === "stand"
        ? "Stand · People + Dwell"
        : null;

  const isStand = source.role !== "stage";

  const updatePointFromPointer = (clientX: number, clientY: number, idx: number) => {
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = Math.min(0.98, Math.max(0.02, (clientX - rect.left) / rect.width));
    const ny = Math.min(0.98, Math.max(0.02, (clientY - rect.top) / rect.height));
    setPerimeter((prev) =>
      prev.map((pt, i) => (i === idx ? [Number(nx.toFixed(4)), Number(ny.toFixed(4))] : pt)),
    );
  };

  const handleSavePerimeter = async () => {
    setSavingPerimeter(true);
    setSaveError(null);
    try {
      const res = await fetch(
        `/api/cv/sources/${encodeURIComponent(source.id)}/perimeter`,
        {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ perimeter }),
        },
      );
      if (!res.ok) {
        throw new Error(`Failed to save perimeter (${res.status})`);
      }
      const updated = (await res.json()) as MediaSource;
      onSourceUpdated?.(updated);
      setEditingPerimeter(false);
    } catch (err) {
      setSaveError(
        err instanceof Error ? err.message : "Failed to save perimeter",
      );
    } finally {
      setSavingPerimeter(false);
    }
  };

  const handleCancelEdit = () => {
    setPerimeter(clonePoints(source.perimeter));
    setSaveError(null);
    setDragIndex(null);
    setEditingPerimeter(false);
  };

  return (
    <div
      className={`overflow-hidden border border-white/[0.08] bg-[#303033] ${
        rounded ? "rounded" : ""
      }`}
    >
      <div
        ref={containerRef}
        className="relative aspect-video w-full overflow-hidden bg-[#303033]"
        onPointerMove={(e) => {
          if (editingPerimeter && dragIndex !== null) {
            updatePointFromPointer(e.clientX, e.clientY, dragIndex);
          }
        }}
        onPointerUp={() => setDragIndex(null)}
        onPointerCancel={() => setDragIndex(null)}
      >
      {/* Active stream player: WebRTC iframe, custom MJPEG URL, or pooled live JPEG frames */}
      {iframeSrc ? (
        <iframe
          key={`webrtc-${source.id}-${retryCount}`}
          src={iframeSrc}
          title={`${source.name} WebRTC live stream`}
          className={`h-full w-full border-0 transition-opacity duration-150 ${
            connectionState === "live" ? "opacity-100" : "opacity-0"
          }`}
          allow="autoplay; fullscreen"
          onLoad={() => setConnectionState("live")}
          onError={() => setConnectionState("offline")}
        />
      ) : mjpegSrc ? (
        <img
          ref={imgRef}
          key={`mjpeg-${source.id}-${mountNonce}-${retryCount}`}
          src={mjpegSrc}
          alt={`${source.name} live stream`}
          className={`h-full w-full object-cover transition-opacity duration-150 ${
            connectionState === "live" ? "opacity-100" : "opacity-0"
          }`}
          onLoad={() => setConnectionState("live")}
          onError={() => setConnectionState("offline")}
        />
      ) : frameObjectUrl ? (
        <img
          src={frameObjectUrl}
          alt={`${source.name} live stream`}
          className={`h-full w-full object-cover transition-opacity duration-150 ${
            connectionState === "live" ? "opacity-100" : "opacity-0"
          }`}
        />
      ) : null}

      {/* Stand perimeter SVG overlay */}
      {isStand && connectionState === "live" && perimeter.length >= 3 && (
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className={`absolute inset-0 h-full w-full ${
            editingPerimeter ? "pointer-events-auto" : "pointer-events-none"
          }`}
        >
          <polygon
            points={perimeter
              .map(([nx, ny]) => `${nx * 100},${ny * 100}`)
              .join(" ")}
            fill="rgba(245, 160, 0, 0.12)"
            stroke="#F5A000"
            strokeWidth="0.6"
          />
          {editingPerimeter &&
            perimeter.map(([nx, ny], idx) => (
              <circle
                key={idx}
                cx={nx * 100}
                cy={ny * 100}
                r={2.2}
                fill={dragIndex === idx ? "#FFC247" : "#F5A000"}
                stroke="#222222"
                strokeWidth="0.5"
                className="cursor-grab active:cursor-grabbing"
                onPointerDown={(e) => {
                  e.stopPropagation();
                  (e.target as Element).setPointerCapture?.(e.pointerId);
                  setDragIndex(idx);
                }}
              />
            ))}
        </svg>
      )}

      {/* Top status bar overlay when live */}
      {connectionState === "live" && (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-2 bg-gradient-to-b from-[#303033]/85 to-transparent px-3 py-2">
          <span className="inline-flex items-center gap-2 rounded border border-[#22C98B]/40 bg-[#303033]/90 px-2 py-0.5 text-[11px] font-medium text-[#22C98B] tabular-nums">
            <span className="h-2 w-2 rounded-full bg-[#22C98B]" />
            {iframeSrc ? "LIVE · WebRTC" : mjpegSrc ? "LIVE · MJPEG" : "LIVE · CV"}
          </span>
          <div className="flex items-center gap-2">
            {roleLabel && (
              <span className="rounded border border-white/[0.08] bg-[#303033]/90 px-2 py-0.5 text-[11px] text-[#F8F8F8]">
                {roleLabel}
              </span>
            )}
            {brandName && (
              <span className="rounded border border-[#FFE0A3]/40 bg-[#303033]/90 px-2 py-0.5 text-[11px] text-[#FFE0A3]">
                {brandName}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Connecting fallback overlay */}
      {connectionState === "connecting" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#303033] p-4 text-center">
          <div className="flex h-10 w-10 items-center justify-center border border-white/[0.08] bg-[#3D3D41] text-[#F5A000]">
            <Radio className="h-4 w-4 animate-pulse" strokeWidth={1.5} />
          </div>
          <div className="text-xs font-semibold text-[#F8F8F8]">
            Connecting to {iframeSrc ? "WebRTC" : "MJPEG"} live stream...
          </div>
          {source.url && (
            <div className="max-w-full truncate px-2 text-[11px] text-[#B8B8BE]">
              {source.url}
            </div>
          )}
          {roleLabel && (
            <div className="rounded border border-white/[0.08] bg-[#3D3D41] px-2 py-0.5 text-[11px] text-[#B8B8BE]">
              {roleLabel}
            </div>
          )}
        </div>
      )}

      {/* Offline / error fallback overlay */}
      {connectionState === "offline" && (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[#303033] p-4 text-center">
          <div className="flex h-10 w-10 items-center justify-center border border-[#FF5757]/40 bg-[#3D3D41] text-[#FF5757]">
            <WifiOff className="h-4 w-4" strokeWidth={1.5} />
          </div>
          <div className="space-y-1">
            <div className="text-xs font-semibold text-[#F8F8F8]">
              Stream offline or unreachable
            </div>
            {source.url && (
              <div className="mx-auto max-w-[260px] truncate text-[11px] text-[#B8B8BE]">
                {source.url}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setRetryCount((n) => n + 1)}
            className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1.5 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247]"
          >
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            Reconnect
          </button>
        </div>
      )}
      </div>

      {/* Live CV telemetry strip (Stand: crowd & dwell; Stage: OCR & brand hits) */}
      {telemetry && telemetry.active && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#3D3D41] px-3 py-2 text-[11px] tabular-nums">
          {isStand ? (
            <>
              <div className="flex flex-wrap items-center gap-3 text-[#B8B8BE]">
                <span>
                  People:{" "}
                  <strong className="font-semibold text-[#F8F8F8]">
                    {telemetry.people_count}
                  </strong>
                </span>
                <span>
                  In Zone:{" "}
                  <strong className="font-semibold text-[#22C98B]">
                    {telemetry.inside_perimeter}
                  </strong>
                </span>
                <span>
                  Counted:{" "}
                  <strong className="font-semibold text-[#FF874D]">
                    {telemetry.counted_visitors}
                  </strong>
                </span>
                <span>
                  Avg Dwell:{" "}
                  <strong className="font-semibold text-[#FF874D]">
                    {telemetry.avg_dwell_sec.toFixed(1)}s
                  </strong>
                </span>
              </div>
              <span className="text-[#B8B8BE]">
                {telemetry.frames_analyzed} frames
              </span>
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 text-[#B8B8BE]">
                <span>
                  Brand Hits:{" "}
                  <strong className="font-semibold text-[#FFBE32]">
                    {telemetry.detections_count}
                  </strong>
                </span>
                {telemetry.ocr_texts.length > 0 ? (
                  <span className="flex flex-wrap items-center gap-1">
                    <span className="text-[#B8B8BE]">OCR:</span>
                    {telemetry.ocr_texts.slice(0, 4).map((txt, i) => (
                      <span
                        key={`${txt}-${i}`}
                        className="rounded border border-[#FFBE32]/30 bg-[#303033] px-1.5 py-0.5 text-[10px] font-medium text-[#FFE0A3]"
                      >
                        {txt}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="text-[#B8B8BE]">
                    Scanning stage signage &amp; LEDs...
                  </span>
                )}
              </div>
              <span className="text-[#B8B8BE]">
                {telemetry.frames_analyzed} frames
              </span>
            </>
          )}
        </div>
      )}

      {editablePerimeter && isStand && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#303033] px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-medium text-[#F8F8F8]">
              {editingPerimeter ? "Drag the 4 corners" : "Stand perimeter"}
            </span>
            {saveError && (
              <span className="text-[11px] text-[#FF5757]">{saveError}</span>
            )}
          </div>
          {editingPerimeter ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPerimeter(clonePoints(DEFAULT_STAND_PERIMETER))}
                disabled={savingPerimeter}
                className="cursor-pointer rounded-none border border-white/[0.12] bg-[#3D3D41] px-2.5 py-1 text-[11px] font-medium text-[#F8F8F8] transition-colors hover:bg-[#48484D] disabled:opacity-50"
              >
                Reset
              </button>
              <button
                type="button"
                onClick={handleCancelEdit}
                disabled={savingPerimeter}
                className="cursor-pointer rounded-none border border-white/[0.12] bg-[#3D3D41] px-2.5 py-1 text-[11px] font-medium text-[#B8B8BE] transition-colors hover:bg-[#48484D] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleSavePerimeter()}
                disabled={savingPerimeter}
                className="cursor-pointer rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1 text-[11px] font-bold text-[#222222] transition-colors hover:bg-[#FFC247] disabled:opacity-50"
              >
                {savingPerimeter ? "Saving..." : "Save perimeter"}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSaveError(null);
                setEditingPerimeter(true);
              }}
              className="cursor-pointer rounded-none border border-white/[0.12] bg-[#3D3D41] px-2.5 py-1 text-[11px] font-medium text-[#F8F8F8] transition-colors hover:border-[#F5A000] hover:text-[#F5A000]"
            >
              Edit perimeter
            </button>
          )}
        </div>
      )}
    </div>
  );
}
