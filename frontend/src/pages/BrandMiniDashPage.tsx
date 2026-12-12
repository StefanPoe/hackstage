import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, ExternalLink, Radar, RefreshCw, X } from "lucide-react";
import type { BrandHealth, BrandMiniDash } from "../types/contracts";

const HEALTH_STYLE: Record<BrandHealth, string> = {
  on_track: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  at_risk: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  behind: "border-rose-500/40 bg-rose-500/15 text-rose-300",
  completed: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
};

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  return (
    <section className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
      <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
        <span className="text-sm font-semibold text-zinc-100">{title}</span>
        <span className="font-mono text-[10px] text-zinc-500">{count}</span>
      </div>
      {children}
    </section>
  );
}

function Empty({ text }: { text: string }) {
  return <div className="px-4 py-6 text-center text-xs text-zinc-500">{text}</div>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-[#2F2D2A] bg-[#171614] px-3 py-2">
      <div className="font-mono text-lg font-semibold text-zinc-100 tabular-nums">{value}</div>
      <div className="font-mono text-[9px] tracking-wider text-zinc-500">{label}</div>
    </div>
  );
}

export function BrandMiniDashPage() {
  const { brandId } = useParams<{ brandId: string }>();
  const [data, setData] = useState<BrandMiniDash | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [lightbox, setLightbox] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!brandId) return;
    try {
      const res = await fetch(`/api/brands/${encodeURIComponent(brandId)}/mini-dash`);
      if (!res.ok) throw new Error(res.status === 404 ? "Brand not found" : `HTTP ${res.status}`);
      setData((await res.json()) as BrandMiniDash);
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
  const sourceName = (id: string) => data?.cctv_sources.find((s) => s.id === id)?.name ?? id;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2F2D2A] pb-4">
        <Link
          to="/"
          className="btn-chrome inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs text-zinc-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to Main Dash
        </Link>
        <div className="flex flex-wrap gap-2">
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
            className="btn-chrome-indigo inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs text-[#E0DEF2] disabled:opacity-50"
          >
            <Radar className={`h-3.5 w-3.5 ${scanning ? "animate-spin" : ""}`} />
            {scanning ? "Scanning..." : "Scan Channels"}
          </button>
          <button
            type="button"
            onClick={() => void load()}
            className="btn-chrome inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs text-zinc-100"
          >
            <RefreshCw className="h-3.5 w-3.5" /> Refresh
          </button>
          <Link
            to="/status"
            className="btn-chrome-plum inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs text-[#EED7ED]"
          >
            Open in Status <ExternalLink className="h-3.5 w-3.5" />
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
          <div className="rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#7F557D] bg-[#1E1D1B] p-4">
            <div className="flex flex-wrap items-center gap-3">
              {brand.logo_url ? (
                <img
                  src={brand.logo_url}
                  alt={brand.name}
                  className="h-12 w-12 rounded-md border border-[#2F2D2A] bg-[#171614] object-contain"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-md border border-[#726E97]/50 bg-[#726E97]/20 font-semibold text-[#DCDAEE]">
                  {brand.name.slice(0, 2).toUpperCase()}
                </div>
              )}
              <div className="min-w-0 flex-1">
                <h1 className="truncate text-xl font-semibold text-white">{brand.name}</h1>
                <div className="font-mono text-[10px] uppercase text-zinc-500">{brand.tier}</div>
              </div>
              <span
                className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${HEALTH_STYLE[brand.health]}`}
              >
                {brand.health.replace("_", " ")}
              </span>
              <div className="text-right">
                <div className="font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
                  {brand.exposure_score.toFixed(1)}
                </div>
                <div className="font-mono text-[9px] tracking-wider text-zinc-500">EXPOSURE SCORE</div>
              </div>
            </div>

            <div className="mt-4">
              <div className="flex justify-between font-mono text-[10px] text-zinc-400">
                <span>CONTRACT COMPLETION</span>
                <span className="tabular-nums">{brand.contract_completion_pct.toFixed(0)}%</span>
              </div>
              <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#171614]">
                <div className="h-full rounded-full bg-[#7F557D]" style={{ width: `${pct}%` }} />
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
              <Metric label="LOGO SCREENTIME" value={`${brand.logo_screentime_sec.toFixed(0)}s`} />
              <Metric label="AUDIO SHOUTOUTS" value={String(brand.audio_shoutouts)} />
              <Metric label="STAND PEOPLE" value={String(brand.stand_people_count)} />
              <Metric label="SOCIAL MENTIONS" value={String(brand.social_mentions)} />
            </div>
          </div>

          <Section title="Stand CCTVs Monitoring This Brand" count={data.cctv_sources.length}>
            {data.cctv_sources.length === 0 ? (
              <Empty text="No CCTV sources linked to this brand." />
            ) : (
              <div className="flex flex-wrap gap-2 border-b border-[#2F2D2A] p-3">
                {data.cctv_sources.map((s) => (
                  <span
                    key={s.id}
                    className="flex items-center gap-1.5 rounded border border-[#726E97]/50 bg-[#726E97]/15 px-2 py-1 font-mono text-[10px] text-[#CFCCE8]"
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${s.state === "live" ? "bg-[#B4B0D6]" : "bg-zinc-500"}`}
                    />
                    {s.name} · {s.state.toUpperCase()}
                  </span>
                ))}
              </div>
            )}
            {data.cctv_detections.length > 0 && (
              <div className="divide-y divide-[#2F2D2A]/80">
                {data.cctv_detections.map((d) => (
                  <div key={d.id} className="flex items-center gap-3 px-4 py-2 text-xs">
                    {d.evidence_url ? (
                      <button type="button" onClick={() => setLightbox(d.evidence_url ?? null)}>
                        <img
                          src={d.evidence_url}
                          alt="evidence"
                          className="h-10 w-16 rounded border border-[#2F2D2A] object-cover hover:border-[#726E97]"
                        />
                      </button>
                    ) : (
                      <div className="h-10 w-16 rounded border border-dashed border-[#2F2D2A]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="text-zinc-200">{d.kind.replace("_", " ")}</div>
                      <div className="truncate font-mono text-[10px] text-zinc-500">
                        {sourceName(d.source_id)} · {new Date(d.created_at).toLocaleString()}
                      </div>
                    </div>
                    <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                      {(d.confidence * 100).toFixed(0)}%
                    </span>
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section
            title="Livestream Brand Appearances (Timestamps Only)"
            count={data.livestream_timestamps.length}
          >
            {data.livestream_timestamps.length === 0 ? (
              <Empty text="No livestream timestamps saved yet." />
            ) : (
              <table className="w-full text-left text-xs">
                <thead className="bg-[#242320] font-mono text-[10px] text-zinc-500">
                  <tr>
                    <th className="px-4 py-2">TIMESTAMP</th>
                    <th className="px-2 py-2">LIVESTREAM</th>
                    <th className="px-2 py-2">METHOD</th>
                    <th className="px-2 py-2">CONF.</th>
                    <th className="px-4 py-2 text-right">JUMP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#2F2D2A]/80">
                  {data.livestream_timestamps.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-2 font-mono text-[#CFCCE8] tabular-nums">
                        {t.timestamp_label}
                      </td>
                      <td className="px-2 py-2 text-zinc-200">{t.livestream_title}</td>
                      <td className="px-2 py-2 font-mono text-[10px] text-zinc-400">{t.method}</td>
                      <td className="px-2 py-2 font-mono tabular-nums text-zinc-300">
                        {(t.confidence * 100).toFixed(0)}%
                      </td>
                      <td className="px-4 py-2 text-right">
                        <a
                          href={t.deep_link_url ?? t.livestream_url}
                          target="_blank"
                          rel="noreferrer"
                          className="btn-chrome-indigo inline-flex items-center gap-1 rounded px-2 py-1 text-[10px] text-[#E0DEF2]"
                        >
                          YouTube <ExternalLink className="h-3 w-3" />
                        </a>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Section>

          <Section title="Event Social Media & Scraped Posts" count={data.social_captures.length}>
            {data.social_captures.length === 0 ? (
              <Empty text="No social captures for this brand yet." />
            ) : (
              <div className="grid grid-cols-1 gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
                {data.social_captures.map((c) => (
                  <div
                    key={c.id}
                    className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#242320]"
                  >
                    {c.screenshot_url ? (
                      <button
                        type="button"
                        className="block w-full"
                        onClick={() => setLightbox(c.screenshot_url ?? null)}
                      >
                        <img
                          src={c.screenshot_url}
                          alt={`${c.platform} capture`}
                          className="h-40 w-full object-cover"
                        />
                      </button>
                    ) : (
                      <div className="flex h-40 items-center justify-center bg-[#171614] text-[10px] text-zinc-600">
                        No screenshot
                      </div>
                    )}
                    <div className="space-y-1.5 p-3 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="rounded border border-[#7F557D]/60 bg-[#7F557D]/25 px-1.5 py-0.5 font-mono text-[10px] uppercase text-[#DEC0DC]">
                          {c.platform} · {c.content_type}
                        </span>
                        {c.hashtag_or_location && (
                          <span className="font-mono text-[10px] text-[#B4B0D6]">
                            {c.hashtag_or_location}
                          </span>
                        )}
                      </div>
                      <div className="font-medium text-zinc-200">@{c.author_handle.replace(/^@/, "")}</div>
                      <p className="line-clamp-3 text-zinc-400">{c.caption}</p>
                      {c.post_url && (
                        <a
                          href={c.post_url}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex items-center gap-1 text-[#B4B0D6] hover:text-[#DCDAEE]"
                        >
                          View post <ExternalLink className="h-3 w-3" />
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
            className="btn-chrome absolute right-5 top-5 rounded p-2 text-zinc-100"
            onClick={() => setLightbox(null)}
            aria-label="Close"
          >
            <X className="h-4 w-4" />
          </button>
          <img src={lightbox} alt="zoom" className="max-h-full max-w-full rounded-lg" />
        </div>
      )}
    </div>
  );
}
