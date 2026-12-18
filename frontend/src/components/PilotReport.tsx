import { useEffect, useState } from "react";
import { Download } from "lucide-react";
import { useStore } from "../data/store";
import { measured, request } from "../data/backend";
import { MediaImage } from "./MediaImage";
import { downloadWithAuth } from "../lib/auth";
import type { BrandMiniDash, BrandProgress } from "../types/contracts";
import { fmtNum, fmtValue, livePace } from "../lib/kpi";
import { Button, Card, PacePill, SectionTitle, Stat } from "./ui";

export function useMiniDash(id?: string) {
  const { live, demo } = useStore();
  const portal = live.snapshot?.portal;
  const [detail, setDetail] = useState<BrandMiniDash>();
  useEffect(() => {
    if (!id || demo || portal) return;
    const controller = new AbortController();
    request<BrandMiniDash>("/api/brands/" + encodeURIComponent(id) + "/mini-dash", "GET", undefined, controller.signal)
      .then(data => { if (!controller.signal.aborted) setDetail(data); })
      .catch(() => { if (!controller.signal.aborted) setDetail(undefined); });
    return () => controller.abort();
  }, [id, demo, portal, live.snapshot]);
  const result = portal ?? detail;
  return result?.brand.id === id ? result : undefined;
}

export function ReportDownloads({ id }: { id: string }) {
  const { live, notify } = useStore();
  const [busy, setBusy] = useState(false);
  const brand = live.snapshot?.brands.find(b => b.id === id);
  if (!brand) return null;
  const slug = brand.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  async function download(ext: string) {
    setBusy(true);
    try {
      await downloadWithAuth("/api/status/brands/" + encodeURIComponent(id) + "/report." + ext, slug + "_report." + ext);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Report download failed");
    } finally { setBusy(false); }
  }
  return <div className="flex items-center gap-2 print:hidden">
    {["csv", "pdf"].map(ext => <Button key={ext} size="sm" disabled={busy} onClick={() => download(ext)}>
      <Download className="h-4 w-4" /> Export {ext.toUpperCase()}
    </Button>)}
  </div>;
}

export function BrandMetrics({ brand }: { brand: BrandProgress }) {
  const visitors = brand.kpi_breakdown?.stand_visitors;
  return <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
    <Stat label="Stand visitors" value={fmtNum(measured(brand, "stand_visitors"))} note={visitors && visitors.conversion_pct + "% stopped"} />
    <Stat label="Average time at the stand" value={visitors ? visitors.avg_dwell_sec + " s" : "—"} />
    <Stat label="Logo screentime" value={fmtValue(measured(brand, "logo_screentime"), "s")} note={brand.audio_shoutouts + " stage shoutouts"} />
    <Stat label="Social mentions" value={fmtNum(measured(brand, "social_mentions"))} note={brand.contract_completion_pct + "% contract completion"} />
  </div>;
}

export function LivePerformance({ brand }: { brand: BrandProgress }) {
  return <>
    <BrandMetrics brand={brand} />
    <Card>
      <SectionTitle title="Contract obligations" sub={"Exposure score " + brand.exposure_score} action={<PacePill status={livePace[brand.health]} />} />
      <ul className="mt-4 flex flex-col divide-y divide-ink/[0.06]">
        {!brand.obligations.length && <li className="py-4 text-sm text-muted">No obligations configured yet.</li>}
        {brand.obligations.map(ob => <li key={ob.id} className="flex items-center justify-between gap-4 py-3 text-[13.5px]">
          <span className="font-medium">{ob.label}</span>
          <span className="tabular-nums">{fmtNum(ob.current_value)} / {fmtNum(ob.target_value)} {ob.unit}</span>
        </li>)}
      </ul>
    </Card>
  </>;
}

export function LiveProof({ dash }: { dash?: BrandMiniDash }) {
  const frames = dash?.cctv_detections.filter(d => d.evidence_url) ?? [];
  return <Card>
    <SectionTitle title="Seen by our cameras" sub={dash ? frames.length + " recent proof frames" : "Evidence unavailable"} />
    <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-3">
      {frames.slice(0, 12).map(frame => <figure key={frame.id}>
        <MediaImage url={frame.evidence_url} alt="Detection evidence" className="aspect-video w-full rounded-md object-contain" />
        <figcaption className="text-xs text-muted">{new Date(frame.created_at).toLocaleString()} · {Math.round(frame.confidence * 100)}%</figcaption>
      </figure>)}
    </div>
    {dash?.livestream_timestamps.map(t => <p key={t.id} className="mt-2 text-sm">{t.livestream_title} · {t.timestamp_label}</p>)}
    {dash?.social_captures.map(c => <p key={c.id} className="mt-2 text-sm">{c.author_handle} · {c.caption}</p>)}
  </Card>;
}
