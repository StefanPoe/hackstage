import { useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, ShieldCheck } from "lucide-react";
import { measured, metrics as metricName } from "../data/backend";
import { livePace } from "../lib/kpi";
import { useStore } from "../data/store";
import { CAMERAS, CHANNELS, HOURS, TODAY_HOURLY, ZONES } from "../data/mock";
import type { Deal, Deliverable, KpiKind } from "../data/types";
import {
  activeDeals, alertsFor, assetById, elapsed, fmtEur, fmtNum, fmtValue, inScope, isGood, isKpi,
  KIND_LABEL, KPI_KINDS, pace, PACE_LABEL, PACE_STYLE, pct, SEASON_DAY, SEASON_DAYS, windowOf, daysBetween,
  type PaceStatus, type Scope, eventById,
} from "../lib/kpi";
import { BrandMark, Card, cx, FestivalTags, Frame, PaceBar, PacePill, PageHeader, ScopePicker, SectionTitle, Stat, Tabs } from "../components/ui";
import { Bars, ShareBar } from "../components/charts";
import { StageExtra } from "../components/StageExtra";
import { PromenadeSection } from "../components/PromenadeSection";

type Tab = "summary" | KpiKind;
const TABS: { id: Tab; label: string }[] = [
  { id: "summary", label: "Summary" },
  { id: "stand_visitors", label: "Stands" },
  { id: "logo_screentime", label: "Logo on camera" },
  { id: "social_mentions", label: "Social" },
];

/** Big metrics. Stage shoutouts are rare, so they ride along under screen time instead of getting a column or tab. */
const MAIN_KPIS = KPI_KINDS.filter((k) => k !== "shoutouts");

const RANK: PaceStatus[] = ["missed", "behind", "slipping", "on_pace", "met", "upcoming"];
const worst = (a: PaceStatus[]) => RANK.find((r) => a.includes(r)) ?? "upcoming";

interface Row { deal: Deal; item: Deliverable; status: PaceStatus }

function rowsFor(deals: Deal[], scope: Scope, kind?: KpiKind): Row[] {
  const rows: Row[] = [];
  for (const deal of activeDeals(deals))
    for (const item of deal.deliverables)
      if (isKpi(item.kind) && (!kind || item.kind === kind) && inScope(item, scope)) rows.push({ deal, item, status: pace(item) });
  return rows;
}

export function Overview() {
  const { scope, setScope, live, demo } = useStore();
  const [tab, setTab] = useState<Tab>("summary");
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {demo ? <ScopePicker value={scope} onChange={setScope} /> : <span className="text-sm font-semibold">Partner overview</span>}
        <span className="text-[13.5px] text-muted">
          {!demo ? live.snapshot?.summary?.active_feeds + " active feeds" : scope === "season" ? `Day ${SEASON_DAY} of ${SEASON_DAYS}. About ${Math.round((SEASON_DAY / SEASON_DAYS) * 100)}% of the season is over.` : scopeNote(scope)}
        </span>
      </div>
      <Tabs tabs={TABS} value={tab} onChange={setTab} label="Overview views" />
      {!demo ? <PartnerOverview tab={tab} /> : tab === "summary" ? <Summary scope={scope} /> : <KpiBoard scope={scope} kind={tab} />}
    </div>
  );
}

function scopeNote(scope: Scope) {
  const e = eventById(scope)!;
  const f = elapsed(scope);
  const w = windowOf(scope);
  if (f === 0) return `${e.name} starts in ${daysBetween("2026-08-06", w.start) - 1} days.`;
  if (f >= 1) return `${e.name} is over. Final numbers.`;
  return `${e.name} is on now.`;
}

function Summary({ scope }: { scope: Scope }) {
  const { deals, partner } = useStore();
  const rows = rowsFor(deals, scope).filter((r) => elapsed(r.item.scope) > 0);
  const good = rows.filter((r) => isGood(r.status)).length;
  const met = rows.filter((r) => r.status === "met").length;
  const alerts = alertsFor(deals).filter((a) => inScope(a.item, scope));
  const active = activeDeals(deals);
  const contracted = active.reduce((s, d) => s + d.fee, 0);
  const collected = active.reduce((s, d) => s + d.payments.filter((p) => p.paid).reduce((x, p) => x + p.amount, 0), 0);
  const standTotal = rows.filter((r) => r.item.kind === "stand_visitors").reduce((s, r) => s + r.item.current, 0);
  const partnersInScope = active.filter((d) => d.deliverables.some((x) => inScope(x, scope)));
  // The goal table shows 4 partners; the rest scroll. Height is measured so it fits any row size.
  const goalsBox = useRef<HTMLDivElement>(null);
  const [goalsMax, setGoalsMax] = useState<number | undefined>(undefined);
  useLayoutEffect(() => {
    const box = goalsBox.current;
    if (!box) return;
    const measure = () => {
      const rows = box.querySelectorAll("tbody tr");
      if (rows.length <= 4) return setGoalsMax(undefined);
      const top = box.getBoundingClientRect().top - box.scrollTop;
      setGoalsMax(Math.ceil(rows[3].getBoundingClientRect().bottom - top + 4));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(box.querySelector("table")!);
    return () => ro.disconnect();
  }, [partnersInScope.length, scope]);

  const headline =
    rows.length === 0
      ? "Nothing to measure yet for this festival."
      : good === rows.length
        ? `All ${rows.length} partner goals are on pace.`
        : `${good} of ${rows.length} partner goals are on pace.`;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={headline}
        subtitle={alerts.length > 0 ? `${alerts.length} goals need attention. Open Notifications (bottom right) for a suggested fix for each.` : "No goals need attention right now."}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Goals on pace or met" value={good} unit={`of ${rows.length}`} note={`${met} already met`} tone="good" />
        <Stat label="Stand visitors" value={fmtNum(standTotal)} note="Counted by stand cameras" />
        <Stat label="Partners" value={partnersInScope.length} note={scope === "season" ? "Active this season" : "At this festival"} to="/partners" />
        <Stat label="Contracted this season" value={fmtEur(contracted)} note={`${Math.round(pct(collected, contracted))}% collected`} to="/deals" />
      </div>

      <div className="grid grid-cols-1 gap-6">
        <Card>
          <SectionTitle title="Every partner goal at a glance" sub="Each cell is a partner's goal of that type. Colour shows pace: delivered vs. what should be done by now." />
          <div ref={goalsBox} className="scroll-quiet mt-4 overflow-auto" style={{ maxHeight: goalsMax }}>
            <table className="w-full min-w-[620px] border-separate border-spacing-0 text-left">
              <thead>
                <tr className="text-[12px] text-muted">
                  <th className="sticky top-0 z-10 border-b border-line bg-surface py-2 font-normal">Partner</th>
                  {MAIN_KPIS.map((k) => (
                    <th key={k} className="sticky top-0 z-10 border-b border-line bg-surface py-2 font-normal">{KIND_LABEL[k]}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {partnersInScope.map((deal) => {
                  const p = partner(deal.partnerId);
                  return (
                    <tr key={deal.id} className="group/row [&>td]:border-b [&>td]:border-line last:[&>td]:border-0 hover:bg-surface-2/60">
                      <td className="py-1.5 pr-3">
                        <Link to={`/partners/${p.id}`} className="flex items-center gap-2.5 text-[13.5px] font-medium hover:underline">
                          <BrandMark partner={p} size={24} /> {p.name}
                        </Link>
                      </td>
                      {MAIN_KPIS.map((k) => {
                        const items = deal.deliverables.filter((x) => x.kind === k && inScope(x, scope));
                        if (items.length === 0) return <td key={k} className="text-[12.5px] text-muted/60">—</td>;
                        const st = worst(items.map(pace));
                        const cur = items.reduce((s, x) => s + x.current, 0);
                        const tgt = items.reduce((s, x) => s + x.target, 0);
                        const tone = PACE_STYLE[st];
                        return (
                          <td key={k} className="py-1.5 pr-4">
                            <Link to={`/deals/${deal.id}`} className="flex flex-col gap-1 rounded-md py-0.5 leading-tight">
                              <span className="flex items-center gap-1.5 text-[12.5px]">
                                <span className={cx("h-1.5 w-1.5 shrink-0 rounded-full", tone.bar)} />
                                <span className={cx("font-medium", tone.fg)}>{PACE_LABEL[st]}</span>
                                <span className="ml-auto font-mono text-[11.5px] whitespace-nowrap text-muted tabular-nums">{fmtValue(cur, items[0].unit)} / {fmtValue(tgt, items[0].unit)}</span>
                              </span>
                              <span className="block h-[3px] overflow-hidden rounded-full bg-ink/[0.06]"><span className={cx("block h-full rounded-full", tone.bar)} style={{ width: `${Math.min(100, tgt ? (cur / tgt) * 100 : 0)}%` }} /></span>
                            </Link>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>

      </div>

      <PromenadeSection />
    </div>
  );
}

function KpiBoard({ scope, kind }: { scope: Scope; kind: KpiKind }) {
  const { deals, partner, review, pendingPosts } = useStore();
  const rows = rowsFor(deals, scope, kind).sort((a, b) => RANK.indexOf(a.status) - RANK.indexOf(b.status));
  const live = rows.filter((r) => elapsed(r.item.scope) > 0);
  const good = live.filter((r) => isGood(r.status)).length;
  const total = rows.reduce((s, r) => s + r.item.current, 0);
  const unit = rows[0]?.item.unit ?? "";
  const camsLive = CAMERAS.filter((c) => c.live).length;

  const titles: Record<KpiKind, string> = {
    stand_visitors: "Stands",
    logo_screentime: "Logo on camera",
    shoutouts: "Stage & shoutouts",
    social_mentions: "Social",
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title={titles[kind]} subtitle={`${good} of ${live.length} ${KIND_LABEL[kind].toLowerCase()} goals on pace.`} />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label={kind === "stand_visitors" ? "Visitors, all stands" : kind === "logo_screentime" ? "Total screentime" : "Tagged posts found"} value={fmtValue(total, unit)} />
        <Stat label="Goals on pace" value={good} unit={`of ${live.length}`} tone={good === live.length ? "good" : "warn"} note={good === live.length ? "All good" : `${live.length - good} need attention`} />
        {kind === "stand_visitors" && <Stat label="Busiest hour today" value="22:00" note="5,390 visitors across stands" />}
        {kind === "stand_visitors" && <Stat label="Average time at a stand" value="3 min 40 s" note="People who stopped 5 s or more" />}
        {kind === "logo_screentime" && <Stat label="Cameras live" value={camsLive} unit={`of ${CAMERAS.length}`} tone="warn" note="Offline cameras undercount screentime" to="/cameras" />}
        {kind === "logo_screentime" && <Stat label="Detections to review" value={review.length} note="The AI was not sure" to="/review?source=camera" />}
        {kind === "social_mentions" && <Stat label="Accounts watched" value={CHANNELS.length} to="/setup" />}
        {kind === "social_mentions" && <Stat label="Posts this week" value="23" note="+6 vs last week" tone="good" />}
        {kind === "social_mentions" && <Stat label="Posts to review" value={pendingPosts.length} note="The AI was not sure" to="/review?source=social" />}
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <Card>
          <SectionTitle title="Per partner" sub="The dark tick on each bar is where the goal should be by now." />
          <ul className="mt-4 flex flex-col divide-y divide-ink/[0.06]">
            {rows.length === 0 && <li className="py-8 text-center text-[14px] text-muted">No {KIND_LABEL[kind].toLowerCase()} goals in this view.</li>}
            {rows.map(({ deal, item, status }) => {
              const p = partner(deal.partnerId);
              const a = assetById(item.assetId);
              return (
                <li key={deal.id + item.id} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-2 py-3.5">
                  <BrandMark partner={p} size={36} />
                  <div className="flex min-w-0 flex-col">
                    <Link to={`/partners/${p.id}`} className="truncate text-[14.5px] font-semibold hover:text-accent">{p.name}</Link>
                    <span className="truncate text-[12.5px] text-muted">
                      {a?.name}{item.scope !== "season" && <> · <FestivalTags ids={[item.scope]} /></>}
                    </span>
                  </div>
                  <PacePill status={status} />
                  <div className="col-span-3 flex items-center gap-3">
                    <div className="flex-1"><PaceBar value={pct(item.current, item.target)} status={status} marker={elapsed(item.scope) * 100} label={`${p.name} ${item.label}`} /></div>
                    <span className="w-[150px] shrink-0 text-right text-[13px] tabular-nums"><b>{fmtValue(item.current, item.unit)}</b> <span className="text-muted">of {fmtValue(item.target, item.unit)}</span></span>
                  </div>
                  {kind === "logo_screentime" && rows.find((r) => r.deal.id === deal.id)?.item === item && (
                    <StageExtra items={deal.deliverables.filter((x) => inScope(x, scope))} className="col-span-3" />
                  )}
                </li>
              );
            })}
          </ul>
        </Card>

        <div className="flex flex-col gap-6">
          {kind === "stand_visitors" && (
            <>
              <Card>
                <SectionTitle title="Today, all stands" sub="Visitors per hour. Gold bar is the current hour." />
                <div className="mt-6"><Bars values={TODAY_HOURLY} labels={HOURS} nowIndex={8} /></div>
              </Card>
              <Card>
                <SectionTitle title="By area" />
                <div className="mt-4">
                  <ShareBar
                    parts={ZONES.filter((z) => ["promenade", "food", "arena", "entrance", "beach"].includes(z.id)).map((z, i) => ({
                      label: z.name,
                      value: rows.filter((r) => assetById(r.item.assetId)?.zoneId === z.id).reduce((s, r) => s + r.item.current, 0),
                      color: ["#5B2EFF", "#F5A000", "#8C6BFF", "#0E9F6E", "#1C8BD6"][i],
                    }))}
                  />
                </div>
              </Card>
              <Card className="flex gap-3 bg-surface-2">
                <ShieldCheck className="h-5 w-5 shrink-0 text-success" />
                <p className="text-[13.5px] leading-relaxed">
                  <b>Privacy:</b> visitors are counted, not identified. No faces are stored, only counts and short evidence frames with people blurred.
                </p>
              </Card>
            </>
          )}
          {kind === "logo_screentime" && (
            <Card>
              <SectionTitle title="Where logos were seen" sub="All partners together" />
              <div className="mt-4">
                <ShareBar
                  parts={[
                    { label: "Stand and banner cameras", value: rows.filter((r) => r.item.measuredBy === "camera").reduce((s, r) => s + r.item.current, 0), color: "#5B2EFF" },
                    { label: "Main Stage livestream", value: rows.filter((r) => r.item.measuredBy === "livestream").reduce((s, r) => s + r.item.current, 0), color: "#F5A000" },
                  ]}
                />
              </div>
              <p className="mt-4 text-[13.5px] text-muted">The livestream reaches people at home too. Festival days are when it pays off.</p>
            </Card>
          )}
          {kind === "social_mentions" && (
            <Card>
              <SectionTitle title="Latest tagged posts" action={<Link to="/setup" className="text-[13.5px] font-semibold text-accent">Watched accounts</Link>} />
              <div className="mt-4 grid grid-cols-2 gap-3">
                {rows.slice(0, 4).map(({ deal }, i) => (
                  <div key={deal.id + i} className="flex flex-col gap-1.5">
                    <Frame hue={(i * 70 + 200) % 360} box={false} className="!aspect-square" />
                    <span className="text-[12.5px] font-medium">{partner(deal.partnerId).name}</span>
                    <span className="text-[12px] text-muted">@nibiru.ro · {i + 1} h ago</span>
                  </div>
                ))}
              </div>
            </Card>
          )}
          <Link to="/partners" className="inline-flex items-center gap-1.5 self-start text-[14px] font-semibold text-accent">
            Open a partner for details <ArrowRight className="h-4 w-4" />
          </Link>
        </div>
      </div>
    </div>
  );
}

function PartnerOverview({ tab }: { tab: Tab }) {
  const { live, partner } = useStore();
  const { brands, summary } = live.snapshot!;
  const total = (kind: KpiKind) => brands.reduce((n, b) => n + measured(b, kind), 0);
  const visitors = total("stand_visitors");
  const entered = brands.reduce((n, b) => n + (b.kpi_breakdown?.stand_visitors.total_entered ?? 0), 0);
  const dwell = brands.reduce((n, b) => {
    const stand = b.kpi_breakdown?.stand_visitors;
    return n + (stand ? stand.avg_dwell_sec * stand.total_entered : 0);
  }, 0);
  const columns = tab === "summary" ? MAIN_KPIS : [tab];
  const healthy = brands.filter(b => isGood(livePace[b.health])).length;
  return <>
    <PageHeader title={healthy + " of " + brands.length + " partners on pace or complete"}
      subtitle={live.alerts.length + " open alerts · " + (summary?.pending_reviews_count ?? 0) + " detections waiting for review"} />
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <Stat label="Stand visitors" value={fmtNum(visitors)} note="Counted by stand cameras" to="/stands" />
      <Stat label="Average time at a stand" value={entered ? (dwell / entered).toFixed(1) + " s" : "—"} note={fmtNum(entered) + " entries"} />
      <Stat label="Logo on camera" value={fmtValue(total("logo_screentime"), "s")} note={fmtNum(total("shoutouts")) + " stage shoutouts"} to="/stages" />
      <Stat label="Social mentions" value={fmtNum(total("social_mentions"))} note={(summary?.monitored_channels ?? 0) + " monitored channels"} to="/social" />
    </div>
    <Card>
      <SectionTitle title={tab === "summary" ? "Every partner goal at a glance" : KIND_LABEL[tab]}
        sub="Measured results and contract targets" />
      <div className="mt-4 max-h-80 overflow-auto">
        <table className="w-full min-w-[560px] text-left text-[13px]">
          <thead className="sticky top-0 bg-surface text-muted">
            <tr><th>Partner</th>{columns.map(k => <th key={k}>{KIND_LABEL[k]}</th>)}<th>Status</th></tr>
          </thead>
          <tbody>{brands.map(b => {
            const p = partner(b.id);
            return <tr key={b.id} className="border-t border-line [&>td]:py-3 [&>td]:pr-4">
              <td><Link to={"/partners/" + p.id} className="flex items-center gap-2 font-medium hover:underline">
                <BrandMark partner={p} size={24} /> {p.name}
              </Link></td>
              {columns.map(k => {
                const target = b.obligations.filter(ob => ob.metric_kind === metricName[k]).reduce((n, ob) => n + ob.target_value, 0);
                const value = measured(b, k);
                const unit = k === "logo_screentime" ? "s" : "";
                return <td key={k} className="tabular-nums">
                  {fmtValue(value, unit)}{target > 0 && " / " + fmtValue(target, unit)}
                  {target > 0 && <PaceBar value={pct(value, target)} status={livePace[b.health]} label={KIND_LABEL[k]} height={3} />}
                  {tab === "stand_visitors" && <div className="text-xs text-muted">{b.kpi_breakdown?.stand_visitors.avg_dwell_sec ?? 0} s average dwell</div>}
                </td>;
              })}
              <td><PacePill status={livePace[b.health]} /></td>
            </tr>;
          })}</tbody>
        </table>
      </div>
    </Card>
    {tab === "summary" && <PromenadeSection />}
  </>;
}
