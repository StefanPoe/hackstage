import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Calendar,
  Camera,
  ExternalLink,
  FileSearch,
  Hash,
  Instagram,
  MapPin,
  Music2,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Settings,
  Trash2,
  Upload,
  X,
  Youtube,
  ZoomIn,
} from "lucide-react";
import type {
  ChannelPlatform,
  EventChannel,
  LivestreamTimestamp,
  SocialCapture,
} from "../types/contracts";

interface PlatformMeta {
  value: ChannelPlatform;
  label: string;
  placeholder: string;
  badgeClass: string;
}

const PLATFORMS: PlatformMeta[] = [
  {
    value: "instagram",
    label: "Instagram @username",
    placeholder: "@festival_official",
    badgeClass: "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]",
  },
  {
    value: "youtube",
    label: "YouTube @channel / Live URL",
    placeholder: "https://youtube.com/watch?v=... or @StageLive",
    badgeClass: "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]",
  },
  {
    value: "tiktok",
    label: "TikTok @username",
    placeholder: "@festival_tiktok",
    badgeClass: "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]",
  },
  {
    value: "hashtag",
    label: "Festival #hashtag",
    placeholder: "#SummerFest2026",
    badgeClass: "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]",
  },
  {
    value: "location",
    label: "Festival Location",
    placeholder: "Main Arena, Cluj-Napoca",
    badgeClass: "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]",
  },
];

function PlatformIcon({ platform, className = "h-3.5 w-3.5" }: { platform: string; className?: string }) {
  switch (platform) {
    case "instagram":
      return <Instagram className={className} strokeWidth={1.5} />;
    case "youtube":
      return <Youtube className={className} strokeWidth={1.5} />;
    case "tiktok":
      return <Music2 className={className} strokeWidth={1.5} />;
    case "hashtag":
      return <Hash className={className} strokeWidth={1.5} />;
    case "location":
      return <MapPin className={className} strokeWidth={1.5} />;
    default:
      return <Radar className={className} strokeWidth={1.5} />;
  }
}

function formatTime(iso?: string | null): string {
  if (!iso) return "Never scanned";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function formatDateWindow(dateFrom?: string | null, dateTo?: string | null): string {
  if (dateFrom && dateTo) return `${dateFrom} → ${dateTo}`;
  if (dateFrom) return `${dateFrom} → Today`;
  if (dateTo) return `Until ${dateTo}`;
  return "All dates";
}

function isDateRangePlatform(platform: ChannelPlatform): boolean {
  return (
    platform === "instagram" ||
    platform === "tiktok" ||
    platform === "hashtag" ||
    platform === "location"
  );
}

function getRelatedPlatforms(selected: ChannelPlatform): ChannelPlatform[] {
  switch (selected) {
    case "instagram":
      return ["instagram", "hashtag", "location"];
    case "tiktok":
      return ["tiktok", "hashtag", "location"];
    case "youtube":
      return ["youtube"];
    case "hashtag":
      return ["hashtag"];
    case "location":
      return ["location"];
  }
}

function getPlatformScopeLabel(selected: ChannelPlatform): string {
  switch (selected) {
    case "instagram":
      return "Instagram · incl. #hashtags & locations";
    case "tiktok":
      return "TikTok · incl. #hashtags & locations";
    case "youtube":
      return "YouTube";
    case "hashtag":
      return "#Hashtag (Instagram & TikTok)";
    case "location":
      return "Location (Instagram & TikTok)";
  }
}

interface ScraperConfig {
  apify_configured: boolean;
  apify_source: "proxy" | "env" | "saved" | "none";
  proxy_url: string | null;
  token_preview: string | null;
}

interface ChannelScanResponse {
  items_added?: number;
  livestream_timestamps_added?: number;
  social_captures_added?: number;
  items_scanned?: number;
  skipped_outside_window?: number;
  duplicates_skipped?: number;
  scraper_message?: string;
  message?: string;
}

function formatScanTelemetry(data: ChannelScanResponse, fallbackLabel: string): string {
  const hasTelemetry =
    typeof data.items_scanned === "number" ||
    typeof data.skipped_outside_window === "number" ||
    typeof data.duplicates_skipped === "number" ||
    Boolean(data.scraper_message);
  if (!hasTelemetry) {
    return data.message ?? fallbackLabel;
  }
  const added = data.items_added ?? 0;
  const scanned = data.items_scanned ?? 0;
  const outside = data.skipped_outside_window ?? 0;
  const dupes = data.duplicates_skipped ?? 0;
  const parts = [
    `${fallbackLabel}: +${added} new`,
    `${scanned} scanned`,
    `${outside} outside window`,
    `${dupes} duplicate(s) skipped`,
  ];
  const base = parts.join(" · ");
  return data.scraper_message ? `${base} — ${data.scraper_message}` : base;
}

function getMethodBadge(method: string): { label: string; className: string } {
  switch (method) {
    case "youtube_captions":
      return {
        label: "Shoutout · Transcript",
        className: "border-[#22C98B]/40 bg-[#22C98B]/15 text-[#22C98B]",
      };
    case "thumbnail_cv":
      return {
        label: "Visual CV",
        className: "border-[#FFE0A3]/40 bg-[#FFE0A3]/15 text-[#FFE0A3]",
      };
    case "text_exact":
      return {
        label: "Metadata",
        className: "border-white/[0.08] bg-[#3D3D41] text-[#F8F8F8]",
      };
    case "demo_audit":
      return {
        label: "Preview",
        className: "border-[#FF874D]/40 bg-[#FF874D]/15 text-[#FF874D]",
      };
    default:
      return {
        label: method,
        className: "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]",
      };
  }
}

function LiveYoutubeStreamMonitor({
  channel,
  scanning,
  onScanStream,
  onTimestampSaved,
}: {
  channel: EventChannel;
  scanning: boolean;
  onScanStream: () => void;
  onTimestampSaved: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureRef = useRef<HTMLCanvasElement | null>(null);
  const inFlightRef = useRef(false);

  const [cvLive, setCvLive] = useState(true);
  const [boxes, setBoxes] = useState<
    Array<{ label?: string; brand_name?: string; confidence?: number; bbox: number[] }>
  >([]);
  const [lastHit, setLastHit] = useState<string | null>(null);

  const analyzeFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.paused || inFlightRef.current) return;
    const rawW = video.videoWidth || 640;
    const rawH = video.videoHeight || 360;
    if (rawW <= 0 || rawH <= 0) return;

    inFlightRef.current = true;
    try {
      const scale = rawW > 640 ? 640 / rawW : 1;
      const capW = Math.max(1, Math.round(rawW * scale));
      const capH = Math.max(1, Math.round(rawH * scale));
      const cap = captureRef.current ?? document.createElement("canvas");
      captureRef.current = cap;
      cap.width = capW;
      cap.height = capH;
      const ctx = cap.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, capW, capH);

      const blob = await new Promise<Blob | null>((resolve) => {
        try {
          cap.toBlob((b) => resolve(b), "image/jpeg", 0.82);
        } catch {
          resolve(null);
        }
      });
      if (!blob) return;

      const sec = Math.max(0, Math.floor(video.currentTime || 0));
      const form = new FormData();
      form.append("file", blob, "yt-frame.jpg");
      form.append("source_id", channel.id);
      form.append(
        "source_name",
        channel.display_name || "Main Stage — Official YouTube Livestream",
      );
      form.append("channel_id", channel.id);
      form.append("livestream_url", channel.identifier);
      form.append("video_timestamp_sec", String(sec));
      form.append("frame_interval_sec", "1.2");
      form.append("perimeter_enabled", "false");

      const res = await fetch("/api/cv/analyze-frame", {
        method: "POST",
        body: form,
      });
      if (!res.ok) return;
      const json = (await res.json()) as {
        boxes?: Array<{
          kind?: string;
          label?: string;
          brand_name?: string;
          confidence?: number;
          bbox?: number[];
        }>;
        detections?: Array<{
          kind?: string;
          brand_name?: string;
          confidence?: number;
        }>;
      };

      const logoBoxes = (json.boxes ?? []).filter(
        (b): b is { label?: string; brand_name?: string; confidence?: number; bbox: number[] } =>
          Array.isArray(b.bbox) &&
          b.bbox.length === 4 &&
          b.kind !== "person" &&
          b.kind !== "stand_people",
      );
      setBoxes(logoBoxes);

      const hit = (json.detections ?? []).find((d) => d.kind !== "stand_people");
      if (hit) {
        const mm = String(Math.floor(sec / 60)).padStart(2, "0");
        const ss = String(sec % 60).padStart(2, "0");
        const conf = Math.round((hit.confidence ?? 0.85) * 100);
        setLastHit(`${mm}:${ss} · ${hit.brand_name ?? "Brand"} · ${conf}%`);
        onTimestampSaved();
      }
    } catch {
      // Transient frame errors are ignored while streaming
    } finally {
      inFlightRef.current = false;
    }
  }, [channel.display_name, channel.id, channel.identifier, onTimestampSaved]);

  useEffect(() => {
    if (!cvLive) {
      setBoxes([]);
      return;
    }
    const id = window.setInterval(() => {
      void analyzeFrame();
    }, 1200);
    return () => window.clearInterval(id);
  }, [cvLive, analyzeFrame]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = rect.width;
    const cssH = rect.height;
    if (cssW <= 0 || cssH <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(cssW * dpr);
    canvas.height = Math.round(cssH * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    if (!cvLive) return;
    for (const b of boxes) {
      const [nx, ny, nw, nh] = b.bbox;
      const x = nx * cssW;
      const y = ny * cssH;
      const w = nw * cssW;
      const h = nh * cssH;
      ctx.strokeStyle = "#FFBE32";
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);

      const conf = Math.round((b.confidence ?? 0.85) * 100);
      const tag = `${b.brand_name || b.label || "BRAND"} · ${conf}%`;
      ctx.font = '600 11px "Fira Sans", sans-serif';
      const tw = ctx.measureText(tag).width + 10;
      const ty = Math.max(0, y - 20);
      ctx.fillStyle = "#FFBE32";
      ctx.fillRect(x, ty, tw, 18);
      ctx.fillStyle = "#222222";
      ctx.fillText(tag, x + 5, ty + 13);
    }
  }, [boxes, cvLive]);

  return (
    <div className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#3D3D41]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#303033] px-4 py-2.5">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 rounded bg-[#FF5757]/15 px-2 py-0.5 font-mono text-[10px] font-bold text-[#FF5757]">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-[#FF5757]" />
            LIVE
          </span>
          <Youtube className="h-4 w-4 shrink-0 text-[#FF5757]" strokeWidth={1.5} />
          <span className="truncate text-xs font-semibold text-[#F8F8F8]">
            {channel.display_name || "Main Stage — Official YouTube Livestream"}
          </span>
          {lastHit && (
            <span className="rounded border border-[#FFBE32]/40 bg-[#FFBE32]/15 px-2 py-0.5 font-mono text-[11px] font-medium text-[#FFBE32] tabular-nums">
              {lastHit}
            </span>
          )}
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setCvLive((v) => !v)}
            className={`inline-flex cursor-pointer items-center gap-2 rounded-none border px-2.5 py-1 font-mono text-[11px] font-semibold transition-colors ${
              cvLive
                ? "border-[#22C98B]/50 bg-[#22C98B]/20 text-[#22C98B]"
                : "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE] hover:text-[#F8F8F8]"
            }`}
          >
            CV Live: {cvLive ? "ON" : "OFF"}
          </button>
          <button
            type="button"
            onClick={onScanStream}
            disabled={scanning}
            className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1 text-[11px] font-bold text-[#222222] transition-colors hover:bg-[#FFC247] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3 w-3 ${scanning ? "animate-spin" : ""}`}
              strokeWidth={1.75}
            />
            {scanning ? "Scanning..." : "Scan Stream"}
          </button>
        </div>
      </div>
      <div className="bg-[#222222] p-4">
        <div className="relative mx-auto aspect-video max-w-3xl overflow-hidden rounded border border-white/[0.08] bg-black">
          <video
            ref={videoRef}
            src={channel.identifier}
            autoPlay
            loop
            muted
            playsInline
            controls
            className="h-full w-full object-contain"
          />
          <canvas
            ref={canvasRef}
            className="pointer-events-none absolute inset-0 h-full w-full"
          />
        </div>
      </div>
    </div>
  );
}

export interface ChannelScraperPanelProps {
  onScanComplete?: () => void;
}

export function ChannelScraperPanel({ onScanComplete }: ChannelScraperPanelProps) {
  const [channels, setChannels] = useState<EventChannel[]>([]);
  const [captures, setCaptures] = useState<SocialCapture[]>([]);
  const [timestamps, setTimestamps] = useState<LivestreamTimestamp[]>([]);

  const [platform, setPlatform] = useState<ChannelPlatform>("instagram");
  const [identifier, setIdentifier] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [sampleText, setSampleText] = useState("");

  const [editingDatesId, setEditingDatesId] = useState<string | null>(null);
  const [editDateFrom, setEditDateFrom] = useState("");
  const [editDateTo, setEditDateTo] = useState("");
  const [savingDates, setSavingDates] = useState(false);

  const [inspectingId, setInspectingId] = useState<string | null>(null);
  const [inspectPostUrl, setInspectPostUrl] = useState("");
  const [inspectCaption, setInspectCaption] = useState("");
  const [inspectPostDate, setInspectPostDate] = useState("");
  const [inspectFile, setInspectFile] = useState<File | null>(null);
  const [analyzingPost, setAnalyzingPost] = useState(false);

  const [captureBrandFilter, setCaptureBrandFilter] = useState<string>("all");
  const [timestampBrandFilter, setTimestampBrandFilter] = useState<string>("all");
  const [showAllCaptures, setShowAllCaptures] = useState(false);
  const [showAllTimestamps, setShowAllTimestamps] = useState(false);
  const [lightboxCapture, setLightboxCapture] = useState<SocialCapture | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [scanningAll, setScanningAll] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());

  const [scraperConfig, setScraperConfig] = useState<ScraperConfig | null>(null);
  const [configDrawerOpen, setConfigDrawerOpen] = useState(false);
  const [apifyTokenInput, setApifyTokenInput] = useState("");
  const [apifyProxyInput, setApifyProxyInput] = useState("");
  const [savingConfig, setSavingConfig] = useState(false);

  const markImageFailed = useCallback((url: string) => {
    setFailedImages((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);

  const selectedMeta = PLATFORMS.find((p) => p.value === platform) ?? PLATFORMS[0];

  const loadAll = useCallback(async () => {
    try {
      const [chRes, scRes, tsRes, cfgRes] = await Promise.all([
        fetch("/api/channels"),
        fetch("/api/channels/social-captures?limit=100"),
        fetch("/api/channels/livestream-timestamps?limit=100"),
        fetch("/api/channels/scraper-config"),
      ]);
      if (chRes.ok) setChannels((await chRes.json()) as EventChannel[]);
      if (scRes.ok) setCaptures((await scRes.json()) as SocialCapture[]);
      if (tsRes.ok) setTimestamps((await tsRes.json()) as LivestreamTimestamp[]);
      if (cfgRes.ok) setScraperConfig((await cfgRes.json()) as ScraperConfig);
      setFailedImages(new Set());
    } catch {
      setErrorBanner("Could not reach channel scraper API.");
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleToggleConfigDrawer = () => {
    setConfigDrawerOpen((prev) => {
      const next = !prev;
      if (next && scraperConfig?.proxy_url && !apifyProxyInput) {
        setApifyProxyInput(scraperConfig.proxy_url);
      }
      return next;
    });
  };

  const handleSaveScraperConfig = async (e: FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/channels/scraper-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apify_token: apifyTokenInput.trim() || null,
          apify_proxy_url: apifyProxyInput.trim() || null,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(err.detail ?? "Failed to save scraper config");
      }
      const updated = (await res.json()) as ScraperConfig;
      setScraperConfig(updated);
      setApifyTokenInput("");
      setApifyProxyInput(updated.proxy_url ?? "");
      setConfigDrawerOpen(false);
      setStatusBanner(
        updated.apify_configured
          ? `Scraper engine updated: Apify Live Active (${updated.apify_source}).`
          : "Scraper engine set to Zero-Key Mode."
      );
      await loadAll();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to save scraper config");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleClearScraperConfig = async () => {
    setSavingConfig(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await fetch("/api/channels/scraper-config", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          clear_token: true,
          clear_proxy: true,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(err.detail ?? "Failed to clear scraper config");
      }
      const updated = (await res.json()) as ScraperConfig;
      setScraperConfig(updated);
      setApifyTokenInput("");
      setApifyProxyInput("");
      setStatusBanner("Cleared saved Apify credentials.");
      await loadAll();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to clear scraper config");
    } finally {
      setSavingConfig(false);
    }
  };

  const handleAddChannel = async (e: FormEvent) => {
    e.preventDefault();
    const cleanId = identifier.trim();
    if (!cleanId) return;
    setSubmitting(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const supportsDates = isDateRangePlatform(platform);
      const res = await fetch("/api/channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform,
          identifier: cleanId,
          display_name: displayName.trim() || undefined,
          date_from: supportsDates ? dateFrom || null : null,
          date_to: supportsDates ? dateTo || null : null,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(err.detail ?? "Failed to add channel");
      }
      const created = (await res.json()) as EventChannel;
      setChannels((prev) => [created, ...prev]);
      setIdentifier("");
      setDisplayName("");
      setDateFrom("");
      setDateTo("");
      setStatusBanner(`Registered ${created.platform} channel: ${created.identifier}`);
      await loadAll();
      onScanComplete?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to add channel");
    } finally {
      setSubmitting(false);
    }
  };

  const handleScanOne = async (channel: EventChannel) => {
    setScanningId(channel.id);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const body = sampleText.trim() ? { sample_text: sampleText.trim() } : {};
      const res = await fetch(`/api/channels/${channel.id}/scan`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("Channel scan failed");
      const data = (await res.json()) as ChannelScanResponse;
      setStatusBanner(formatScanTelemetry(data, `Scanned ${channel.identifier}`));
      await loadAll();
      onScanComplete?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Channel scan failed");
    } finally {
      setScanningId(null);
    }
  };

  const handleScanAll = async () => {
    setScanningAll(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const body = sampleText.trim() ? { sample_text: sampleText.trim() } : {};
      const res = await fetch("/api/channels/scan-all", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error("Bulk channel scan failed");
      const data = (await res.json()) as {
        channels_scanned: number;
        total_items_added: number;
        items_scanned?: number;
        skipped_outside_window?: number;
        duplicates_skipped?: number;
      };
      const parts = [
        `Scanned ${data.channels_scanned} channel(s): +${data.total_items_added} new`,
        `${data.items_scanned ?? 0} scanned`,
        `${data.skipped_outside_window ?? 0} outside window`,
        `${data.duplicates_skipped ?? 0} duplicate(s) skipped`,
      ];
      setStatusBanner(parts.join(" · "));
      await loadAll();
      onScanComplete?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Bulk scan failed");
    } finally {
      setScanningAll(false);
    }
  };

  const handleDelete = async (channelId: string) => {
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/channels/${channelId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to remove channel");
      setChannels((prev) => prev.filter((c) => c.id !== channelId));
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Delete failed");
    }
  };

  const handleOpenEditDates = (channel: EventChannel) => {
    if (editingDatesId === channel.id) {
      setEditingDatesId(null);
      return;
    }
    setEditingDatesId(channel.id);
    setEditDateFrom(channel.date_from ?? "");
    setEditDateTo(channel.date_to ?? "");
  };

  const handleSaveDates = async (channel: EventChannel) => {
    setSavingDates(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const res = await fetch(`/api/channels/${channel.id}/dates`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          date_from: editDateFrom || null,
          date_to: editDateTo || null,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(err.detail ?? "Failed to update channel dates");
      }
      setEditingDatesId(null);
      await loadAll();
      setStatusBanner(`Updated date window for ${channel.identifier}`);
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to update channel dates");
    } finally {
      setSavingDates(false);
    }
  };

  const handleOpenInspect = (channel: EventChannel) => {
    if (inspectingId === channel.id) {
      setInspectingId(null);
      return;
    }
    setInspectingId(channel.id);
    setInspectPostUrl("");
    setInspectCaption("");
    setInspectPostDate("");
    setInspectFile(null);
  };

  const handleAnalyzePost = async (channel: EventChannel) => {
    if (!inspectPostUrl.trim() && !inspectCaption.trim() && !inspectFile) return;
    setAnalyzingPost(true);
    setErrorBanner(null);
    setStatusBanner(null);
    try {
      const formData = new FormData();
      formData.append("post_url", inspectPostUrl.trim());
      formData.append("caption", inspectCaption.trim());
      formData.append("post_date", inspectPostDate.trim());
      if (inspectFile) {
        formData.append("file", inspectFile);
      }
      const res = await fetch(`/api/channels/${channel.id}/analyze-post`, {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { detail?: string };
        throw new Error(err.detail ?? "Post analysis failed");
      }
      const data = (await res.json()) as ChannelScanResponse;
      setStatusBanner(formatScanTelemetry(data, `Analyzed post on ${channel.identifier}`));
      setInspectingId(null);
      setInspectPostUrl("");
      setInspectCaption("");
      setInspectPostDate("");
      setInspectFile(null);
      await loadAll();
      onScanComplete?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Post analysis failed");
    } finally {
      setAnalyzingPost(false);
    }
  };

  const handleDeleteCapture = async (captureId: string) => {
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/channels/social-captures/${captureId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete social capture");
      setCaptures((prev) => prev.filter((c) => c.id !== captureId));
      if (lightboxCapture?.id === captureId) {
        setLightboxCapture(null);
      }
      onScanComplete?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to delete social capture");
    }
  };

  const handleDeleteTimestamp = async (timestampId: string) => {
    setErrorBanner(null);
    try {
      const res = await fetch(`/api/channels/livestream-timestamps/${timestampId}`, {
        method: "DELETE",
      });
      if (!res.ok) throw new Error("Failed to delete livestream timestamp");
      setTimestamps((prev) => prev.filter((t) => t.id !== timestampId));
      onScanComplete?.();
    } catch (err) {
      setErrorBanner(err instanceof Error ? err.message : "Failed to delete livestream timestamp");
    }
  };

  const relatedPlatforms = useMemo(() => getRelatedPlatforms(platform), [platform]);
  const scopeLabel = getPlatformScopeLabel(platform);

  const platformCounts = useMemo(() => {
    const counts: Record<ChannelPlatform, number> = {
      instagram: 0,
      youtube: 0,
      tiktok: 0,
      hashtag: 0,
      location: 0,
    };
    for (const c of channels) {
      counts[c.platform] = (counts[c.platform] ?? 0) + 1;
    }
    return counts;
  }, [channels]);

  const visibleChannels = useMemo(
    () => channels.filter((c) => relatedPlatforms.includes(c.platform)),
    [channels, relatedPlatforms]
  );

  const scopedCaptures = useMemo(
    () => captures.filter((c) => relatedPlatforms.includes(c.platform as ChannelPlatform)),
    [captures, relatedPlatforms]
  );

  const scopedTimestamps = useMemo(() => {
    const channelPlatformMap = new Map<string, ChannelPlatform>();
    for (const ch of channels) {
      channelPlatformMap.set(ch.id, ch.platform);
    }
    return timestamps.filter((ts) => {
      if (!ts.channel_id) return true;
      const chPlatform = channelPlatformMap.get(ts.channel_id);
      return !chPlatform || chPlatform === "youtube";
    });
  }, [timestamps, channels]);

  const captureBrands = useMemo(() => {
    const map = new Map<string, string>();
    for (const c of scopedCaptures) {
      if (!map.has(c.brand_id)) {
        map.set(c.brand_id, c.brand_name ?? c.brand_id);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [scopedCaptures]);

  const timestampBrands = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of scopedTimestamps) {
      if (!map.has(t.brand_id)) {
        map.set(t.brand_id, t.brand_name ?? t.brand_id);
      }
    }
    return Array.from(map.entries()).map(([id, name]) => ({ id, name }));
  }, [scopedTimestamps]);

  const filteredCaptures = useMemo(
    () =>
      captureBrandFilter === "all"
        ? scopedCaptures
        : scopedCaptures.filter((c) => c.brand_id === captureBrandFilter),
    [scopedCaptures, captureBrandFilter]
  );

  const filteredTimestamps = useMemo(
    () =>
      timestampBrandFilter === "all"
        ? scopedTimestamps
        : scopedTimestamps.filter((t) => t.brand_id === timestampBrandFilter),
    [scopedTimestamps, timestampBrandFilter]
  );

  const visibleCaptures = showAllCaptures ? filteredCaptures : filteredCaptures.slice(0, 6);
  const visibleTimestamps = showAllTimestamps ? filteredTimestamps : filteredTimestamps.slice(0, 8);

  const handleSelectPlatform = (nextPlatform: ChannelPlatform) => {
    setPlatform(nextPlatform);
    setCaptureBrandFilter("all");
    setTimestampBrandFilter("all");
    setShowAllCaptures(false);
    setShowAllTimestamps(false);
  };

  return (
    <section className="space-y-6 rounded-lg border border-white/[0.08] bg-[#303033] p-4 shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div className="flex items-center gap-4">
          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-white/[0.08] bg-[#3D3D41] text-[#F5A000]">
            <Radar className="h-4 w-4" strokeWidth={1.5} />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-[#F8F8F8]">
              Organizer Channels &amp; Social Scrapers
            </h2>
            <p className="text-xs text-[#B8B8BE]">
              Monitor Instagram, YouTube livestreams, TikTok handles, festival #hashtags &amp; venue locations.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleScanAll()}
          disabled={scanningAll || channels.length === 0}
          className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-2 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanningAll ? "animate-spin" : ""}`} strokeWidth={1.5} />
          {scanningAll ? "Scanning All..." : "Scan All Channels"}
        </button>
      </div>

      {/* Scraper Engine Bar */}
      <div className="space-y-4 rounded-lg border border-white/[0.08] bg-[#3D3D41] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] font-medium uppercase tracking-wider text-[#B8B8BE]">
              Scraper Engine
            </span>
            {scraperConfig?.apify_configured ? (
              <span className="inline-flex items-center gap-2 rounded-full border border-[#22C98B]/35 bg-[#22C98B]/10 px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[#22C98B]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#22C98B]" />
                Apify Live Active ({scraperConfig.apify_source})
              </span>
            ) : (
              <span className="inline-flex items-center gap-2 rounded-full border border-white/[0.08] bg-[#303033] px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[#B8B8BE]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#B8B8BE]" />
                Zero-Key Mode (Public RSS + Direct URL/CV)
              </span>
            )}
            {scraperConfig?.token_preview && (
              <span className="font-mono text-[11px] tabular-nums text-[#B8B8BE]">
                {scraperConfig.token_preview}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleToggleConfigDrawer}
            className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-1.5 text-xs font-medium text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
          >
            <Settings className="h-3.5 w-3.5" strokeWidth={1.5} />
            Configure Apify
          </button>
        </div>

        {configDrawerOpen && (
          <form
            onSubmit={(e) => void handleSaveScraperConfig(e)}
            className="grid grid-cols-1 gap-4 border-t border-white/[0.08] pt-3 md:grid-cols-12"
          >
            <div className="md:col-span-5">
              <label className="mb-1 block text-[11px] font-medium text-[#B8B8BE]">
                Apify API Token
              </label>
              <input
                type="password"
                value={apifyTokenInput}
                onChange={(e) => setApifyTokenInput(e.target.value)}
                placeholder="apify_api_..."
                autoComplete="off"
                className="w-full rounded-md border border-white/[0.08] bg-[#303033] px-3 py-1.5 font-mono text-xs text-[#F8F8F8] placeholder:text-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
              />
            </div>
            <div className="md:col-span-4">
              <label className="mb-1 block text-[11px] font-medium text-[#B8B8BE]">
                Apify Proxy URL <span className="text-[#B8B8BE]/70">(optional)</span>
              </label>
              <input
                type="url"
                value={apifyProxyInput}
                onChange={(e) => setApifyProxyInput(e.target.value)}
                placeholder="https://...workers.dev"
                className="w-full rounded-md border border-white/[0.08] bg-[#303033] px-3 py-1.5 text-xs text-[#F8F8F8] placeholder:text-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
              />
            </div>
            <div className="flex items-end gap-2 md:col-span-3">
              <button
                type="submit"
                disabled={savingConfig || (!apifyTokenInput.trim() && !apifyProxyInput.trim())}
                className="inline-flex flex-1 cursor-pointer items-center justify-center rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1.5 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:opacity-50"
              >
                {savingConfig ? "Saving..." : "Save Config"}
              </button>
              <button
                type="button"
                onClick={() => void handleClearScraperConfig()}
                disabled={savingConfig}
                className="cursor-pointer rounded-none border border-white/[0.08] bg-[#303033] px-3 py-1.5 text-xs font-medium text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#FF5757] disabled:opacity-50"
              >
                Clear
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Add Channel Form */}
      <form onSubmit={(e) => void handleAddChannel(e)} className="space-y-4 rounded-lg border border-white/[0.08] bg-[#3D3D41] p-4">
        <div className="flex flex-wrap gap-2">
          {PLATFORMS.map((p) => {
            const active = p.value === platform;
            return (
              <button
                key={p.value}
                type="button"
                onClick={() => handleSelectPlatform(p.value)}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-none border px-3 py-2 text-xs transition-colors duration-150 ${
                  active
                    ? "border-[#F5A000] bg-[#F5A000] font-bold text-[#222222] hover:bg-[#FFC247]"
                    : "border-white/[0.08] bg-[#303033] font-medium text-[#B8B8BE] hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
                }`}
              >
                <PlatformIcon platform={p.value} />
                <span>{p.label}</span>
                <span
                  className={`rounded-none border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                    active
                      ? "border-[#222222]/25 bg-[#222222]/15 text-[#222222]"
                      : "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]"
                  }`}
                >
                  {platformCounts[p.value]}
                </span>
              </button>
            );
          })}
        </div>

        {(platform === "hashtag" || platform === "location") && (
          <div className="flex items-center gap-2 text-[11px] text-[#B8B8BE]">
            <span className="rounded-none border border-white/[0.08] bg-[#303033] px-2 py-0.5 font-medium text-[#F8F8F8]">
              Instagram &amp; TikTok
            </span>
            <span>
              {platform === "hashtag"
                ? "Tracked #hashtags are matched across both Instagram and TikTok feeds."
                : "Tracked venue locations are matched across both Instagram and TikTok feeds."}
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-12">
          <input
            type="text"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder={selectedMeta.placeholder}
            required
            className="rounded-md border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs text-[#F8F8F8] placeholder:text-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none md:col-span-5"
          />
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Label (optional, e.g. Main Stage Stream)"
            className="rounded-md border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs text-[#F8F8F8] placeholder:text-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none md:col-span-4"
          />
          <button
            type="submit"
            disabled={submitting || !identifier.trim()}
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-2 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:opacity-50 md:col-span-3"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            {submitting ? "Adding..." : "Add Channel"}
          </button>
        </div>

        {isDateRangePlatform(platform) && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className="space-y-2">
              <span className="block text-[11px] font-medium text-[#B8B8BE]">From date</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-full rounded-md border border-white/[0.08] bg-[#303033] px-3 py-2 font-mono text-xs tabular-nums text-[#F8F8F8] [color-scheme:dark] focus:border-[#F5A000] focus:outline-none"
              />
            </label>
            <label className="space-y-2">
              <span className="block text-[11px] font-medium text-[#B8B8BE]">
                To date <span className="text-[#B8B8BE]/70">(optional, blank = Today)</span>
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full rounded-md border border-white/[0.08] bg-[#303033] px-3 py-2 font-mono text-xs tabular-nums text-[#F8F8F8] [color-scheme:dark] focus:border-[#F5A000] focus:outline-none"
                />
                {dateTo && (
                  <button
                    type="button"
                    onClick={() => setDateTo("")}
                    className="shrink-0 cursor-pointer rounded-none border border-white/[0.08] bg-[#303033] px-2.5 py-2 text-[11px] font-medium text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
                  >
                    Today
                  </button>
                )}
              </div>
            </label>
          </div>
        )}

        <input
          type="text"
          value={sampleText}
          onChange={(e) => setSampleText(e.target.value)}
          placeholder="Optional sample post caption / transcript snippet to test scan matching..."
          className="w-full rounded-md border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs text-[#F8F8F8] placeholder:text-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
        />
      </form>

      {statusBanner && (
        <div className="rounded-md border border-white/[0.08] bg-[#3D3D41] px-3 py-2 font-mono text-xs tabular-nums text-[#F8F8F8]">
          {statusBanner}
        </div>
      )}
      {errorBanner && (
        <div className="rounded-md border border-[#FF5757]/40 bg-[#FF5757]/10 px-3 py-2 text-xs text-[#FF5757]">
          {errorBanner}
        </div>
      )}

      {/* Registered Channels List */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8B8BE]">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-medium tabular-nums text-[#F8F8F8]">
              Registered Channels ({visibleChannels.length})
            </span>
            <span className="rounded-none border border-white/[0.08] bg-[#3D3D41] px-2 py-0.5 text-[11px] text-[#F8F8F8]">
              {scopeLabel}
            </span>
          </div>
          <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">
            Total hits: {visibleChannels.reduce((acc, c) => acc + c.items_found, 0)}
          </span>
        </div>

        {visibleChannels.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/[0.12] bg-[#3D3D41] p-6 text-center text-xs text-[#B8B8BE]">
            {channels.length === 0
              ? "No channels registered yet. Add an Instagram handle, YouTube livestream, TikTok handle, #hashtag, or location above."
              : `No channels registered for ${scopeLabel} yet. Add one above or switch platform tabs.`}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {visibleChannels.map((ch) => {
              const meta = PLATFORMS.find((p) => p.value === ch.platform);
              const isScanning = scanningId === ch.id;
              const supportsDates = isDateRangePlatform(ch.platform);
              const isEditingDates = editingDatesId === ch.id;
              return (
                <div
                  key={ch.id}
                  className="flex flex-col gap-4 rounded-lg border border-white/[0.08] bg-[#3D3D41] p-3"
                >
                  <div className="flex items-center justify-between gap-4">
                    <div className="min-w-0 space-y-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-2 rounded border px-2 py-1 font-mono text-[11px] font-medium ${
                            meta?.badgeClass ?? "border-white/[0.08] bg-[#303033] text-[#B8B8BE]"
                          }`}
                        >
                          <PlatformIcon platform={ch.platform} className="h-3 w-3" />
                          {ch.platform}
                        </span>
                        <span className="truncate text-xs font-semibold text-[#F8F8F8]">
                          {ch.display_name}
                        </span>
                        {supportsDates && (
                          <span className="inline-flex items-center gap-2 rounded border border-white/[0.08] bg-[#303033] px-2 py-0.5 font-mono text-[11px] text-[#F8F8F8] tabular-nums">
                            <Calendar className="h-3 w-3 text-[#B8B8BE]" strokeWidth={1.5} />
                            {formatDateWindow(ch.date_from, ch.date_to)}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-[#B8B8BE]">{ch.identifier}</p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#B8B8BE]">
                        <span className="font-mono text-[#F8F8F8] tabular-nums">{ch.items_found} hits</span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">{formatTime(ch.last_scanned_at)}</span>
                        {ch.content_types.map((ct) => (
                          <span key={ct} className="rounded border border-white/[0.08] bg-[#303033] px-2 py-1 font-mono text-[11px] text-[#B8B8BE]">
                            {ct}
                          </span>
                        ))}
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-2">
                      {supportsDates && (
                        <button
                          type="button"
                          onClick={() => handleOpenEditDates(ch)}
                          className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-2.5 py-1 text-[11px] font-medium text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
                        >
                          <Calendar className="h-3 w-3" strokeWidth={1.5} />
                          Edit dates
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenInspect(ch)}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-2.5 py-1 text-[11px] font-medium text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
                      >
                        <FileSearch className="h-3 w-3" strokeWidth={1.5} />
                        Inspect post
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleScanOne(ch)}
                        disabled={isScanning || scanningAll}
                        className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-1 font-mono text-[11px] font-medium text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${isScanning ? "animate-spin" : ""}`} strokeWidth={1.5} />
                        Scan
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(ch.id)}
                        aria-label={`Delete ${ch.display_name}`}
                        className="cursor-pointer rounded-none border border-white/[0.08] bg-[#303033] p-2 text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#FF5757]"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>

                  {inspectingId === ch.id && (
                    <div className="space-y-4 rounded-md border border-white/[0.08] bg-[#303033] p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-[#F8F8F8]">
                          Inspect Post / Story ({ch.identifier})
                        </span>
                        <button
                          type="button"
                          onClick={() => setInspectingId(null)}
                          className="cursor-pointer text-[#B8B8BE] transition-colors duration-150 hover:text-[#F8F8F8]"
                          aria-label="Close inspect drawer"
                        >
                          <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <input
                          type="url"
                          value={inspectPostUrl}
                          onChange={(e) => setInspectPostUrl(e.target.value)}
                          placeholder="Post or Story URL (optional)"
                          className="rounded-md border border-white/[0.08] bg-[#3D3D41] px-2.5 py-1.5 text-xs text-[#F8F8F8] placeholder:text-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none sm:col-span-2"
                        />
                        <input
                          type="date"
                          value={inspectPostDate}
                          onChange={(e) => setInspectPostDate(e.target.value)}
                          aria-label="Post date"
                          className="rounded-md border border-white/[0.08] bg-[#3D3D41] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[#F8F8F8] [color-scheme:dark] focus:border-[#F5A000] focus:outline-none"
                        />
                      </div>
                      <textarea
                        rows={2}
                        value={inspectCaption}
                        onChange={(e) => setInspectCaption(e.target.value)}
                        placeholder="Optional caption, transcript, or hashtag text..."
                        className="w-full rounded-md border border-white/[0.08] bg-[#3D3D41] px-2.5 py-1.5 text-xs text-[#F8F8F8] placeholder:text-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-2.5 py-1.5 text-[11px] font-medium text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]">
                          <Upload className="h-3.5 w-3.5" strokeWidth={1.5} />
                          <span>{inspectFile ? inspectFile.name : "Upload screenshot (JPG/PNG/WEBP)"}</span>
                          <input
                            type="file"
                            accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
                            onChange={(e) => setInspectFile(e.target.files?.[0] ?? null)}
                            className="hidden"
                          />
                        </label>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setInspectingId(null)}
                            disabled={analyzingPost}
                            className="cursor-pointer rounded-none border border-white/[0.08] bg-[#3D3D41] px-3 py-1 text-[11px] font-medium text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#F8F8F8] disabled:opacity-50"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleAnalyzePost(ch)}
                            disabled={
                              analyzingPost ||
                              (!inspectPostUrl.trim() && !inspectCaption.trim() && !inspectFile)
                            }
                            className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1 text-[11px] font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:opacity-50"
                          >
                            {analyzingPost ? "Analyzing..." : "Analyze Post"}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {supportsDates && isEditingDates && (
                    <div className="space-y-4 rounded-md border border-white/[0.08] bg-[#303033] p-3">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="space-y-2">
                          <span className="block text-[11px] font-medium text-[#B8B8BE]">From date</span>
                          <input
                            type="date"
                            value={editDateFrom}
                            onChange={(e) => setEditDateFrom(e.target.value)}
                            className="w-full rounded-md border border-white/[0.08] bg-[#3D3D41] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[#F8F8F8] [color-scheme:dark] focus:border-[#F5A000] focus:outline-none"
                          />
                        </label>
                        <label className="space-y-2">
                          <span className="block text-[11px] font-medium text-[#B8B8BE]">
                            To date <span className="text-[#B8B8BE]/70">(blank = Today)</span>
                          </span>
                          <div className="flex items-center gap-2">
                            <input
                              type="date"
                              value={editDateTo}
                              onChange={(e) => setEditDateTo(e.target.value)}
                              className="w-full rounded-md border border-white/[0.08] bg-[#3D3D41] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[#F8F8F8] [color-scheme:dark] focus:border-[#F5A000] focus:outline-none"
                            />
                            {editDateTo && (
                              <button
                                type="button"
                                onClick={() => setEditDateTo("")}
                                className="shrink-0 cursor-pointer rounded-none border border-white/[0.08] bg-[#3D3D41] px-2 py-1.5 text-[11px] font-medium text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
                              >
                                Today
                              </button>
                            )}
                          </div>
                        </label>
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingDatesId(null)}
                          disabled={savingDates}
                          className="cursor-pointer rounded-none border border-white/[0.08] bg-[#3D3D41] px-3 py-1 text-[11px] font-medium text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#F8F8F8] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveDates(ch)}
                          disabled={savingDates}
                          className="cursor-pointer rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1 text-[11px] font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:opacity-50"
                        >
                          {savingDates ? "Saving..." : "Save"}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Captured Evidence: Scoped to Selected Platform */}
      <div className="pt-2">
        {platform === "youtube" ? (
          <div className="space-y-4">
            {visibleChannels
              .filter((ch) => ch.identifier.toLowerCase().endsWith(".mp4"))
              .map((ch) => (
                <LiveYoutubeStreamMonitor
                  key={`yt-player-${ch.id}`}
                  channel={ch}
                  scanning={scanningId === ch.id || scanningAll}
                  onScanStream={() => void handleScanOne(ch)}
                  onTimestampSaved={() => void loadAll()}
                />
              ))}

            {/* Livestream Timestamps (Full-Width) */}
            <div className="space-y-4 rounded-lg border border-white/[0.08] bg-[#3D3D41] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="inline-flex items-center gap-2 font-mono text-xs font-medium text-[#F8F8F8] tabular-nums">
                  <Play className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
                  Saved Livestream Timestamps ({filteredTimestamps.length})
                </h3>
                <span className="rounded-none border border-white/[0.08] bg-[#303033] px-2 py-0.5 text-[11px] text-[#F8F8F8]">
                  {scopeLabel}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {timestampBrands.length > 0 && (
                  <select
                    value={timestampBrandFilter}
                    onChange={(e) => setTimestampBrandFilter(e.target.value)}
                    aria-label="Filter livestream timestamps by brand"
                    className="rounded-md border border-white/[0.08] bg-[#303033] px-2 py-1 text-[11px] text-[#F8F8F8] focus:border-[#F5A000] focus:outline-none"
                  >
                    <option value="all">All brands</option>
                    {timestampBrands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                )}
                {filteredTimestamps.length > 8 && (
                  <button
                    type="button"
                    onClick={() => setShowAllTimestamps((prev) => !prev)}
                    className="cursor-pointer rounded-none border border-white/[0.08] bg-[#303033] px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
                  >
                    {showAllTimestamps ? "Show less" : `Show all (${filteredTimestamps.length})`}
                  </button>
                )}
              </div>
            </div>

            {filteredTimestamps.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#B8B8BE]">
                No livestream timestamps logged yet.
              </p>
            ) : (
              <div className="space-y-2">
                {visibleTimestamps.map((ts) => {
                  const methodBadge = getMethodBadge(ts.method);
                  return (
                    <div
                      key={ts.id}
                      className="flex items-center justify-between gap-4 rounded-lg border border-white/[0.08] bg-[#303033] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="rounded border border-white/[0.08] bg-[#3D3D41] px-2 py-1 text-[11px] font-medium text-[#F8F8F8]">
                            {ts.brand_name ?? ts.brand_id}
                          </span>
                          <span
                            className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${methodBadge.className}`}
                            title={ts.method}
                          >
                            {methodBadge.label}
                          </span>
                          <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">
                            {Math.round(ts.confidence * 100)}%
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs text-[#F8F8F8]">{ts.livestream_title}</p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <a
                          href={ts.deep_link_url || ts.livestream_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1 font-mono text-xs font-bold text-[#222222] tabular-nums transition-colors duration-150 hover:bg-[#FFC247]"
                        >
                          {ts.timestamp_label}
                          <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTimestamp(ts.id)}
                          aria-label={`Delete timestamp ${ts.id}`}
                          className="cursor-pointer rounded-none border border-white/[0.08] bg-[#3D3D41] p-1.5 text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#FF5757]"
                        >
                          <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
          </div>
        ) : (
          /* Social Captures (Full-Width) */
          <div className="space-y-4 rounded-lg border border-white/[0.08] bg-[#3D3D41] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="inline-flex items-center gap-2 font-mono text-xs font-medium text-[#F8F8F8] tabular-nums">
                  <Camera className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
                  Recent Social Captures ({filteredCaptures.length})
                </h3>
                <span className="rounded-none border border-white/[0.08] bg-[#303033] px-2 py-0.5 text-[11px] text-[#F8F8F8]">
                  {scopeLabel}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {captureBrands.length > 0 && (
                  <select
                    value={captureBrandFilter}
                    onChange={(e) => setCaptureBrandFilter(e.target.value)}
                    aria-label="Filter social captures by brand"
                    className="rounded-md border border-white/[0.08] bg-[#303033] px-2 py-1 text-[11px] text-[#F8F8F8] focus:border-[#F5A000] focus:outline-none"
                  >
                    <option value="all">All brands</option>
                    {captureBrands.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                )}
                {filteredCaptures.length > 6 && (
                  <button
                    type="button"
                    onClick={() => setShowAllCaptures((prev) => !prev)}
                    className="cursor-pointer rounded-none border border-white/[0.08] bg-[#303033] px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
                  >
                    {showAllCaptures ? "Show less" : `Show all (${filteredCaptures.length})`}
                  </button>
                )}
              </div>
            </div>

            {filteredCaptures.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#B8B8BE]">
                No social capture screenshots saved for {scopeLabel} yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                {visibleCaptures.map((sc) => (
                  <div
                    key={sc.id}
                    className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#303033]"
                  >
                    {sc.screenshot_url ? (
                      failedImages.has(sc.screenshot_url) ? (
                        <div className="flex h-28 flex-col items-center justify-center gap-2 border-b border-white/[0.08] bg-[#3D3D41] px-3 text-center">
                          <Camera className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
                          <span className="text-[11px] text-[#B8B8BE]">
                            Screenshot unavailable · Click Scan to refresh
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setLightboxCapture(sc)}
                          className="group relative block w-full cursor-pointer overflow-hidden bg-[#3D3D41] text-left"
                          aria-label={`Zoom screenshot for ${sc.brand_name ?? sc.brand_id}`}
                        >
                          <img
                            src={sc.screenshot_url}
                            alt={sc.caption || sc.author_handle}
                            onError={() => {
                              if (sc.screenshot_url) markImageFailed(sc.screenshot_url);
                            }}
                            className="h-28 w-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                          />
                          <span className="absolute right-2 top-2 inline-flex items-center gap-2 border border-white/[0.08] bg-[#303033]/90 px-1.5 py-0.5 text-[10px] text-[#F8F8F8] opacity-0 transition-opacity group-hover:opacity-100">
                            <ZoomIn className="h-3 w-3" strokeWidth={1.5} />
                            Zoom
                          </span>
                        </button>
                      )
                    ) : (
                      <div className="flex h-20 items-center justify-center bg-[#3D3D41] text-[#B8B8BE]">
                        <PlatformIcon platform={sc.platform} className="h-5 w-5" />
                      </div>
                    )}
                    <div className="space-y-2 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate rounded border border-white/[0.08] bg-[#3D3D41] px-2 py-1 text-[11px] font-medium text-[#F8F8F8]">
                          {sc.brand_name ?? sc.brand_id}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">
                            {Math.round(sc.confidence * 100)}%
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleDeleteCapture(sc.id)}
                            aria-label={`Delete capture ${sc.id}`}
                            className="cursor-pointer rounded-none border border-white/[0.08] bg-[#3D3D41] p-1 text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#FF5757]"
                          >
                            <Trash2 className="h-3 w-3" strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>
                      <p className="truncate text-[11px] font-medium text-[#F8F8F8]">
                        {sc.author_handle}{" "}
                        <span className="text-[#B8B8BE]">· {sc.content_type}</span>
                      </p>
                      {sc.caption && (
                        <p className="line-clamp-2 text-[11px] text-[#B8B8BE]">{sc.caption}</p>
                      )}
                      {sc.post_url && (
                        <a
                          href={sc.post_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-2 text-[11px] text-[#B8B8BE] transition-colors hover:text-[#F8F8F8] hover:underline"
                        >
                          View post <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Proof Screenshot Lightbox Modal */}
      {lightboxCapture && lightboxCapture.screenshot_url && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setLightboxCapture(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Proof screenshot preview"
        >
          <div
            className="w-full max-w-3xl overflow-hidden rounded-lg border border-white/[0.08] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#3D3D41] px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="rounded border border-white/[0.08] bg-[#303033] px-2 py-0.5 text-[11px] font-medium text-[#F8F8F8]">
                  {lightboxCapture.brand_name ?? lightboxCapture.brand_id}
                </span>
                <span className="text-xs font-medium text-[#F8F8F8]">
                  {lightboxCapture.author_handle}
                </span>
                <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">
                  {Math.round(lightboxCapture.confidence * 100)}%
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLightboxCapture(null)}
                aria-label="Close proof screenshot"
                className="cursor-pointer rounded-none border border-white/[0.08] bg-[#303033] p-1.5 text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="flex max-h-[70vh] items-center justify-center bg-[#3D3D41] p-3">
              <img
                src={lightboxCapture.screenshot_url}
                alt={lightboxCapture.caption || lightboxCapture.author_handle}
                className="max-h-[65vh] w-auto max-w-full object-contain"
              />
            </div>
            {(lightboxCapture.caption || lightboxCapture.post_url) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#3D3D41] px-4 py-3">
                <p className="text-xs text-[#F8F8F8]">{lightboxCapture.caption}</p>
                {lightboxCapture.post_url && (
                  <a
                    href={lightboxCapture.post_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-2 text-xs text-[#F8F8F8] transition-colors hover:text-[#F5A000] hover:underline"
                  >
                    Open post <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.5} />
                  </a>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}

export default ChannelScraperPanel;
