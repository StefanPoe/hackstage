import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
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
    badgeClass: "border-white/[0.06] bg-[#141311] text-zinc-400",
  },
  {
    value: "youtube",
    label: "YouTube @channel / Live URL",
    placeholder: "https://youtube.com/watch?v=... or @StageLive",
    badgeClass: "border-white/[0.06] bg-[#141311] text-zinc-400",
  },
  {
    value: "tiktok",
    label: "TikTok @username",
    placeholder: "@festival_tiktok",
    badgeClass: "border-white/[0.06] bg-[#141311] text-zinc-400",
  },
  {
    value: "hashtag",
    label: "Festival #hashtag",
    placeholder: "#SummerFest2026",
    badgeClass: "border-white/[0.06] bg-[#141311] text-zinc-400",
  },
  {
    value: "location",
    label: "Festival Location",
    placeholder: "Main Arena, Cluj-Napoca",
    badgeClass: "border-white/[0.06] bg-[#141311] text-zinc-400",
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
        className: "border-[#80D39B]/40 bg-[#80D39B]/15 text-[#80D39B]",
      };
    case "thumbnail_cv":
      return {
        label: "Visual CV",
        className: "border-[#726E97]/50 bg-[#726E97]/15 text-zinc-100",
      };
    case "text_exact":
      return {
        label: "Metadata",
        className: "border-white/[0.06] bg-[#141311] text-zinc-300",
      };
    case "demo_audit":
      return {
        label: "Preview",
        className: "border-[#7F557D]/45 bg-[#7F557D]/15 text-zinc-200",
      };
    default:
      return {
        label: method,
        className: "border-white/[0.06] bg-[#141311] text-zinc-400",
      };
  }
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
    <section className="space-y-6 rounded-lg border border-white/[0.07] bg-[#1D1C1A] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-white/[0.06] bg-[#141311] text-zinc-400">
            <Radar className="h-4 w-4" strokeWidth={1.5} />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-zinc-100">
              Organizer Channels &amp; Social Scrapers
            </h2>
            <p className="text-xs text-zinc-400">
              Monitor Instagram, YouTube livestreams, TikTok handles, festival #hashtags &amp; venue locations.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => void handleScanAll()}
          disabled={scanningAll || channels.length === 0}
          className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.09] bg-[#726E97] px-3 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanningAll ? "animate-spin" : ""}`} strokeWidth={1.5} />
          {scanningAll ? "Scanning All..." : "Scan All Channels"}
        </button>
      </div>

      {/* Scraper Engine Bar */}
      <div className="space-y-3 rounded-lg border border-white/[0.06] bg-[#141311] px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="text-[11px] font-medium uppercase tracking-wider text-zinc-400">
              Scraper Engine
            </span>
            {scraperConfig?.apify_configured ? (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#80D39B]/35 bg-[#80D39B]/10 px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-[#80D39B]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#80D39B]" />
                Apify Live Active ({scraperConfig.apify_source})
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-white/[0.06] bg-[#1D1C1A] px-2.5 py-0.5 font-mono text-[11px] font-medium tabular-nums text-zinc-400">
                <span className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                Zero-Key Mode (Public RSS + Direct URL/CV)
              </span>
            )}
            {scraperConfig?.token_preview && (
              <span className="font-mono text-[11px] tabular-nums text-zinc-500">
                {scraperConfig.token_preview}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={handleToggleConfigDrawer}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-none border border-white/[0.09] bg-[#252320] px-3 py-1.5 text-xs font-medium text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
          >
            <Settings className="h-3.5 w-3.5" strokeWidth={1.5} />
            Configure Apify
          </button>
        </div>

        {configDrawerOpen && (
          <form
            onSubmit={(e) => void handleSaveScraperConfig(e)}
            className="grid grid-cols-1 gap-3 border-t border-white/[0.07] pt-3 md:grid-cols-12"
          >
            <div className="md:col-span-5">
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Apify API Token
              </label>
              <input
                type="password"
                value={apifyTokenInput}
                onChange={(e) => setApifyTokenInput(e.target.value)}
                placeholder="apify_api_..."
                autoComplete="off"
                className="w-full rounded-md border border-white/[0.07] bg-[#171614] px-3 py-1.5 font-mono text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none"
              />
            </div>
            <div className="md:col-span-4">
              <label className="mb-1 block text-[11px] font-medium text-zinc-400">
                Apify Proxy URL <span className="text-zinc-500">(optional)</span>
              </label>
              <input
                type="url"
                value={apifyProxyInput}
                onChange={(e) => setApifyProxyInput(e.target.value)}
                placeholder="https://...workers.dev"
                className="w-full rounded-md border border-white/[0.07] bg-[#171614] px-3 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none"
              />
            </div>
            <div className="flex items-end gap-2 md:col-span-3">
              <button
                type="submit"
                disabled={savingConfig || (!apifyTokenInput.trim() && !apifyProxyInput.trim())}
                className="inline-flex flex-1 cursor-pointer items-center justify-center rounded-none border border-white/[0.09] bg-[#726E97] px-3 py-1.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6] disabled:opacity-50"
              >
                {savingConfig ? "Saving..." : "Save Config"}
              </button>
              <button
                type="button"
                onClick={() => void handleClearScraperConfig()}
                disabled={savingConfig}
                className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] px-3 py-1.5 text-xs font-medium text-zinc-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] hover:text-rose-300 disabled:opacity-50"
              >
                Clear
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Add Channel Form */}
      <form onSubmit={(e) => void handleAddChannel(e)} className="space-y-3 rounded-lg border border-white/[0.06] bg-[#141311] p-4">
        <div className="flex flex-wrap gap-2">
          {PLATFORMS.map((p) => {
            const active = p.value === platform;
            return (
              <button
                key={p.value}
                type="button"
                onClick={() => handleSelectPlatform(p.value)}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.09] px-3 py-2 text-xs font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 ${
                  active
                    ? "bg-[#7F557D] text-white hover:bg-[#8E628C]"
                    : "bg-[#252320] text-zinc-400 hover:bg-[#2F2D29] hover:text-zinc-100"
                }`}
              >
                <PlatformIcon platform={p.value} />
                <span>{p.label}</span>
                <span
                  className={`rounded-none border px-1.5 py-0.5 font-mono text-[10px] tabular-nums ${
                    active
                      ? "border-white/25 bg-black/20 text-white"
                      : "border-white/[0.06] bg-[#141311] text-zinc-400"
                  }`}
                >
                  {platformCounts[p.value]}
                </span>
              </button>
            );
          })}
        </div>

        {(platform === "hashtag" || platform === "location") && (
          <div className="flex items-center gap-2 text-[11px] text-zinc-400">
            <span className="rounded-none border border-white/[0.06] bg-[#1D1C1A] px-2 py-0.5 font-medium text-zinc-300">
              Instagram &amp; TikTok
            </span>
            <span>
              {platform === "hashtag"
                ? "Tracked #hashtags are matched across both Instagram and TikTok feeds."
                : "Tracked venue locations are matched across both Instagram and TikTok feeds."}
            </span>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <input
            type="text"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder={selectedMeta.placeholder}
            required
            className="rounded-md border border-white/[0.07] bg-[#171614] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none md:col-span-5"
          />
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Label (optional, e.g. Main Stage Stream)"
            className="rounded-md border border-white/[0.07] bg-[#171614] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none md:col-span-4"
          />
          <button
            type="submit"
            disabled={submitting || !identifier.trim()}
            className="inline-flex cursor-pointer items-center justify-center gap-2 rounded-none border border-white/[0.09] bg-[#7F557D] px-3 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#8E628C] disabled:opacity-50 md:col-span-3"
          >
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
            {submitting ? "Adding..." : "Add Channel"}
          </button>
        </div>

        {isDateRangePlatform(platform) && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-zinc-400">From date</span>
              <input
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
                className="w-full rounded-md border border-white/[0.07] bg-[#171614] px-3 py-2 font-mono text-xs tabular-nums text-zinc-100 [color-scheme:dark] focus:border-[#726E97] focus:outline-none"
              />
            </label>
            <label className="space-y-1">
              <span className="block text-[11px] font-medium text-zinc-400">
                To date <span className="text-zinc-500">(optional, blank = Today)</span>
              </span>
              <div className="flex items-center gap-2">
                <input
                  type="date"
                  value={dateTo}
                  onChange={(e) => setDateTo(e.target.value)}
                  className="w-full rounded-md border border-white/[0.07] bg-[#171614] px-3 py-2 font-mono text-xs tabular-nums text-zinc-100 [color-scheme:dark] focus:border-[#726E97] focus:outline-none"
                />
                {dateTo && (
                  <button
                    type="button"
                    onClick={() => setDateTo("")}
                    className="shrink-0 cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] px-2.5 py-2 text-[11px] font-medium text-zinc-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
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
          className="w-full rounded-md border border-white/[0.07] bg-[#171614] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none"
        />
      </form>

      {statusBanner && (
        <div className="rounded-md border border-white/[0.06] bg-[#141311] px-3 py-2 font-mono text-xs tabular-nums text-zinc-100">
          {statusBanner}
        </div>
      )}
      {errorBanner && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {errorBanner}
        </div>
      )}

      {/* Registered Channels List */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-medium tabular-nums text-zinc-100">
              Registered Channels ({visibleChannels.length})
            </span>
            <span className="rounded-none border border-white/[0.06] bg-[#141311] px-2 py-0.5 text-[11px] text-zinc-300">
              {scopeLabel}
            </span>
          </div>
          <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
            Total hits: {visibleChannels.reduce((acc, c) => acc + c.items_found, 0)}
          </span>
        </div>

        {visibleChannels.length === 0 ? (
          <div className="rounded-lg border border-dashed border-white/[0.07] bg-[#141311] p-6 text-center text-xs text-zinc-500">
            {channels.length === 0
              ? "No channels registered yet. Add an Instagram handle, YouTube livestream, TikTok handle, #hashtag, or location above."
              : `No channels registered for ${scopeLabel} yet. Add one above or switch platform tabs.`}
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {visibleChannels.map((ch) => {
              const meta = PLATFORMS.find((p) => p.value === ch.platform);
              const isScanning = scanningId === ch.id;
              const supportsDates = isDateRangePlatform(ch.platform);
              const isEditingDates = editingDatesId === ch.id;
              return (
                <div
                  key={ch.id}
                  className="flex flex-col gap-3 rounded-lg border border-white/[0.07] bg-[#1D1C1A] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[11px] font-medium ${
                            meta?.badgeClass ?? "border-white/[0.06] bg-[#141311] text-zinc-400"
                          }`}
                        >
                          <PlatformIcon platform={ch.platform} className="h-3 w-3" />
                          {ch.platform}
                        </span>
                        <span className="truncate text-xs font-semibold text-zinc-100">
                          {ch.display_name}
                        </span>
                        {supportsDates && (
                          <span className="inline-flex items-center gap-1 rounded border border-white/[0.06] bg-[#141311] px-2 py-0.5 font-mono text-[11px] text-zinc-300 tabular-nums">
                            <Calendar className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
                            {formatDateWindow(ch.date_from, ch.date_to)}
                          </span>
                        )}
                      </div>
                      <p className="truncate text-[11px] text-zinc-400">{ch.identifier}</p>
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-500">
                        <span className="font-mono text-zinc-400 tabular-nums">{ch.items_found} hits</span>
                        <span>·</span>
                        <span className="font-mono tabular-nums">{formatTime(ch.last_scanned_at)}</span>
                        {ch.content_types.map((ct) => (
                          <span key={ct} className="rounded border border-white/[0.06] bg-[#141311] px-2 py-1 font-mono text-[11px] text-zinc-400">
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
                          className="inline-flex cursor-pointer items-center gap-1 rounded-none border border-white/[0.09] bg-[#252320] px-2.5 py-1 text-[11px] font-medium text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
                        >
                          <Calendar className="h-3 w-3" strokeWidth={1.5} />
                          Edit dates
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleOpenInspect(ch)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-none border border-white/[0.09] bg-[#252320] px-2.5 py-1 text-[11px] font-medium text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
                      >
                        <FileSearch className="h-3 w-3" strokeWidth={1.5} />
                        Inspect post
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleScanOne(ch)}
                        disabled={isScanning || scanningAll}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-none border border-white/[0.09] bg-[#252320] px-3 py-1 font-mono text-[11px] font-medium text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${isScanning ? "animate-spin" : ""}`} strokeWidth={1.5} />
                        Scan
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(ch.id)}
                        aria-label={`Delete ${ch.display_name}`}
                        className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] p-2 text-zinc-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>

                  {inspectingId === ch.id && (
                    <div className="space-y-3 rounded-md border border-white/[0.06] bg-[#141311] p-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-medium text-zinc-200">
                          Inspect Post / Story ({ch.identifier})
                        </span>
                        <button
                          type="button"
                          onClick={() => setInspectingId(null)}
                          className="cursor-pointer text-zinc-400 transition-colors duration-150 hover:text-zinc-100"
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
                          className="rounded-md border border-white/[0.07] bg-[#171614] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none sm:col-span-2"
                        />
                        <input
                          type="date"
                          value={inspectPostDate}
                          onChange={(e) => setInspectPostDate(e.target.value)}
                          aria-label="Post date"
                          className="rounded-md border border-white/[0.07] bg-[#171614] px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-100 [color-scheme:dark] focus:border-[#726E97] focus:outline-none"
                        />
                      </div>
                      <textarea
                        rows={2}
                        value={inspectCaption}
                        onChange={(e) => setInspectCaption(e.target.value)}
                        placeholder="Optional caption, transcript, or hashtag text..."
                        className="w-full rounded-md border border-white/[0.07] bg-[#171614] px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.09] bg-[#252320] px-2.5 py-1.5 text-[11px] font-medium text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]">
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
                            className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] px-3 py-1 text-[11px] font-medium text-zinc-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] disabled:opacity-50"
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
                            className="inline-flex cursor-pointer items-center gap-1 rounded-none border border-white/[0.09] bg-[#7F557D] px-3 py-1 text-[11px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#8E628C] disabled:opacity-50"
                          >
                            {analyzingPost ? "Analyzing..." : "Analyze Post"}
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {supportsDates && isEditingDates && (
                    <div className="space-y-3 rounded-md border border-white/[0.06] bg-[#141311] p-3">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="space-y-1">
                          <span className="block text-[11px] font-medium text-zinc-400">From date</span>
                          <input
                            type="date"
                            value={editDateFrom}
                            onChange={(e) => setEditDateFrom(e.target.value)}
                            className="w-full rounded-md border border-white/[0.07] bg-[#171614] px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-100 [color-scheme:dark] focus:border-[#726E97] focus:outline-none"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="block text-[11px] font-medium text-zinc-400">
                            To date <span className="text-zinc-500">(blank = Today)</span>
                          </span>
                          <div className="flex items-center gap-2">
                            <input
                              type="date"
                              value={editDateTo}
                              onChange={(e) => setEditDateTo(e.target.value)}
                              className="w-full rounded-md border border-white/[0.07] bg-[#171614] px-2.5 py-1.5 font-mono text-xs tabular-nums text-zinc-100 [color-scheme:dark] focus:border-[#726E97] focus:outline-none"
                            />
                            {editDateTo && (
                              <button
                                type="button"
                                onClick={() => setEditDateTo("")}
                                className="shrink-0 cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] px-2 py-1.5 text-[11px] font-medium text-zinc-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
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
                          className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] px-3 py-1 text-[11px] font-medium text-zinc-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveDates(ch)}
                          disabled={savingDates}
                          className="cursor-pointer rounded-none border border-white/[0.09] bg-[#726E97] px-3 py-1 text-[11px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6] disabled:opacity-50"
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
          /* Livestream Timestamps (Full-Width) */
          <div className="space-y-3 rounded-lg border border-white/[0.06] bg-[#141311] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="inline-flex items-center gap-2 font-mono text-xs font-medium text-zinc-100 tabular-nums">
                  <Play className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                  Saved Livestream Timestamps ({filteredTimestamps.length})
                </h3>
                <span className="rounded-none border border-white/[0.06] bg-[#1D1C1A] px-2 py-0.5 text-[11px] text-zinc-300">
                  {scopeLabel}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {timestampBrands.length > 0 && (
                  <select
                    value={timestampBrandFilter}
                    onChange={(e) => setTimestampBrandFilter(e.target.value)}
                    aria-label="Filter livestream timestamps by brand"
                    className="rounded-md border border-white/[0.07] bg-[#1D1C1A] px-2 py-1 text-[11px] text-zinc-200 focus:border-[#726E97] focus:outline-none"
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
                    className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
                  >
                    {showAllTimestamps ? "Show less" : `Show all (${filteredTimestamps.length})`}
                  </button>
                )}
              </div>
            </div>

            {filteredTimestamps.length === 0 ? (
              <p className="py-4 text-center text-xs text-zinc-500">
                No livestream timestamps logged yet.
              </p>
            ) : (
              <div className="space-y-2">
                {visibleTimestamps.map((ts) => {
                  const methodBadge = getMethodBadge(ts.method);
                  return (
                    <div
                      key={ts.id}
                      className="flex items-center justify-between gap-3 rounded-lg border border-white/[0.07] bg-[#1D1C1A] px-3 py-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="rounded border border-white/[0.06] bg-[#141311] px-2 py-1 text-[11px] font-medium text-zinc-100">
                            {ts.brand_name ?? ts.brand_id}
                          </span>
                          <span
                            className={`rounded border px-2 py-0.5 font-mono text-[11px] font-medium ${methodBadge.className}`}
                            title={ts.method}
                          >
                            {methodBadge.label}
                          </span>
                          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                            {Math.round(ts.confidence * 100)}%
                          </span>
                        </div>
                        <p className="mt-1 truncate text-xs text-zinc-100">{ts.livestream_title}</p>
                      </div>

                      <div className="flex shrink-0 items-center gap-2">
                        <a
                          href={ts.deep_link_url || ts.livestream_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex cursor-pointer items-center gap-1 rounded-none border border-white/[0.09] bg-[#726E97] px-3 py-1 font-mono text-xs text-white tabular-nums shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6]"
                        >
                          {ts.timestamp_label}
                          <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                        </a>
                        <button
                          type="button"
                          onClick={() => void handleDeleteTimestamp(ts.id)}
                          aria-label={`Delete timestamp ${ts.id}`}
                          className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] p-1.5 text-zinc-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] hover:text-rose-300"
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
        ) : (
          /* Social Captures (Full-Width) */
          <div className="space-y-3 rounded-lg border border-white/[0.06] bg-[#141311] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="inline-flex items-center gap-2 font-mono text-xs font-medium text-zinc-100 tabular-nums">
                  <Camera className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                  Recent Social Captures ({filteredCaptures.length})
                </h3>
                <span className="rounded-none border border-white/[0.06] bg-[#1D1C1A] px-2 py-0.5 text-[11px] text-zinc-300">
                  {scopeLabel}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {captureBrands.length > 0 && (
                  <select
                    value={captureBrandFilter}
                    onChange={(e) => setCaptureBrandFilter(e.target.value)}
                    aria-label="Filter social captures by brand"
                    className="rounded-md border border-white/[0.07] bg-[#1D1C1A] px-2 py-1 text-[11px] text-zinc-200 focus:border-[#726E97] focus:outline-none"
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
                    className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] px-2.5 py-1 font-mono text-[11px] font-medium tabular-nums text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
                  >
                    {showAllCaptures ? "Show less" : `Show all (${filteredCaptures.length})`}
                  </button>
                )}
              </div>
            </div>

            {filteredCaptures.length === 0 ? (
              <p className="py-4 text-center text-xs text-zinc-500">
                No social capture screenshots saved for {scopeLabel} yet.
              </p>
            ) : (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {visibleCaptures.map((sc) => (
                  <div
                    key={sc.id}
                    className="overflow-hidden rounded-lg border border-white/[0.07] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
                  >
                    {sc.screenshot_url ? (
                      failedImages.has(sc.screenshot_url) ? (
                        <div className="flex h-28 flex-col items-center justify-center gap-1.5 border-b border-white/[0.06] bg-[#141311] px-3 text-center">
                          <Camera className="h-4 w-4 text-zinc-500" strokeWidth={1.5} />
                          <span className="text-[11px] text-zinc-400">
                            Screenshot unavailable · Click Scan to refresh
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setLightboxCapture(sc)}
                          className="group relative block w-full cursor-pointer overflow-hidden bg-[#171614] text-left"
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
                          <span className="absolute right-2 top-2 inline-flex items-center gap-1 border border-white/[0.07] bg-[#141311]/85 px-1.5 py-0.5 text-[10px] text-zinc-200 opacity-0 transition-opacity group-hover:opacity-100">
                            <ZoomIn className="h-3 w-3" strokeWidth={1.5} />
                            Zoom
                          </span>
                        </button>
                      )
                    ) : (
                      <div className="flex h-20 items-center justify-center bg-[#141311] text-zinc-500">
                        <PlatformIcon platform={sc.platform} className="h-5 w-5" />
                      </div>
                    )}
                    <div className="space-y-1 p-3">
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate rounded border border-white/[0.06] bg-[#141311] px-2 py-1 text-[11px] font-medium text-zinc-100">
                          {sc.brand_name ?? sc.brand_id}
                        </span>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                            {Math.round(sc.confidence * 100)}%
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleDeleteCapture(sc.id)}
                            aria-label={`Delete capture ${sc.id}`}
                            className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] p-1 text-zinc-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] hover:text-rose-300"
                          >
                            <Trash2 className="h-3 w-3" strokeWidth={1.5} />
                          </button>
                        </div>
                      </div>
                      <p className="truncate text-[11px] font-medium text-zinc-100">
                        {sc.author_handle}{" "}
                        <span className="text-zinc-500">· {sc.content_type}</span>
                      </p>
                      {sc.caption && (
                        <p className="line-clamp-2 text-[11px] text-zinc-400">{sc.caption}</p>
                      )}
                      {sc.post_url && (
                        <a
                          href={sc.post_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[11px] text-zinc-400 transition-colors hover:text-zinc-100 hover:underline"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
          onClick={() => setLightboxCapture(null)}
          role="dialog"
          aria-modal="true"
          aria-label="Proof screenshot preview"
        >
          <div
            className="w-full max-w-3xl overflow-hidden rounded-lg border border-white/[0.07] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#141311] px-4 py-3">
              <div className="flex items-center gap-2">
                <span className="rounded border border-white/[0.06] bg-[#1D1C1A] px-2 py-0.5 text-[11px] font-medium text-zinc-100">
                  {lightboxCapture.brand_name ?? lightboxCapture.brand_id}
                </span>
                <span className="text-xs font-medium text-zinc-200">
                  {lightboxCapture.author_handle}
                </span>
                <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                  {Math.round(lightboxCapture.confidence * 100)}%
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLightboxCapture(null)}
                aria-label="Close proof screenshot"
                className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] p-1.5 text-zinc-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] hover:text-white"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>
            <div className="flex max-h-[70vh] items-center justify-center bg-[#171614] p-3">
              <img
                src={lightboxCapture.screenshot_url}
                alt={lightboxCapture.caption || lightboxCapture.author_handle}
                className="max-h-[65vh] w-auto max-w-full object-contain"
              />
            </div>
            {(lightboxCapture.caption || lightboxCapture.post_url) && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.07] bg-[#141311] px-4 py-3">
                <p className="text-xs text-zinc-300">{lightboxCapture.caption}</p>
                {lightboxCapture.post_url && (
                  <a
                    href={lightboxCapture.post_url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex shrink-0 items-center gap-1 text-xs text-zinc-300 transition-colors hover:text-white hover:underline"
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
