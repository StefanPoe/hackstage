import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  Calendar,
  Camera,
  ExternalLink,
  Hash,
  Instagram,
  MapPin,
  Music2,
  Play,
  Plus,
  Radar,
  RefreshCw,
  Trash2,
  Youtube,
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
    badgeClass: "border-[#2F2D2A] bg-[#151412] text-zinc-400",
  },
  {
    value: "youtube",
    label: "YouTube @channel / Live URL",
    placeholder: "https://youtube.com/watch?v=... or @StageLive",
    badgeClass: "border-[#2F2D2A] bg-[#151412] text-zinc-400",
  },
  {
    value: "tiktok",
    label: "TikTok @username",
    placeholder: "@festival_tiktok",
    badgeClass: "border-[#2F2D2A] bg-[#151412] text-zinc-400",
  },
  {
    value: "hashtag",
    label: "Festival #hashtag",
    placeholder: "#SummerFest2026",
    badgeClass: "border-[#2F2D2A] bg-[#151412] text-zinc-400",
  },
  {
    value: "location",
    label: "Festival Location",
    placeholder: "Main Arena, Cluj-Napoca",
    badgeClass: "border-[#2F2D2A] bg-[#151412] text-zinc-400",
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
  return platform === "instagram" || platform === "tiktok";
}

function getMethodBadge(method: string): { label: string; className: string } {
  switch (method) {
    case "youtube_captions":
      return {
        label: "Captions",
        className: "border-emerald-500/35 bg-emerald-500/10 text-emerald-300",
      };
    case "thumbnail_cv":
      return {
        label: "Visual CV",
        className: "border-[#726E97]/50 bg-[#726E97]/15 text-zinc-100",
      };
    case "text_exact":
      return {
        label: "Metadata",
        className: "border-[#2F2D2A] bg-[#151412] text-zinc-300",
      };
    case "demo_audit":
      return {
        label: "Preview",
        className: "border-amber-500/35 bg-amber-500/10 text-amber-300",
      };
    default:
      return {
        label: method,
        className: "border-[#2F2D2A] bg-[#151412] text-zinc-400",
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

  const [submitting, setSubmitting] = useState(false);
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [scanningAll, setScanningAll] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());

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
      const [chRes, scRes, tsRes] = await Promise.all([
        fetch("/api/channels"),
        fetch("/api/channels/social-captures?limit=24"),
        fetch("/api/channels/livestream-timestamps?limit=24"),
      ]);
      if (chRes.ok) setChannels((await chRes.json()) as EventChannel[]);
      if (scRes.ok) setCaptures((await scRes.json()) as SocialCapture[]);
      if (tsRes.ok) setTimestamps((await tsRes.json()) as LivestreamTimestamp[]);
      setFailedImages(new Set());
    } catch {
      setErrorBanner("Could not reach channel scraper API.");
    }
  }, []);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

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
      const data = (await res.json()) as { message?: string };
      setStatusBanner(data.message ?? `Scanned ${channel.identifier}`);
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
      };
      setStatusBanner(
        `Scanned ${data.channels_scanned} channel(s) — ${data.total_items_added} new hit(s) captured.`
      );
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

  return (
    <section className="space-y-6 rounded-lg border border-[#2F2D2A] bg-[#1E1D1B] p-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2F2D2A] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-md border border-[#2F2D2A] bg-[#151412] text-zinc-400">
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
          className="inline-flex items-center gap-2 rounded-none bg-[#726E97] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#807CA6] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanningAll ? "animate-spin" : ""}`} strokeWidth={1.5} />
          {scanningAll ? "Scanning All..." : "Scan All Channels"}
        </button>
      </div>

      {/* Add Channel Form */}
      <form onSubmit={(e) => void handleAddChannel(e)} className="space-y-3 rounded-lg border border-[#2F2D2A] bg-[#151412] p-4">
        <div className="flex flex-wrap gap-2">
          {PLATFORMS.map((p) => {
            const active = p.value === platform;
            return (
              <button
                key={p.value}
                type="button"
                onClick={() => setPlatform(p.value)}
                className={`inline-flex items-center gap-2 rounded-none px-3 py-2 text-xs font-medium transition-colors ${
                  active
                    ? "bg-[#7F557D] text-white hover:bg-[#8E628C]"
                    : "border border-[#2F2D2A] bg-[#242320] text-zinc-400 hover:text-zinc-100"
                }`}
              >
                <PlatformIcon platform={p.value} />
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-12">
          <input
            type="text"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder={selectedMeta.placeholder}
            required
            className="rounded-md border border-[#2F2D2A] bg-[#242320] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none md:col-span-5"
          />
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Label (optional, e.g. Main Stage Stream)"
            className="rounded-md border border-[#2F2D2A] bg-[#242320] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none md:col-span-4"
          />
          <button
            type="submit"
            disabled={submitting || !identifier.trim()}
            className="inline-flex items-center justify-center gap-2 rounded-none bg-[#7F557D] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#8E628C] disabled:opacity-50 md:col-span-3"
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
                className="w-full rounded-md border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 [color-scheme:dark] focus:border-[#726E97] focus:outline-none"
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
                  className="w-full rounded-md border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 [color-scheme:dark] focus:border-[#726E97] focus:outline-none"
                />
                {dateTo && (
                  <button
                    type="button"
                    onClick={() => setDateTo("")}
                    className="shrink-0 rounded-none border border-[#3F3D38] bg-[#2A2926] px-2.5 py-2 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-[#363430]"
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
          className="w-full rounded-md border border-[#2F2D2A] bg-[#242320] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none"
        />
      </form>

      {statusBanner && (
        <div className="rounded-md border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100">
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
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span className="font-medium text-zinc-100 tabular-nums">
            Registered Channels ({channels.length})
          </span>
          <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
            Total hits: {channels.reduce((acc, c) => acc + c.items_found, 0)}
          </span>
        </div>

        {channels.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#2F2D2A] bg-[#151412] p-6 text-center text-xs text-zinc-500">
            No channels registered yet. Add an Instagram handle, YouTube livestream, TikTok handle, #hashtag, or location above.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {channels.map((ch) => {
              const meta = PLATFORMS.find((p) => p.value === ch.platform);
              const isScanning = scanningId === ch.id;
              const supportsDates = isDateRangePlatform(ch.platform);
              const isEditingDates = editingDatesId === ch.id;
              return (
                <div
                  key={ch.id}
                  className="flex flex-col gap-3 rounded-lg border border-[#2F2D2A] bg-[#242320] p-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                            meta?.badgeClass ?? "border-[#2F2D2A] bg-[#151412] text-zinc-400"
                          }`}
                        >
                          <PlatformIcon platform={ch.platform} className="h-3 w-3" />
                          {ch.platform}
                        </span>
                        <span className="truncate text-xs font-semibold text-zinc-100">
                          {ch.display_name}
                        </span>
                        {supportsDates && (
                          <span className="inline-flex items-center gap-1 rounded border border-[#2F2D2A] bg-[#151412] px-2 py-0.5 font-mono text-[11px] text-zinc-300 tabular-nums">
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
                          <span key={ct} className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 text-[11px] text-zinc-400">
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
                          className="inline-flex items-center gap-1 rounded-none border border-[#3F3D38] bg-[#2A2926] px-2.5 py-1 text-[11px] font-medium text-zinc-200 transition-colors hover:bg-[#363430]"
                        >
                          <Calendar className="h-3 w-3" strokeWidth={1.5} />
                          Edit dates
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleScanOne(ch)}
                        disabled={isScanning || scanningAll}
                        className="inline-flex items-center gap-1 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-1 font-mono text-[11px] font-medium text-zinc-100 transition-colors hover:bg-[#363430] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${isScanning ? "animate-spin" : ""}`} strokeWidth={1.5} />
                        Scan
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(ch.id)}
                        aria-label={`Delete ${ch.display_name}`}
                        className="rounded-none border border-[#3F3D38] bg-[#2A2926] p-2 text-zinc-400 transition-colors hover:bg-[#363430] hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>

                  {supportsDates && isEditingDates && (
                    <div className="space-y-3 rounded-md border border-[#2F2D2A] bg-[#151412] p-3">
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                        <label className="space-y-1">
                          <span className="block text-[11px] font-medium text-zinc-400">From date</span>
                          <input
                            type="date"
                            value={editDateFrom}
                            onChange={(e) => setEditDateFrom(e.target.value)}
                            className="w-full rounded-md border border-[#2F2D2A] bg-[#151412] px-2.5 py-1.5 text-xs text-zinc-100 [color-scheme:dark] focus:border-[#726E97] focus:outline-none"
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
                              className="w-full rounded-md border border-[#2F2D2A] bg-[#151412] px-2.5 py-1.5 text-xs text-zinc-100 [color-scheme:dark] focus:border-[#726E97] focus:outline-none"
                            />
                            {editDateTo && (
                              <button
                                type="button"
                                onClick={() => setEditDateTo("")}
                                className="shrink-0 rounded-none border border-[#3F3D38] bg-[#2A2926] px-2 py-1.5 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-[#363430]"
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
                          className="rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-1 text-[11px] font-medium text-zinc-300 transition-colors hover:bg-[#363430] disabled:opacity-50"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveDates(ch)}
                          disabled={savingDates}
                          className="rounded-none bg-[#726E97] px-3 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[#807CA6] disabled:opacity-50"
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

      {/* Captured Evidence: Social Screenshots & Livestream Timestamps */}
      <div className="grid grid-cols-1 gap-4 pt-2 lg:grid-cols-2">
        {/* Social Captures */}
        <div className="space-y-3 rounded-lg border border-[#2F2D2A] bg-[#151412] p-4">
          <div className="flex items-center justify-between">
            <h3 className="inline-flex items-center gap-2 text-xs font-medium text-zinc-100 tabular-nums">
              <Camera className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
              Recent Social Captures ({captures.length})
            </h3>
          </div>

          {captures.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">
              No social capture screenshots saved yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {captures.slice(0, 6).map((sc) => (
                <div
                  key={sc.id}
                  className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#242320]"
                >
                  {sc.screenshot_url ? (
                    failedImages.has(sc.screenshot_url) ? (
                      <div className="flex h-28 flex-col items-center justify-center gap-1.5 border-b border-[#2F2D2A] bg-[#151412] px-3 text-center">
                        <Camera className="h-4 w-4 text-zinc-500" strokeWidth={1.5} />
                        <span className="text-[11px] text-zinc-400">
                          Screenshot unavailable · Click Scan to refresh
                        </span>
                      </div>
                    ) : (
                      <img
                        src={sc.screenshot_url}
                        alt={sc.caption || sc.author_handle}
                        onError={() => {
                          if (sc.screenshot_url) markImageFailed(sc.screenshot_url);
                        }}
                        className="h-28 w-full bg-[#171614] object-cover"
                      />
                    )
                  ) : (
                    <div className="flex h-20 items-center justify-center bg-[#1E1D1B] text-zinc-500">
                      <PlatformIcon platform={sc.platform} className="h-5 w-5" />
                    </div>
                  )}
                  <div className="space-y-1 p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 text-[11px] font-medium text-zinc-100">
                        {sc.brand_name ?? sc.brand_id}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                        {Math.round(sc.confidence * 100)}%
                      </span>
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

        {/* Livestream Timestamps */}
        <div className="space-y-3 rounded-lg border border-[#2F2D2A] bg-[#151412] p-4">
          <div className="flex items-center justify-between">
            <h3 className="inline-flex items-center gap-2 text-xs font-medium text-zinc-100 tabular-nums">
              <Play className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
              Saved Livestream Timestamps ({timestamps.length})
            </h3>
          </div>

          {timestamps.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">
              No livestream timestamps logged yet.
            </p>
          ) : (
            <div className="space-y-2">
              {timestamps.slice(0, 8).map((ts) => {
                const methodBadge = getMethodBadge(ts.method);
                return (
                  <div
                    key={ts.id}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[#2F2D2A] bg-[#242320] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 text-[11px] font-medium text-zinc-100">
                          {ts.brand_name ?? ts.brand_id}
                        </span>
                        <span
                          className={`rounded border px-2 py-0.5 text-[11px] font-medium ${methodBadge.className}`}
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

                    <a
                      href={ts.deep_link_url || ts.livestream_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex shrink-0 items-center gap-1 rounded-none bg-[#726E97] px-3 py-1 font-mono text-xs text-white tabular-nums transition-colors hover:bg-[#807CA6]"
                    >
                      {ts.timestamp_label}
                      <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                    </a>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export default ChannelScraperPanel;
