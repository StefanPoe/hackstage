import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Check, Link2, Printer, Send } from "lucide-react";
import { LivePerformance, LiveProof, ReportDownloads, useMiniDash } from "../components/PilotReport";
import { useStore } from "../data/store";
import { DEMO_NOW, DEMO_TODAY, VENUE } from "../data/mock";
import { assetById, elapsed, eventById, fmtDate, fmtNum, fmtRange, fmtValue, inScope, isKpi, KIND_LABEL, MEASURE_LABEL, pace, PACE_LABEL, PACE_STYLE, pct } from "../lib/kpi";
import { BrandMark, Button, cx, Frame, PaceBar, Toast } from "../components/ui";
import { StageExtra } from "../components/StageExtra";
import { BrandLockup } from "../components/Brand";

/** The page a partner receives. Standalone: no app chrome. */
export function ReportView() {
  const { dealId, scope = "season" } = useParams();
  const { deal: getDeal, partner, sendReport, sentReports, notify, live, demo } = useStore();
  const deal = getDeal(dealId ?? "");
  const brand = live.snapshot?.brands.find(b => b.id === dealId || b.id === deal?.partnerId);
  const dash = useMiniDash(brand?.id);
  if (!demo && brand) return <div className="report min-h-screen bg-bg">
    <article className="report-sheet mx-auto flex max-w-[920px] flex-col gap-6 bg-surface px-8 py-8 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to={"/partners/" + brand.id}><BrandLockup size={22} /></Link>
        <ReportDownloads id={brand.id} />
      </div>
      <h1 className="text-[30px] font-semibold">{brand.name} · Pilot report</h1>
      <LivePerformance brand={dash?.brand ?? brand} />
      <LiveProof dash={dash} />
    </article>
    <Toast />
  </div>;
  if (!demo || !deal) return <div className="p-10">Report not found. <Link to="/reports" className="text-accent">Back</Link></div>;
  const p = partner(deal.partnerId);
  const ev = scope === "season" ? null : eventById(scope);
  const items = deal.deliverables.filter((x) => inScope(x, scope));
  const kpis = items.filter((x) => isKpi(x.kind));
  const stands = kpis.filter((x) => x.kind === "stand_visitors");
  const rest = kpis.filter((x) => x.kind !== "stand_visitors" && x.kind !== "shoutouts");
  const firstScreen = rest.find((x) => x.kind === "logo_screentime");
  const fixed = items.filter((x) => !isKpi(x.kind));
  const visitors = stands.reduce((s, x) => s + x.current, 0);
  const visitorsTarget = stands.reduce((s, x) => s + x.target, 0);
  const final = elapsed(scope) >= 1;
  const key = `${deal.id}:${scope}`;
  const sent = sentReports.includes(key);

  const goals = [...stands, ...rest];
  const ok = goals.filter((x) => { const st = pace(x); return st === "met" || st === "on_pace"; }).length;
  const ref = `RPT-${p.initials}-${scope === "season" ? "S26" : scope.toUpperCase()}`;
  const period = ev ? `${fmtRange(ev.start, ev.end)} 2026` : "8 Jul – 31 Aug 2026";

  return (
    <div className="report min-h-screen bg-bg">
      <div className="sticky top-0 z-20 border-b border-line bg-bg/85 backdrop-blur print:hidden">
        <div className="mx-auto flex max-w-[920px] flex-wrap items-center gap-2 px-5 py-2.5">
          <Link to="/reports" className="inline-flex items-center gap-1.5 text-[13px] font-medium text-muted hover:text-ink"><ArrowLeft className="h-4 w-4" /> Back to SponSURF</Link>
          <span className="ml-auto text-[12.5px] text-muted">This is what {p.name} will see</span>
          <Button size="sm" onClick={() => { if (window.self !== window.top) notify("Printing works when the page is opened on its own"); else window.print(); }}><Printer className="h-4 w-4" /> Print or PDF</Button>
          <Button size="sm" onClick={() => notify("Share link copied")}><Link2 className="h-4 w-4" /> Copy link</Button>
          <Button size="sm" variant="primary" disabled={sent} onClick={() => { sendReport(key); notify(`Report sent to ${p.contact.name}`); }}>
            <Send className="h-4 w-4" /> {sent ? "Sent" : `Send to ${p.contact.name}`}
          </Button>
        </div>
      </div>

      <article className="report-sheet mx-auto my-8 flex max-w-[920px] flex-col overflow-hidden rounded-lg border border-line bg-surface shadow-card print:my-0 print:rounded-none print:border-0 print:shadow-none">
        {/* Masthead: like the app's top bar */}
        <div className="flex items-center gap-3 border-b border-line px-8 py-3.5">
          <BrandLockup size={22} />
          <span className="text-line">/</span>
          <span className="text-[13px] text-muted">Partner report</span>
          <span className="ml-auto font-mono text-[11px] text-muted">{ref} · {fmtDate(DEMO_TODAY)} {DEMO_NOW}</span>
        </div>

        {/* Title */}
        <header className="flex flex-col gap-4 border-b border-line px-8 pt-8 pb-7">
          <div className="flex items-center gap-2.5 text-[13px] text-muted">
            <BrandMark partner={p} size={28} /> <span className="font-medium text-ink">{p.name}</span> × {VENUE.name}
          </div>
          <h1 className="text-[34px] leading-[1.05] font-semibold tracking-[-0.035em]">{ev ? ev.name : "Summer 2026"} report</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[12.5px] text-muted">
            <span className="font-mono">{period}</span>
            <span className={cx("inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11.5px] font-medium", final ? "border-success/30 text-success" : "border-warning/30 text-warning")}>
              <span className={cx("h-1.5 w-1.5 rounded-full", final ? "bg-success" : "bg-warning")} />{final ? "Final" : "Interim · numbers still growing"}
            </span>
            <span>Deal: {deal.title}</span>
          </div>
        </header>

        {/* Headline numbers */}
        <div className="grid grid-cols-2 border-b border-line sm:grid-cols-4 print:grid-cols-4 [&>div]:flex [&>div]:flex-col [&>div]:gap-1.5 [&>div]:px-8 [&>div]:py-5 [&>div+div]:border-l [&>div+div]:border-line">
          <div>
            <span className="text-[12px] text-muted">Stand visitors</span>
            <span className="font-mono text-[26px] leading-none font-medium tracking-[-0.03em] tabular-nums">{stands.length ? fmtNum(visitors) : "–"}</span>
            {visitorsTarget > 0 && <span className="text-[11.5px] text-muted">of {fmtNum(visitorsTarget)} agreed</span>}
          </div>
          <div>
            <span className="text-[12px] text-muted">Of agreed visitors</span>
            <span className="font-mono text-[26px] leading-none font-medium tracking-[-0.03em] tabular-nums">{visitorsTarget ? `${Math.round((visitors / visitorsTarget) * 100)}%` : "–"}</span>
            {visitorsTarget > 0 && <span className="mt-1 h-1 overflow-hidden rounded-full bg-ink/[0.07]"><span className="block h-full bg-ink" style={{ width: `${Math.min(100, (visitors / visitorsTarget) * 100)}%` }} /></span>}
          </div>
          <div>
            <span className="text-[12px] text-muted">Goals on track</span>
            <span className="font-mono text-[26px] leading-none font-medium tracking-[-0.03em] tabular-nums">{ok}<span className="text-[15px] text-muted">/{goals.length}</span></span>
          </div>
          <div>
            <span className="text-[12px] text-muted">Placements in place</span>
            <span className="font-mono text-[26px] leading-none font-medium tracking-[-0.03em] tabular-nums">{fixed.length}</span>
          </div>
        </div>

        {/* Goals table */}
        <section className="report-block flex flex-col border-b border-line">
          <h2 className="px-8 pt-6 pb-3 text-[15px] font-semibold tracking-[-0.01em]">What we agreed, and what you got</h2>
          <table className="w-full border-separate border-spacing-0 text-left text-[12.5px]">
            <thead>
              <tr className="text-[11.5px] text-muted [&>th]:border-y [&>th]:border-line [&>th]:bg-surface-2/70 [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal">
                <th className="pl-8">Goal</th><th className="text-right">Result</th><th className="text-right">Agreed</th><th className="w-[22%]">Progress</th><th className="pr-8">Status</th>
              </tr>
            </thead>
            <tbody>
              {goals.length + fixed.length === 0 && (
                <tr><td colSpan={5} className="px-8 py-6 text-center text-[12.5px] text-muted">No goals in this deal for {ev ? ev.name : "this period"}.</td></tr>
              )}
              {goals.map((x) => {
                const st = pace(x);
                return (
                  <tr key={x.id} className="break-inside-avoid [&>td]:border-b [&>td]:border-line [&>td]:px-3 [&>td]:py-3 [&>td]:align-top">
                    <td className="pl-8">
                      <span className="block font-medium">{x.label}</span>
                      <span className="block text-[11.5px] text-muted">{KIND_LABEL[x.kind]} · {assetById(x.assetId)?.name} · {MEASURE_LABEL[x.measuredBy]}</span>
                      {x === firstScreen && <StageExtra items={kpis} className="mt-1 text-[11.5px]" />}
                    </td>
                    <td className="text-right font-mono font-medium whitespace-nowrap tabular-nums">{fmtValue(x.current, x.unit)}</td>
                    <td className="text-right font-mono whitespace-nowrap text-muted tabular-nums">{fmtValue(x.target, x.unit)}</td>
                    <td className="pt-[18px]"><PaceBar value={pct(x.current, x.target)} status={st} label={x.label} height={4} /></td>
                    <td className="pr-8 whitespace-nowrap"><span className={cx("inline-flex items-center gap-1.5 text-[12px] font-medium", PACE_STYLE[st].fg)}><span className={cx("h-1.5 w-1.5 rounded-full", PACE_STYLE[st].bar)} />{PACE_LABEL[st]}</span></td>
                  </tr>
                );
              })}
              {fixed.map((x) => (
                <tr key={x.id} className="break-inside-avoid [&>td]:border-b [&>td]:border-line [&>td]:px-3 [&>td]:py-2.5 last:[&>td]:border-0">
                  <td className="pl-8"><span className="block font-medium">{x.label}</span><span className="block text-[11.5px] text-muted">Placement · {assetById(x.assetId)?.name ?? "Venue"}</span></td>
                  <td colSpan={3} className="text-right font-mono text-muted tabular-nums">{x.unit !== "in place" ? `${fmtValue(x.current, x.unit)} of ${fmtNum(x.target)} ${x.unit}` : ""}</td>
                  <td className="pr-8 whitespace-nowrap"><span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-success"><Check className="h-3.5 w-3.5" />In place</span></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!firstScreen && <StageExtra items={kpis} className="px-8 py-3" />}
        </section>

        {/* Evidence */}
        <section className="report-block flex break-inside-avoid flex-col gap-3 border-b border-line px-8 py-6">
          <div className="flex items-baseline justify-between gap-4">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Seen by our cameras</h2>
            <span className="font-mono text-[11px] text-muted">6 of {fmtNum(Math.max(120, Math.round(visitors / 40)))} frames</span>
          </div>
          <p className="max-w-[64ch] text-[12.5px] text-muted">A sample of the evidence behind these numbers. Every count links back to a timestamped frame. Faces are blurred; no one is identified.</p>
          <div className="grid grid-cols-3 gap-2.5">
            {Array.from({ length: 6 }).map((_, i) => (
              <figure key={i} className="flex break-inside-avoid flex-col gap-1">
                <Frame hue={(i * 47 + 220) % 360} className="rounded-[6px]" />
                <figcaption className="flex justify-between font-mono text-[10.5px] text-muted"><span>CAM-{String(i + 3).padStart(2, "0")}</span><span>{fmtDate(ev && ev.end < DEMO_TODAY ? ev.end : DEMO_TODAY)} {20 + (i % 3)}:{String(i * 9).padStart(2, "0")}</span></figcaption>
              </figure>
            ))}
          </div>
        </section>

        {/* Method + footer */}
        <footer className="flex break-inside-avoid flex-col gap-3 bg-surface-2/60 px-8 py-5 text-[11.5px] leading-relaxed text-muted">
          <p><span className="font-medium text-ink">How we measure.</span> Stand visitors are people who stayed 5 seconds or more inside the stand area. Screentime is counted when your logo is clearly visible on camera or on the livestream. Mentions are heard by on-stage microphones. Posts are public tagged posts.</p>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-3 font-mono text-[10.5px]">
            <span>Questions? {deal.owner} · Partnerships · {VENUE.name}</span>
            <span>Measured by SponSURF · {ref}</span>
          </div>
        </footer>
      </article>
      <Toast />
    </div>
  );
}
