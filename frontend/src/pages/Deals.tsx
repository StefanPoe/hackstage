import { useState } from "react";
import { Link } from "react-router-dom";
import { Plus } from "lucide-react";
import { useStore } from "../data/store";
import type { DealStatus } from "../data/types";
import { fmtEur } from "../lib/kpi";
import { BrandMark, Button, Card, cx, FestivalTags, PageHeader, Pill, Stat } from "../components/ui";
import { TierBadge } from "../components/Tier";

export const STATUS_LABEL: Record<DealStatus, string> = {
  lead: "Lead", proposal: "Proposal sent", negotiation: "Negotiating", signed: "Signed", active: "Live", completed: "Completed", lost: "Lost",
};
export const STATUS_ORDER: DealStatus[] = ["lead", "proposal", "negotiation", "signed", "active", "completed"];

export function Deals() {
  const { deals, partner } = useStore();
  const [season, setSeason] = useState<2026 | 2027>(2027);
  const [view, setView] = useState<"board" | "list">("board");
  const list = deals.filter((d) => d.season === season && d.status !== "lost");
  const pipeline = list.filter((d) => ["lead", "proposal", "negotiation"].includes(d.status));
  const signed = list.filter((d) => ["signed", "active", "completed"].includes(d.status));
  const weighted = pipeline.reduce((s, d) => s + d.fee * ((d.probability ?? 50) / 100), 0);
  const collected = signed.reduce((s, d) => s + d.payments.filter((p) => p.paid).reduce((x, p) => x + p.amount, 0), 0);
  const signedTotal = signed.reduce((s, d) => s + d.fee, 0);
  const columns = season === 2027 ? STATUS_ORDER.slice(0, 4) : STATUS_ORDER.slice(3);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Deals"
        subtitle="Every partnership from first call to final report. A deal covers one season and can include festival-specific packages."
        actions={<Button variant="primary" to="/deals/new"><Plus className="h-4 w-4" /> New deal</Button>}
      />

      <div className="flex flex-wrap items-center gap-3">
        <div role="tablist" aria-label="Season" className="flex rounded-md border border-line bg-surface-2 p-0.5">
          {([2027, 2026] as const).map((y) => (
            <button key={y} role="tab" type="button" aria-selected={season === y} onClick={() => setSeason(y)} className={cx("h-7 rounded-[5px] px-3 text-[12.5px] font-medium", season === y ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-line" : "text-muted hover:text-ink")}>
              {y === 2027 ? "2027 · selling" : "2026 · running"}
            </button>
          ))}
        </div>
        <div role="tablist" aria-label="View" className="ml-auto flex rounded-md border border-line bg-surface-2 p-0.5">
          {(["board", "list"] as const).map((v) => (
            <button key={v} role="tab" type="button" aria-selected={view === v} onClick={() => setView(v)} className={cx("h-7 rounded-[5px] px-3 text-[12.5px] font-medium capitalize", view === v ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-line" : "text-muted hover:text-ink")}>
              {v}
            </button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {season === 2027 ? (
          <>
            <Stat label="In the pipeline" value={fmtEur(pipeline.reduce((s, d) => s + d.fee, 0))} note={`${pipeline.length} open deals`} />
            <Stat label="Likely to close" value={fmtEur(weighted)} note="Each deal × its chance of closing" />
            <Stat label="Signed for 2027" value={fmtEur(signedTotal)} note={signed.length ? `${signed.length} deals` : "Nothing signed yet"} />
          </>
        ) : (
          <>
            <Stat label="Signed for 2026" value={fmtEur(signedTotal)} note={`${signed.length} partners`} />
            <Stat label="Collected" value={fmtEur(collected)} note={`${Math.round((collected / Math.max(1, signedTotal)) * 100)}% of signed`} tone="good" />
            <Stat label="Still to invoice" value={fmtEur(signedTotal - collected)} note="Mostly due after final reports" />
          </>
        )}
      </div>

      {view === "board" ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {columns.map((col) => {
            const cards = list.filter((d) => d.status === col);
            return (
              <section key={col} aria-label={STATUS_LABEL[col]} className="flex flex-col gap-3 rounded-2xl bg-ink/[0.035] p-3">
                <div className="flex items-baseline justify-between px-1.5 pt-1">
                  <h2 className="text-[14px] font-semibold">{STATUS_LABEL[col]}</h2>
                  <span className="text-[12.5px] text-muted">{cards.length} · {fmtEur(cards.reduce((s, d) => s + d.fee, 0))}</span>
                </div>
                {cards.length === 0 && <p className="px-1.5 pb-3 text-[13px] text-muted">Nothing here.</p>}
                {cards.map((d) => {
                  const p = partner(d.partnerId);
                  return (
                    <Link key={d.id} to={`/deals/${d.id}`}>
                      <Card className="flex flex-col gap-3 !p-4 transition-colors hover:border-accent/40">
                        <div className="flex items-center gap-2.5">
                          <BrandMark partner={p} size={30} />
                          <span className="text-[14px] font-semibold">{p.name}</span>
                        </div>
                        <span className="text-[13.5px] leading-snug">{d.title}</span>
                        <div className="flex flex-wrap gap-1.5">
                          <TierBadge tier={d.tier} />
                          {d.events === "season" ? <Pill>Season</Pill> : <FestivalTags ids={d.events} className="text-[12px] text-muted" />}
                        </div>
                        <div className="flex items-center justify-between gap-2 border-t border-ink/[0.06] pt-3 text-[13px]">
                          <span className="font-semibold whitespace-nowrap">{fmtEur(d.fee + d.inKind)}</span>
                          <span className="text-muted">{d.probability !== undefined && ["lead", "proposal", "negotiation"].includes(d.status) ? `${d.probability}% · ` : ""}{d.owner}</span>
                        </div>
                      </Card>
                    </Link>
                  );
                })}
              </section>
            );
          })}
        </div>
      ) : (
        <Card pad={false} className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-[14px]">
            <thead className="text-[12.5px] text-muted">
              <tr className="border-b border-ink/[0.07]">
                <th className="px-5 py-3 font-medium">Partner</th><th className="font-medium">Deal</th><th className="font-medium">Covers</th><th className="font-medium">Stage</th><th className="font-medium">Value</th><th className="px-5 font-medium">Owner</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-ink/[0.06]">
              {list.map((d) => {
                const p = partner(d.partnerId);
                return (
                  <tr key={d.id} className="hover:bg-surface-2">
                    <td className="px-5 py-3"><Link to={`/deals/${d.id}`} className="flex items-center gap-2.5 font-semibold"><BrandMark partner={p} size={28} />{p.name}</Link></td>
                    <td className="pr-3">{d.title}</td>
                    <td className="pr-3 text-muted">{d.events === "season" ? "Whole season" : <FestivalTags ids={d.events} />}</td>
                    <td className="pr-3"><Pill tone={d.status === "active" ? "success" : d.status === "completed" ? "neutral" : "accent"}>{STATUS_LABEL[d.status]}</Pill></td>
                    <td className="pr-3 font-semibold tabular-nums">{fmtEur(d.fee + d.inKind)}</td>
                    <td className="px-5 text-muted">{d.owner}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
      )}
    </div>
  );
}
