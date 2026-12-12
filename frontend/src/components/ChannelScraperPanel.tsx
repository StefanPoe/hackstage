import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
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
    badgeClass: "border-[#7F557D]/60 bg-[#7F557D]/15 text-[#d9b6d7]",
  },
  {
    value: "youtube",
    label: "YouTube @channel / Live URL",
    placeholder: "https://youtube.com/watch?v=... or @StageLive",
    badgeClass: "border-[#726E97]/60 bg-[#726E97]/15 text-[#c7c4e0]",
  },
  {
    value: "tiktok",
    label: "TikTok @username",
    placeholder: "@festival_tiktok",
    badgeClass: "border-[#7F557D]/50 bg-[#7F557D]/12 text-[#d6b2d4]",
  },
  {
    value: "hashtag",
    label: "Festival #hashtag",
    placeholder: "#SummerFest2026",
    badgeClass: "border-[#726E97]/50 bg-[#726E97]/12 text-[#c4c1e0]",
  },
  {
    value: "location",
    label: "Festival Location",
    placeholder: "Main Arena, Cluj-Napoca",
    badgeClass: "border-white/20 bg-white/5 text-zinc-200",
  },
];

function PlatformIcon({ platform, className = "h-3.5 w-3.5" }: { platform: string; className?: string }) {
  switch (platform) {
    case "instagram":
      return <Instagram className={className} />;
    case "youtube":
      return <Youtube className={className} />;
    case "tiktok":
      return <Music2 className={className} />;
    case "hashtag":
      return <Hash className={className} />;
    case "location":
      return <MapPin className={className} />;
    default:
      return <Radar className={className} />;
  }
}

function formatTime(iso?: string | null): string {
  if (!iso) return "Never scanned";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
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
  const [sampleText, setSampleText] = useState("");

  const [submitting, setSubmitting] = useState(false);
  const [scanningId, setScanningId] = useState<string | null>(null);
  const [scanningAll, setScanningAll] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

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
      const res = await fetch("/api/channels", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          platform,
          identifier: cleanId,
          display_name: displayName.trim() || undefined,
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

  return (
    <section className="rounded-xl border border-[#2F2D2A] bg-[#1E1D1B] p-5 space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2F2D2A] pb-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#726E97]/50 bg-[#726E97]/15 text-[#c7c4e0]">
            <Radar className="h-4 w-4" />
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
          className="btn-chrome-indigo inline-flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-medium text-zinc-100 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${scanningAll ? "animate-spin" : ""}`} />
          {scanningAll ? "Scanning All..." : "Scan All Channels"}
        </button>
      </div>

      {/* Add Channel Form */}
      <form onSubmit={(e) => void handleAddChannel(e)} className="rounded-lg border border-[#2F2D2A] bg-[#171614] p-4 space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {PLATFORMS.map((p) => {
            const active = p.value === platform;
            return (
              <button
                key={p.value}
                type="button"
                onClick={() => setPlatform(p.value)}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition ${
                  active
                    ? "btn-chrome-plum text-zinc-100"
                    : "border border-[#2F2D2A] bg-[#242320] text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <PlatformIcon platform={p.value} />
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-12">
          <input
            type="text"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder={selectedMeta.placeholder}
            required
            className="md:col-span-5 rounded-lg border border-[#2F2D2A] bg-[#242320] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none"
          />
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Label (optional, e.g. Main Stage Stream)"
            className="md:col-span-4 rounded-lg border border-[#2F2D2A] bg-[#242320] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none"
          />
          <button
            type="submit"
            disabled={submitting || !identifier.trim()}
            className="btn-chrome-plum md:col-span-3 inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium text-zinc-100 disabled:opacity-50"
          >
            <Plus className="h-3.5 w-3.5" />
            {submitting ? "Adding..." : "Add Channel"}
          </button>
        </div>

        <input
          type="text"
          value={sampleText}
          onChange={(e) => setSampleText(e.target.value)}
          placeholder="Optional sample post caption / transcript snippet to test scan matching..."
          className="w-full rounded-lg border border-[#2F2D2A] bg-[#242320]/70 px-3 py-1.5 text-xs text-zinc-200 placeholder:text-zinc-500 focus:border-[#726E97] focus:outline-none"
        />
      </form>

      {statusBanner && (
        <div className="rounded-lg border border-[#726E97]/50 bg-[#726E97]/15 px-3 py-2 text-xs text-[#d6d3eb]">
          {statusBanner}
        </div>
      )}
      {errorBanner && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/10 px-3 py-2 text-xs text-red-200">
          {errorBanner}
        </div>
      )}

      {/* Registered Channels List */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs text-zinc-400">
          <span className="font-medium uppercase tracking-wider text-zinc-300">
            Registered Channels ({channels.length})
          </span>
          <span className="tabular-nums">
            Total hits: {channels.reduce((acc, c) => acc + c.items_found, 0)}
          </span>
        </div>

        {channels.length === 0 ? (
          <div className="rounded-lg border border-dashed border-[#2F2D2A] bg-[#171614] p-6 text-center text-xs text-zinc-500">
            No channels registered yet. Add an Instagram handle, YouTube livestream, TikTok handle, #hashtag, or location above.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
            {channels.map((ch) => {
              const meta = PLATFORMS.find((p) => p.value === ch.platform);
              const isScanning = scanningId === ch.id;
              return (
                <div
                  key={ch.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#2F2D2A] bg-[#242320] p-3"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-medium uppercase ${
                          meta?.badgeClass ?? "border-white/15 bg-white/5 text-zinc-300"
                        }`}
                      >
                        <PlatformIcon platform={ch.platform} className="h-3 w-3" />
                        {ch.platform}
                      </span>
                      <span className="truncate text-xs font-semibold text-zinc-100">
                        {ch.display_name}
                      </span>
                    </div>
                    <p className="truncate text-[11px] text-zinc-400">{ch.identifier}</p>
                    <div className="flex flex-wrap items-center gap-2 text-[10px] text-zinc-500">
                      <span className="tabular-nums text-zinc-300">{ch.items_found} hits</span>
                      <span>·</span>
                      <span>{formatTime(ch.last_scanned_at)}</span>
                      {ch.content_types.map((ct) => (
                        <span key={ct} className="rounded bg-[#171614] px-1.5 py-0.5 text-zinc-400">
                          {ct}
                        </span>
                      ))}
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleScanOne(ch)}
                      disabled={isScanning || scanningAll}
                      className="btn-chrome inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-[11px] font-medium text-zinc-100 disabled:opacity-50"
                    >
                      <RefreshCw className={`h-3 w-3 ${isScanning ? "animate-spin" : ""}`} />
                      Scan
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(ch.id)}
                      aria-label={`Delete ${ch.display_name}`}
                      className="btn-chrome rounded-md p-1.5 text-zinc-400 hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Captured Evidence: Social Screenshots & Livestream Timestamps */}
      <div className="grid grid-cols-1 gap-4 pt-2 lg:grid-cols-2">
        {/* Social Captures */}
        <div className="rounded-lg border border-[#2F2D2A] bg-[#171614] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-200">
              <Camera className="h-3.5 w-3.5 text-[#7F557D]" />
              Recent Social Captures ({captures.length})
            </h3>
          </div>

          {captures.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">
              No social capture screenshots saved yet.
            </p>
          ) : (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {captures.slice(0, 6).map((sc) => (
                <div
                  key={sc.id}
                  className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#242320]"
                >
                  {sc.screenshot_url ? (
                    <img
                      src={sc.screenshot_url}
                      alt={sc.caption || sc.author_handle}
                      className="h-28 w-full object-cover bg-[#171614]"
                    />
                  ) : (
                    <div className="flex h-20 items-center justify-center bg-[#1E1D1B] text-zinc-500">
                      <PlatformIcon platform={sc.platform} className="h-5 w-5" />
                    </div>
                  )}
                  <div className="p-2.5 space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <span className="truncate rounded bg-[#7F557D]/25 px-1.5 py-0.5 text-[10px] font-medium text-[#e0c3de]">
                        {sc.brand_name ?? sc.brand_id}
                      </span>
                      <span className="tabular-nums text-[10px] text-zinc-400">
                        {Math.round(sc.confidence * 100)}%
                      </span>
                    </div>
                    <p className="truncate text-[11px] font-medium text-zinc-200">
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
                        className="inline-flex items-center gap-1 text-[10px] text-[#a9a5cf] hover:underline"
                      >
                        View post <ExternalLink className="h-2.5 w-2.5" />
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Livestream Timestamps */}
        <div className="rounded-lg border border-[#2F2D2A] bg-[#171614] p-4 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-200">
              <Play className="h-3.5 w-3.5 text-[#726E97]" />
              Saved Livestream Timestamps ({timestamps.length})
            </h3>
          </div>

          {timestamps.length === 0 ? (
            <p className="py-4 text-center text-xs text-zinc-500">
              No livestream timestamps logged yet.
            </p>
          ) : (
            <div className="space-y-2">
              {timestamps.slice(0, 8).map((ts) => (
                <div
                  key={ts.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-[#2F2D2A] bg-[#242320] px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="rounded bg-[#726E97]/25 px-1.5 py-0.5 text-[10px] font-medium text-[#d2cfe8]">
                        {ts.brand_name ?? ts.brand_id}
                      </span>
                      <span className="rounded bg-[#171614] px-1.5 py-0.5 text-[10px] uppercase text-zinc-400">
                        {ts.method}
                      </span>
                      <span className="tabular-nums text-[10px] text-zinc-500">
                        {Math.round(ts.confidence * 100)}%
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs text-zinc-200">{ts.livestream_title}</p>
                  </div>

                  <a
                    href={ts.deep_link_url || ts.livestream_url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn-chrome-indigo inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-xs font-mono tabular-nums text-zinc-100"
                  >
                    {ts.timestamp_label}
                    <ExternalLink className="h-3 w-3" />
                  </a>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </section>
  );
}

export default ChannelScraperPanel;
