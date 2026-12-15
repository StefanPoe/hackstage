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
import { useAuth } from "../context/AuthContext";
import { downloadWithAuth } from "../lib/auth";
import { EventPeriodBadge, KpiBreakdownDrawer, type KpiKey } from "./StatusPage";
import type { BrandHealth, BrandMiniDash } from "../types/contracts";

const HEALTH_STYLE: Record<BrandHealth, string> = {
  on_track: "border-[#22C98B]/40 bg-[#22C98B]/15 text-[#22C98B]",
  at_risk: "border-[#FF874D]/40 bg-[#FF874D]/15 text-[#FF874D]",
  behind: "border-[#FF5757]/40 bg-[#FF5757]/15 text-[#FF5757]",
  completed: "border-[#22C98B]/40 bg-[#22C98B]/15 text-[#22C98B]",
};

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
      <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#303033] px-4 py-3">
        <span className="text-xs font-medium text-[#F8F8F8]">{title}</span>
        <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">{count}</span>
      </div>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="px-4 py-6 text-center text-xs text-[#B8B8BE]">{text}</div>;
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
          ? "border-[#F5A000]/80 bg-[#3D3D41]"
          : "border-white/[0.08] bg-[#3D3D41] hover:border-white/[0.16] hover:bg-[#48484D]"
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="font-mono text-lg font-semibold text-[#F8F8F8] tabular-nums">{value}</div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[#B8B8BE] transition-transform ${
            open ? "rotate-180 text-[#F8F8F8]" : ""
          }`}
          strokeWidth={1.5}
        />
      </div>
      <div className="mt-1 font-mono text-[11px] text-[#B8B8BE]">{label}</div>
    </button>
  );
}

function getMethodBadge(method: string): { label: string; className: string } {
  switch (method) {
    case "youtube_captions":
      return {
        label: "Captions",
        className: "border-[#22C98B]/35 bg-[#22C98B]/15 text-[#22C98B]",
      };
    case "thumbnail_cv":
      return {
        label: "Visual CV",
        className: "border-[#FFBE32]/40 bg-[#FFBE32]/15 text-[#FFBE32]",
      };
    case "text_exact":
      return {
        label: "Metadata",
        className: "border-white/[0.08] bg-[#3D3D41] text-[#F8F8F8]",
      };
    case "demo_audit":
      return {
        label: "Preview",
        className: "border-[#FF874D]/35 bg-[#FF874D]/15 text-[#FF874D]",
      };
    default:
      return {
        label: method,
        className: "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]",
      };
  }
}

export function BrandMiniDashPage() {
  const { brandId } = useParams<{ brandId: string }>();
  const { isSponsor } = useAuth();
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
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#222222]/10 pb-4">
        {!isSponsor ? (
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors hover:bg-[#3D3D41]"
          >
            <ArrowLeft className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} /> Back to Main Dash
          </Link>
        ) : (
          <div className="text-xs font-medium text-[#55555C]">
            Live Sponsor Performance Portal · Read-Only
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {brand && (
            <>
              <button
                type="button"
                onClick={() =>
                  void downloadWithAuth(
                    `/api/status/brands/${encodeURIComponent(brand.id)}/report.pdf`,
                    `${brand.name.toLowerCase().replace(/\s+/g, "-")}-report.pdf`,
                  )
                }
                className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 font-mono text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors hover:bg-[#3D3D41]"
              >
                <FileDown className="h-3.5 w-3.5 text-[#B8B8BE]" strokeWidth={1.5} />
                Report PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  void downloadWithAuth(
                    `/api/status/brands/${encodeURIComponent(brand.id)}/report.csv`,
                    `${brand.name.toLowerCase().replace(/\s+/g, "-")}-report.csv`,
                  )
                }
                className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 font-mono text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors hover:bg-[#3D3D41]"
              >
                <FileDown className="h-3.5 w-3.5 text-[#B8B8BE]" strokeWidth={1.5} />
                Report CSV
              </button>
            </>
          )}
          {!isSponsor && (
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
              className="inline-flex items-center gap-2 rounded-none bg-[#F5A000] px-3 py-2 text-xs font-bold text-[#222222] transition-colors hover:bg-[#FFC247] disabled:opacity-50"
            >
              <Radar className={`h-4 w-4 ${scanning ? "animate-spin" : ""}`} strokeWidth={1.5} />
              {scanning ? "Scanning..." : "Scan Channels"}
            </button>
          )}
          <button
            type="button"
            onClick={() => void load()}
            className="inline-flex items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors hover:bg-[#3D3D41]"
          >
            <RefreshCw className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} /> Refresh
          </button>
          {!isSponsor && (
            <Link
              to="/status"
              className="inline-flex items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors hover:bg-[#3D3D41]"
            >
              Open in Brands <ExternalLink className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
            </Link>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#FF5757]/40 bg-[#303033] px-3 py-2 text-xs text-[#FF5757]">
          {error}
        </div>
      )}
      {!data && !error && <div className="text-sm text-[#55555C]">Loading brand mini-dash...</div>}

      {data && brand && (
        <>
          <div className="rounded-lg border border-white/[0.08] bg-[#303033] p-4 shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors hover:border-white/[0.16]">
            <div className="flex flex-wrap items-center gap-4">
              {brand.logo_url ? (
                <img
                  src={brand.logo_url}
                  alt={brand.name}
                  className="h-12 w-12 rounded-md border border-white/[0.08] bg-[#3D3D41] object-contain"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-md border border-white/[0.08] bg-[#3D3D41] font-mono text-sm font-semibold text-[#F8F8F8] tabular-nums">
                  {brand.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-xl font-semibold tracking-tight text-[#F8F8F8]">{brand.name}</h1>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">{brand.tier}</span>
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
                    ? "border-[#F5A000]/80 bg-[#3D3D41]"
                    : "border-transparent hover:border-white/[0.08] hover:bg-[#3D3D41]"
                }`}
                title="View exposure score formula breakdown"
              >
                <div className="font-mono text-2xl font-semibold text-[#F8F8F8] tabular-nums">
                  {brand.exposure_score.toFixed(1)}
                </div>
                <div className="flex items-center justify-end gap-2 font-mono text-[11px] text-[#B8B8BE]">
                  <span>Exposure score</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 text-[#B8B8BE] transition-transform ${
                      openKpi === "exposure" ? "rotate-180 text-[#F8F8F8]" : ""
                    }`}
                    strokeWidth={1.5}
                  />
                </div>
              </button>
            </div>

            <div className="mt-4">
              <div className="flex justify-between font-mono text-[11px] text-[#B8B8BE]">
                <span>Contract completion</span>
                <span className="text-[#F8F8F8] tabular-nums">{brand.contract_completion_pct.toFixed(0)}%</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#3D3D41]">
                <div className="h-full rounded-full bg-[#22C98B]" style={{ width: `${pct}%` }} />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-4 sm:grid-cols-4">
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
            readOnly={isSponsor}
          />

          <Section
            title="Livestream Brand Appearances (Timestamps Only)"
            count={data.livestream_timestamps.length}
          >
            {data.livestream_timestamps.length === 0 ? (
              <Empty text="No livestream timestamps saved yet." />
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="border-b border-white/[0.08] bg-[#3D3D41] font-mono text-[11px] font-medium text-[#B8B8BE]">
                  <tr>
                    <th className="px-4 py-2">Timestamp</th>
                    <th className="px-2 py-2">Livestream</th>
                    <th className="px-2 py-2">Method</th>
                    <th className="px-2 py-2">Conf.</th>
                    <th className="px-4 py-2 text-right">Jump</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.08]">
                  {data.livestream_timestamps.map((t) => {
                    const methodBadge = getMethodBadge(t.method);
                    return (
                      <tr key={t.id} className="transition-colors hover:bg-[#3D3D41]/50">
                        <td className="px-4 py-2 font-mono text-[#F8F8F8] tabular-nums">
                          {t.timestamp_label}
                        </td>
                        <td className="px-2 py-2 text-[#F8F8F8]">{t.livestream_title}</td>
                        <td className="px-2 py-2">
                          <span
                            className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-medium tabular-nums ${methodBadge.className}`}
                            title={t.method}
                          >
                            {methodBadge.label}
                          </span>
                        </td>
                        <td className="px-2 py-2 font-mono text-[#B8B8BE] tabular-nums">
                          {(t.confidence * 100).toFixed(0)}%
                        </td>
                        <td className="px-4 py-2 text-right">
                          <a
                            href={t.deep_link_url ?? t.livestream_url}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-2 rounded-none bg-[#F5A000] px-2 py-1 text-[11px] font-bold text-[#222222] transition-colors hover:bg-[#FFC247]"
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
                    className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#3D3D41] transition-colors hover:border-white/[0.16]"
                  >
                    {c.screenshot_url ? (
                      failedImages.has(c.screenshot_url) ? (
                        <div className="flex h-40 flex-col items-center justify-center gap-2 border-b border-white/[0.08] bg-[#3D3D41] px-3 text-center">
                          <Camera className="h-5 w-5 text-[#B8B8BE]" strokeWidth={1.5} />
                          <span className="text-[11px] text-[#B8B8BE]">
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
                      <div className="flex h-40 items-center justify-center border-b border-white/[0.08] bg-[#3D3D41] text-[11px] text-[#B8B8BE]">
                        No screenshot
                      </div>
                    )}
                    <div className="space-y-2 p-3 text-xs">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded border border-white/[0.08] bg-[#303033] px-2 py-1 font-mono text-[11px] text-[#B8B8BE] tabular-nums">
                          {c.platform} · {c.content_type}
                        </span>
                        {c.hashtag_or_location && (
                          <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">
                            {c.hashtag_or_location}
                          </span>
                        )}
                      </div>
                      <div className="font-medium text-[#F8F8F8]">@{c.author_handle.replace(/^@/, "")}</div>
                      <p className="line-clamp-3 text-[#B8B8BE]">{c.caption}</p>
                      {c.post_url && (
                        <a
                          href={c.post_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-2 text-[#F5A000] transition-colors hover:text-[#FFC247]"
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
            className="absolute right-4 top-4 rounded-none border border-white/[0.08] bg-[#303033] p-2 text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors hover:bg-[#3D3D41]"
            onClick={() => setLightbox(null)}
            aria-label="Close"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
          {failedImages.has(lightbox) ? (
            <div
              className="flex flex-col items-center justify-center gap-2 rounded-lg border border-white/[0.08] bg-[#303033] px-8 py-10 text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <Camera className="h-6 w-6 text-[#B8B8BE]" strokeWidth={1.5} />
              <span className="text-xs text-[#B8B8BE]">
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
