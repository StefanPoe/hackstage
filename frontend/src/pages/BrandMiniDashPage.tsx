import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import {
  ArrowLeft,
  Camera,
  ChevronDown,
  ExternalLink,
  FileDown,
  Radar,
  RefreshCw,
  X,
} from "lucide-react";
import { BrandCctvMonitor } from "../components/BrandCctvMonitor";
import { EventPeriodBadge, KpiBreakdownDrawer, type KpiKey } from "./StatusPage";
import type { BrandHealth, BrandMiniDash } from "../types/contracts";

const HEALTH_STYLE: Record<BrandHealth, string> = {
  on_track: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  at_risk: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  behind: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  completed: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
};

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-white/[0.07] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
      <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#22211F] px-4 py-3">
        <span className="text-xs font-medium text-zinc-100">{title}</span>
        <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{count}</span>
      </div>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="px-4 py-6 text-center text-xs text-zinc-500">{text}</div>;
}

function ExpandableMetric({
  label,
  value,
  open,
  onToggle,
}: {
  label: string;
  value: string;
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-expanded={open}
      className={`rounded border px-3 py-2 text-left transition-colors ${
        open
          ? "border-[#7F557D]/80 bg-[#22211F] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
          : "border-white/[0.06] bg-[#141311] hover:border-white/[0.14] hover:bg-[#191816]"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="font-mono text-lg font-semibold text-zinc-100 tabular-nums">{value}</div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-zinc-400 transition-transform ${
            open ? "rotate-180 text-zinc-100" : ""
          }`}
          strokeWidth={1.5}
        />
      </div>
      <div className="mt-1 font-mono text-[11px] text-zinc-500">{label}</div>
    </button>
  );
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
        className: "border-white/[0.07] bg-[#141311] text-zinc-300",
      };
    case "demo_audit":
      return {
        label: "Preview",
        className: "border-amber-500/35 bg-amber-500/10 text-amber-300",
      };
    default:
      return {
        label: method,
        className: "border-white/[0.07] bg-[#141311] text-zinc-400",
      };
  }
}

export function BrandMiniDashPage() {
  const { brandId } = useParams<{ brandId: string }>();
  const [data, setData] = useState<BrandMiniDash | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const [openKpi, setOpenKpi] = useState<KpiKey | null>(null);

  function toggleKpi(key: KpiKey) {
    setOpenKpi((prev) => (prev === key ? null : key));
  }

  const markImageFailed = useCallback((url: string) => {
    setFailedImages((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    if (!brandId) return;
    try {
      const res = await fetch(`/api/brands/${encodeURIComponent(brandId)}/mini-dash`);
      if (!res.ok) throw new Error(res.status === 404 ? "Brand not found" : `HTTP ${res.status}`);
      setData((await res.json()) as BrandMiniDash);
      setFailedImages(new Set());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load brand");
    }
  }, [brandId]);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => void load(), 10000);
    return () => window.clearInterval(timer);
  }, [load]);

  const brand = data?.brand;
  const pct = brand ? Math.min(100, Math.max(0, brand.contract_completion_pct)) : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] pb-4">
        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-2 text-xs font-medium text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
        >
          <ArrowLeft className="h-4 w-4 text-zinc-400" strokeWidth={1.5} /> Back to Main Dash
        </Link>
        <div className="flex flex-wrap gap-2">
          {brand && (
            <>
              <a
                href={`/api/status/brands/${brand.id}/report.pdf`}
                download
                className="inline-flex items-center gap-1.5 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-2 font-mono text-xs font-medium text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
              >
                <FileDown className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.5} />
                Report PDF
              </a>
              <a
                href={`/api/status/brands/${brand.id}/report.csv`}
                download
                className="inline-flex items-center gap-1.5 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-2 font-mono text-xs font-medium text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
              >
                <FileDown className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.5} />
                Report CSV
              </a>
            </>
          )}
          <button
            type="button"
            disabled={scanning}
            onClick={async () => {
              setScanning(true);
              try {
                await fetch("/api/channels/scan-all", { method: "POST" });
                await load();
              } finally {
                setScanning(false);
              }
            }}
            className="inline-flex items-center gap-2 rounded-none bg-[#726E97] px-3 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors hover:bg-[#807CA6] disabled:opacity-50"
          >
            <Radar className={`h-4 w-4 ${scanning ? "animate-spin" : ""}`} strokeWidth={1.5} />
            {scanning ? "Scanning..." : "Scan Channels"}
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-2 rounded-none border border-white/[0.1] bg-[#242320] px-3 py-2 text-xs font-medium text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
          >
            <RefreshCw className="h-4 w-4 text-zinc-400" strokeWidth={1.5} /> Refresh
          </button>
          <Link
            to="/status"
            className="inline-flex items-center gap-2 rounded-none bg-[#7F557D] px-3 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors hover:bg-[#8E628C]"
          >
            Open in Brands <ExternalLink className="h-4 w-4" strokeWidth={1.5} />
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          {error}
        </div>
      )}
      {!data && !error && <div className="text-sm text-zinc-400">Loading brand mini-dash...</div>}

      {data && brand && (
        <>
          <div className="rounded-lg border border-white/[0.07] bg-[#1D1C1A] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] transition-colors hover:border-white/[0.14]">
            <div className="flex flex-wrap items-center gap-3">
              {brand.logo_url ? (
                <img
                  src={brand.logo_url}
                  alt={brand.name}
                  className="h-12 w-12 rounded-md border border-white/[0.07] bg-[#141311] object-contain"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-md border border-white/[0.07] bg-[#141311] font-mono text-sm font-semibold text-zinc-100 tabular-nums">
                  {brand.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-xl font-semibold tracking-tight text-zinc-100">{brand.name}</h1>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{brand.tier}</span>
                  <EventPeriodBadge
                    startDate={brand.event_start_date}
                    endDate={brand.event_end_date}
                  />
                </div>
              </div>
              <span
                className={`rounded border px-2 py-1 font-mono text-[11px] tabular-nums ${HEALTH_STYLE[brand.health]}`}
              >
                {brand.health.replace("_", " ")}
              </span>
              <button
                type="button"
                onClick={() => toggleKpi("exposure")}
                aria-expanded={openKpi === "exposure"}
                className={`rounded border px-3 py-1.5 text-right transition-colors ${
                  openKpi === "exposure"
                    ? "border-[#7F557D]/80 bg-[#141311]"
                    : "border-transparent hover:border-white/[0.08] hover:bg-[#141311]"
                }`}
                title="View exposure score formula breakdown"
              >
                <div className="font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
                  {brand.exposure_score.toFixed(1)}
                </div>
                <div className="flex items-center justify-end gap-1 font-mono text-[11px] text-zinc-500">
                  <span>Exposure score</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-zinc-400 transition-transform ${
                      openKpi === "exposure" ? "rotate-180 text-zinc-100" : ""
                    }`}
                    strokeWidth={1.5}
                  />
                </div>
              </button>
            </div>

            <div className="mt-4">
              <div className="flex justify-between font-mono text-[11px] text-zinc-400">
                <span>Contract completion</span>
                <span className="tabular-nums">{brand.contract_completion_pct.toFixed(0)}%</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#141311]">
                <div className="h-full rounded-full bg-[#7F557D]" style={{ width: `${pct}%` }} />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
              <ExpandableMetric
                label="Logo screentime"
                value={`${brand.logo_screentime_sec.toFixed(0)}s`}
                open={openKpi === "logo"}
                onToggle={() => toggleKpi("logo")}
              />
              <ExpandableMetric
                label="Audio shoutouts"
                value={String(brand.audio_shoutouts)}
                open={openKpi === "audio"}
                onToggle={() => toggleKpi("audio")}
              />
              <ExpandableMetric
                label="Stand visitors"
                value={String(brand.stand_people_count)}
                open={openKpi === "stand"}
                onToggle={() => toggleKpi("stand")}
              />
              <ExpandableMetric
                label="Social mentions"
                value={String(brand.social_mentions)}
                open={openKpi === "social"}
                onToggle={() => toggleKpi("social")}
              />
            </div>

            {openKpi && (
              <div className="mt-3">
                <KpiBreakdownDrawer openKey={openKpi} brand={brand} />
              </div>
            )}
          </div>

          <BrandCctvMonitor
            brandId={brand.id}
            brandName={brand.name}
            assignedSources={data.cctv_sources}
            allSources={data.all_cctv_sources}
            assignedIds={data.assigned_cctv_ids}
            detections={data.cctv_detections}
            onRefresh={load}
            onOpenLightbox={(url) => setLightbox(url)}
          />

          <Section
            title="Livestream Brand Appearances (Timestamps Only)"
            count={data.livestream_timestamps.length}
          >
            {data.livestream_timestamps.length === 0 ? (
              <Empty text="No livestream timestamps saved yet." />
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.06] bg-[#22211F] font-mono text-[11px] font-medium text-zinc-500">
                  <tr>
                    <th className="px-4 py-2">Timestamp</th>
                    <th className="px-2 py-2">Livestream</th>
                    <th className="px-2 py-2">Method</th>
                    <th className="px-2 py-2">Conf.</th>
                    <th className="px-4 py-2 text-right">Jump</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {data.livestream_timestamps.map((t) => {
                    const methodBadge = getMethodBadge(t.method);
                    return (
                      <tr key={t.id} className="transition-colors hover:bg-white/[0.025]">
                        <td className="px-4 py-2 font-mono text-zinc-100 tabular-nums">
                          {t.timestamp_label}
                        </td>
                        <td className="px-2 py-2 text-zinc-100">{t.livestream_title}</td>
                        <td className="px-2 py-2">
                          <span
                            className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums ${methodBadge.className}`}
                            title={t.method}
                          >
                            {methodBadge.label}
                          </span>
                        </td>
                        <td className="px-2 py-2 font-mono text-zinc-400 tabular-nums">
                          {(t.confidence * 100).toFixed(0)}%
                        </td>
                        <td className="px-4 py-2 text-right">
                          <a
                            href={t.deep_link_url ?? t.livestream_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 rounded-none bg-[#726E97] px-2 py-1 text-[11px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors hover:bg-[#807CA6]"
                          >
                            YouTube <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                          </a>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </Section>

          <Section title="Event Social Media & Scraped Posts" count={data.social_captures.length}>
            {data.social_captures.length === 0 ? (
              <Empty text="No social captures for this brand yet." />
            ) : (
              <div className="grid grid-cols-1 gap-4 p-4 sm:grid-cols-2 lg:grid-cols-3">
                {data.social_captures.map((c) => (
                  <div
                    key={c.id}
                    className="overflow-hidden rounded-lg border border-white/[0.07] bg-[#141311] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.14]"
                  >
                    {c.screenshot_url ? (
                      failedImages.has(c.screenshot_url) ? (
                        <div className="flex h-40 flex-col items-center justify-center gap-1.5 border-b border-white/[0.06] bg-[#141311] px-3 text-center">
                          <Camera className="h-5 w-5 text-zinc-500" strokeWidth={1.5} />
                          <span className="text-[11px] text-zinc-400">
                            Screenshot unavailable · Click Scan to refresh
                          </span>
                        </div>
                      ) : (
                        <button
                          type="button"
                          className="block w-full"
                          onClick={() => setLightbox(c.screenshot_url ?? null)}
                        >
                          <img
                            src={c.screenshot_url}
                            alt={`${c.platform} capture`}
                            onError={() => {
                              if (c.screenshot_url) markImageFailed(c.screenshot_url);
                            }}
                            className="h-40 w-full object-cover"
                          />
                        </button>
                      )
                    ) : (
                      <div className="flex h-40 items-center justify-center border-b border-white/[0.06] bg-[#141311] text-[11px] text-zinc-500">
                        No screenshot
                      </div>
                    )}
                    <div className="space-y-2 p-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded border border-white/[0.07] bg-[#1D1C1A] px-2 py-1 font-mono text-[11px] text-zinc-400 tabular-nums">
                          {c.platform} · {c.content_type}
                        </span>
                        {c.hashtag_or_location && (
                          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                            {c.hashtag_or_location}
                          </span>
                        )}
                      </div>
                      <div className="font-medium text-zinc-100">@{c.author_handle.replace(/^@/, "")}</div>
                      <p className="line-clamp-3 text-zinc-400">{c.caption}</p>
                      {c.post_url && (
                        <a
                          href={c.post_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-zinc-400 transition-colors hover:text-zinc-100"
                        >
                          View post <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                        </a>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </>
      )}

      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-6"
          onClick={() => setLightbox(null)}
        >
          <button
            type="button"
            className="absolute right-4 top-4 rounded-none border border-white/[0.1] bg-[#242320] p-2 text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] transition-colors hover:border-white/[0.16] hover:bg-[#2C2A27]"
            onClick={() => setLightbox(null)}
            aria-label="Close"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
          {failedImages.has(lightbox) ? (
            <div
              className="flex flex-col items-center justify-center gap-2 rounded-lg border border-white/[0.07] bg-[#141311] px-8 py-10 text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <Camera className="h-6 w-6 text-zinc-500" strokeWidth={1.5} />
              <span className="text-xs text-zinc-400">
                Screenshot unavailable · Click Scan to refresh
              </span>
            </div>
          ) : (
            <img
              src={lightbox}
              alt="zoom"
              onError={() => markImageFailed(lightbox)}
              className="max-h-full max-w-full rounded-lg"
            />
          )}
        </div>
      )}
    </div>
  );
}
