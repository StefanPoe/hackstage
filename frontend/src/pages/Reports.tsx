import { useState } from "react";
import { ExternalLink } from "lucide-react";
import { ReportDownloads } from "../components/PilotReport";
import { useStore } from "../data/store";
import { SEASON } from "../data/mock";
import { activeDeals, dealHealth, elapsed, eventById, fmtRange } from "../lib/kpi";
import { BrandMark, Button, Card, cx, FestivalDot, PageHeader, PacePill, Pill, Stat } from "../components/ui";

interface Row { key: string; dealId: string; scope: string; label: string; when: string; ready: boolean }

export function Reports() {
  const { deals, partner, sentReports, demo, live } = useStore();
  const [filter, setFilter] = useState<"ready" | "sent" | "all">("ready");
  const rows: Row[] = [];
  if (!demo) {
    for (const brand of live.snapshot!.brands) rows.push({
      key: brand.id, dealId: brand.id, scope: "season", label: "Pilot report",
      when: brand.contract_completion_pct + "% contract completion", ready: true,
    });
  } else for (const d of activeDeals(deals)) {
    const scopes = [...new Set(d.deliverables.map((x) => x.scope).filter((s) => s !== "season"))];
    for (const s of scopes) {
      const e = eventById(s)!;
      rows.push({ key: `${d.id}:${s}`, dealId: d.id, scope: s, label: e.name, when: fmtRange(e.start, e.end), ready: elapsed(s) >= 1 });
    }
    rows.push({ key: `${d.id}:season`, dealId: d.id, scope: "season", label: "Season 2026", when: fmtRange(SEASON.start, SEASON.end), ready: false });
  }
  const sent = (r: Row) => sentReports.includes(r.key);
  const toSend = rows.filter((r) => r.ready && !sent(r));
  const list = rows.filter((r) => (filter === "ready" ? r.ready && !sent(r) : filter === "sent" ? sent(r) : true));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Reports"
        subtitle={!demo ? "Download a current PDF or CSV for each partner." : "Proof for partners. A report is ready when its festival ends; the season report closes on 31 August. Open one to check it, then send or print it."}
      />
      {demo && <><div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label="Ready to send" value={toSend.length} tone={toSend.length ? "warn" : "good"} note={toSend.length ? "Festivals that have ended" : "All sent"} />
        <Stat label="Sent" value={rows.filter(sent).length} />
        <Stat label="Season reports" value={activeDeals(deals).length} note="Close on 31 August" />
      </div>

      <div role="tablist" aria-label="Filter reports" className="flex self-start rounded-md border border-line bg-surface-2 p-0.5">
        {([["ready", "Ready to send"], ["sent", "Sent"], ["all", "All"]] as const).map(([id, label]) => (
          <button key={id} role="tab" type="button" aria-selected={filter === id} onClick={() => setFilter(id)} className={cx("h-7 rounded-[5px] px-3 text-[12.5px] font-medium", filter === id ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-line" : "text-muted hover:text-ink")}>
            {label}
          </button>
        ))}
      </div>

      </>}
      <Card pad={false}>
        <ul className="flex flex-col divide-y divide-ink/[0.06]">
          {list.length === 0 && <li className="px-6 py-10 text-center text-[14px] text-muted">Nothing here right now.</li>}
          {list.map((r) => {
            if (!demo) {
              const p = partner(r.dealId);
              return <li key={r.key} className="flex flex-wrap items-center gap-4 px-5 py-4">
                <BrandMark partner={p} size={38} />
                <div className="flex flex-1 flex-col"><b>{p.name}</b><span className="text-sm text-muted">{r.when}</span></div>
                <ReportDownloads id={p.id} />
                <Button size="sm" to={"/report/" + p.id + "/season"}><ExternalLink className="h-4 w-4" /> Open</Button>
              </li>;
            }
            const d = deals.find((x) => x.id === r.dealId)!;
            const p = partner(d.partnerId);
            const h = dealHealth(d, r.scope);
            return (
              <li key={r.key} className="flex flex-wrap items-center gap-4 px-5 py-4 sm:px-6">
                <BrandMark partner={p} size={38} />
                <div className="flex min-w-[200px] flex-1 flex-col">
                  <span className="flex items-center gap-2 text-[15px] font-semibold">{p.name} · {r.scope !== "season" && <FestivalDot id={r.scope} />}{r.label}</span>
                  <span className="text-[13px] text-muted">{r.when} · {h.good} of {h.total} goals on pace or met</span>
                </div>
                {h.total > 0 && <PacePill status={h.status} />}
                {sent(r) ? <Pill tone="success">Sent</Pill> : r.ready ? <Pill tone="accent">Ready</Pill> : <Pill>In progress</Pill>}
                <Button size="sm" to={`/report/${r.dealId}/${r.scope}`}><ExternalLink className="h-4 w-4" /> Open</Button>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
