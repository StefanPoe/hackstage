import { useEffect, useState } from "react";
import { RefreshCw, Radio, WifiOff } from "lucide-react";
import type { MediaSource } from "../types/contracts";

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
}

type StreamConnectionState = "connecting" | "live" | "offline";

export function RemoteStreamPreview({
  source,
  brandName,
  rounded = true,
}: RemoteStreamPreviewProps) {
  const [connectionState, setConnectionState] =
    useState<StreamConnectionState>("connecting");
  const [retryCount, setRetryCount] = useState(0);

  const webrtcUrl = source.webrtc_url?.trim() || null;
  const baseMjpegUrl =
    source.mjpeg_url?.trim() ||
    `/api/cv/sources/${encodeURIComponent(source.id)}/stream`;
  const mjpegSrc =
    retryCount === 0
      ? baseMjpegUrl
      : `${baseMjpegUrl}${baseMjpegUrl.includes("?") ? "&" : "?"}t=${retryCount}`;
  const iframeSrc =
    webrtcUrl && retryCount > 0
      ? `${webrtcUrl}${webrtcUrl.includes("?") ? "&" : "?"}t=${retryCount}`
      : webrtcUrl;

  useEffect(() => {
    setConnectionState("connecting");
  }, [source.id, source.url, source.webrtc_url, source.mjpeg_url, retryCount]);

  const roleLabel =
    source.role === "stage"
      ? "Stage · Logos Only"
      : source.role === "stand"
        ? "Stand · People + Dwell"
        : null;

  return (
    <div
      className={`relative aspect-video w-full overflow-hidden border border-white/[0.08] bg-[#303033] ${
        rounded ? "rounded" : ""
      }`}
    >
      {/* Active stream player: WebRTC iframe when available, otherwise MJPEG img */}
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
      ) : (
        <img
          key={`mjpeg-${source.id}-${retryCount}`}
          src={mjpegSrc}
          alt={`${source.name} live stream`}
          className={`h-full w-full object-cover transition-opacity duration-150 ${
            connectionState === "live" ? "opacity-100" : "opacity-0"
          }`}
          onLoad={() => setConnectionState("live")}
          onError={() => setConnectionState("offline")}
        />
      )}

      {/* Top status bar overlay when live */}
      {connectionState === "live" && (
        <div className="pointer-events-none absolute inset-x-0 top-0 flex items-center justify-between gap-2 bg-gradient-to-b from-[#303033]/85 to-transparent px-3 py-2">
          <span className="inline-flex items-center gap-2 rounded border border-[#22C98B]/40 bg-[#303033]/90 px-2 py-0.5 text-[11px] font-medium text-[#22C98B] tabular-nums">
            <span className="h-2 w-2 rounded-full bg-[#22C98B]" />
            {iframeSrc ? "LIVE · WebRTC" : "LIVE · MJPEG"}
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
  );
}
