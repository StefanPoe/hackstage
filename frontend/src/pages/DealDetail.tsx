import { useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { Check, FileUp, Pencil } from "lucide-react";
import { useStore } from "../data/store";
import { assetById, eventById, FESTIVAL_RATE, fmtDate, fmtEur, fmtEurFull, fmtValue, isKpi, MEASURE_LABEL, pace, pct, elapsed, vsRateCard, zoneById } from "../lib/kpi";
import { BrandMark, Button, Card, cx, Empty, PaceBar, PacePill, PageHeader, Pill, SectionTitle, Tabs } from "../components/ui";
import { STATUS_LABEL, STATUS_ORDER } from "./Deals";
import { TIER_LABEL, TIER_ROLE, TierDot, tierOptions } from "../components/Tier";
import { Select } from "../components/Select";
import type { Tier } from "../data/types";

type Tab = "deliverables" | "payments" | "documents" | "activity" | "terms";

export function DealDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { deal: getDeal, partner, setDealStatus, setDealTier, markPaid, notify, demo, deleteDeal, saving } = useStore();
  const deal = getDeal(id ?? "");
  const [tab, setTab] = useState<Tab>("deliverables");
  if (!deal) return <Empty title="Deal not found" action={<Button to="/deals">Back to deals</Button>} />;
  const p = partner(deal.partnerId);
  const idx = STATUS_ORDER.indexOf(deal.status);
  const next = idx >= 0 && idx < STATUS_ORDER.length - 1 ? STATUS_ORDER[idx + 1] : null;
  const groups = [
    { key: "season", label: "Whole season" },
    ...[...new Set(deal.deliverables.map((x) => x.scope).filter((s) => s !== "season"))].map((s) => ({ key: s, label: eventById(s)!.name })),
  ].filter((g) => deal.deliverables.some((x) => x.scope === g.key));
  const paid = deal.payments.filter((x) => x.paid).reduce((s, x) => s + x.amount, 0);
  const rateValue = deal.deliverables.reduce((s, x) => s + (assetById(x.assetId)?.rate ?? 0) * (x.scope === "season" ? 1 : FESTIVAL_RATE), 0);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[{ to: "/deals", label: "Deals" }, { label: `${p.name} ${deal.season}` }]}
        title={<span className="flex items-center gap-4"><BrandMark partner={p} size={52} /> {deal.title}</span>}
        subtitle={`${p.name} · ${TIER_LABEL[deal.tier]} tier · ${deal.events === "season" ? "whole season" : deal.events.map((e) => eventById(e)?.short).join(", ")} ${deal.season}`}
        actions={
          <>
            <Button to={`/deals/new?deal=${deal.id}`}><Pencil className="h-4 w-4" /> Edit deal</Button>
            {!demo && <Button variant="danger" disabled={saving} onClick={async () => {
              if (window.confirm("Delete this deal and its goals? The partner will be kept.") && await deleteDeal(deal)) navigate("/partners/" + p.id);
            }}>Delete deal</Button>}
            {next && (
              <Button variant="primary" onClick={() => { setDealStatus(deal.id, next, `Moved to “${STATUS_LABEL[next]}”.`); }}>
                Move to “{STATUS_LABEL[next]}”
              </Button>
            )}
          </>
        }
      />

      <Card className="!py-3">
        <ol className="flex flex-wrap items-center gap-2" aria-label="Deal stage">
          {STATUS_ORDER.map((s, i) => {
            const done = i < idx;
            const cur = i === idx;
            return (
              <li key={s} className="flex items-center gap-2">
                <span className={cx("inline-flex h-7 items-center gap-1.5 rounded-md border px-2.5 text-[12.5px] font-medium", cur ? "border-ink bg-ink text-bg" : done ? "border-line bg-surface text-ink [&_svg]:text-success" : "border-dashed border-line text-muted")}>
                  {done && <Check className="h-3.5 w-3.5" />} {STATUS_LABEL[s]}
                </span>
                {i < STATUS_ORDER.length - 1 && <span className="h-px w-4 bg-ink/15" aria-hidden="true" />}
              </li>
            );
          })}
          {deal.status !== "completed" && deal.status !== "lost" && (
            <li className="ml-auto">
              <button type="button" onClick={() => { setDealStatus(deal.id, "lost", "Marked as lost."); }} className="text-[13px] font-semibold text-muted hover:text-danger">
                Mark as lost
              </button>
            </li>
          )}
        </ol>
      </Card>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Card className="flex flex-col gap-1 !p-4">
          <span id="deal-tier" className="text-[12.5px] text-muted">Tier</span>
          <Select size="sm" ariaLabelledBy="deal-tier" value={deal.tier} onChange={(v) => { setDealTier(deal.id, v as Tier); }} options={tierOptions().map((o) => ({ ...o, icon: <TierDot tier={o.value as Tier} /> }))} />
          <span className="text-[12.5px] text-muted">{TIER_ROLE[deal.tier].split(",")[0]} · admin can change</span>
        </Card>
        {[
          ["Fee", fmtEurFull(deal.fee), deal.inKind ? `+ ${fmtEurFull(deal.inKind)} in kind` : "Cash"],
          ["Rate-card value", fmtEur(rateValue), rateValue > 0 ? vsRateCard(deal.fee, rateValue) : "Add items to see it"],
          ["Exclusivity", deal.exclusivity ?? "None", deal.exclusivity ? "No competitor in this category" : "Competitors allowed"],
          ["Owner", deal.owner, deal.probability !== undefined && idx < 3 ? `${deal.probability}% chance of closing` : `Since ${fmtDate(deal.activity.at(-1)?.at ?? "2026-04-01")}`],
        ].map(([l, v, n]) => (
          <Card key={l} className="flex flex-col gap-1 !p-4">
            <span className="text-[12.5px] text-muted">{l}</span>
            <span className="text-[18px] font-bold">{v}</span>
            <span className="text-[12.5px] text-muted">{n}</span>
          </Card>
        ))}
      </div>

      <Tabs<Tab>
        label="Deal sections"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "deliverables", label: `What they get (${deal.deliverables.length})` },
          { id: "payments", label: "Payments" },
          { id: "documents", label: "Documents" },
          { id: "terms", label: "Terms" },
          { id: "activity", label: "Activity" },
        ]}
      />

      {tab === "deliverables" &&
        (deal.deliverables.length === 0 ? (
          <Empty title="No package yet" action={<Button variant="primary" to={`/deals/new?deal=${deal.id}`}>Build the package</Button>}>
            Pick a package template or add stands, screens, mentions and posts one by one.
          </Empty>
        ) : (
          <div className="flex flex-col gap-5">
            {groups.map((g) => (
              <Card key={g.key}>
                <SectionTitle title={g.label} sub={g.key === "season" ? "Runs every day of the season" : `${fmtDate(eventById(g.key)!.start)} – ${fmtDate(eventById(g.key)!.end)}`} />
                <ul className="mt-3 flex flex-col divide-y divide-ink/[0.06]">
                  {deal.deliverables.filter((x) => x.scope === g.key).map((x) => {
                    const a = assetById(x.assetId);
                    const live = deal.status === "active" || deal.status === "completed";
                    const s = pace(x);
                    return (
                      <li key={x.id} className="grid grid-cols-1 gap-2 py-3.5 md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_auto] md:items-center md:gap-5">
                        <div className="flex flex-col">
                          <span className="text-[14.5px] font-semibold">{x.label}</span>
                          <span className="text-[12.5px] text-muted">{a?.name} · {zoneById(a?.zoneId)?.name} · {MEASURE_LABEL[x.measuredBy]}</span>
                        </div>
                        {live && isKpi(x.kind) ? (
                          <div className="flex items-center gap-3">
                            <div className="flex-1"><PaceBar value={pct(x.current, x.target)} status={s} marker={elapsed(x.scope) * 100} label={x.label} /></div>
                            <span className="shrink-0 text-[13px] tabular-nums"><b>{fmtValue(x.current, x.unit)}</b> <span className="text-muted">of {fmtValue(x.target, x.unit)}</span></span>
                          </div>
                        ) : (
                          <span className="text-[13.5px] text-muted">Target: {fmtValue(x.target, x.unit)} {x.unit !== "s" && x.unit !== "in place" ? x.unit : ""}</span>
                        )}
                        {live ? <PacePill status={s} /> : <Pill>Planned</Pill>}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            ))}
          </div>
        ))}

      {tab === "payments" && (
        <Card>
          <SectionTitle title="Payment schedule" sub={`${fmtEurFull(paid)} of ${fmtEurFull(deal.fee)} received`} />
          <div className="mt-4"><PaceBar value={pct(paid, deal.fee)} label="Paid" /></div>
          <ul className="mt-4 flex flex-col divide-y divide-ink/[0.06]">
            {deal.payments.length === 0 && <li className="py-4 text-[14px] text-muted">Set up when the deal is signed.</li>}
            {deal.payments.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center gap-3 py-3.5">
                <div className="flex flex-1 flex-col">
                  <span className="text-[14.5px] font-semibold">{x.label}</span>
                  <span className="text-[12.5px] text-muted">Due {fmtDate(x.due)} {x.due.slice(0, 4)}</span>
                </div>
                <span className="text-[15px] font-semibold tabular-nums">{fmtEurFull(x.amount)}</span>
                {x.paid ? <Pill tone="success">Received</Pill> : <Button size="sm" onClick={() => { markPaid(deal.id, x.id); }}>Mark received</Button>}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {tab === "documents" && (
        <Card>
          <SectionTitle title="Documents" action={<Button size="sm" onClick={() => notify("Upload is not part of the prototype")}><FileUp className="h-4 w-4" /> Upload</Button>} />
          <ul className="mt-3 flex flex-col divide-y divide-ink/[0.06]">
            {deal.documents.length === 0 && <li className="py-4 text-[14px] text-muted">No documents yet. Add the signed agreement and the brand guidelines.</li>}
            {deal.documents.map((d) => (
              <li key={d.name} className="flex items-center justify-between gap-3 py-3 text-[14px]">
                <span className="font-semibold">{d.name}</span>
                <span className="text-muted">{d.size} · {fmtDate(d.at)}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {tab === "terms" && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <Card className="flex flex-col gap-2">
            <SectionTitle title="If a goal is missed" />
            <p className="text-[14.5px] leading-relaxed">{deal.makeGood || "Not agreed yet."}</p>
          </Card>
          <Card className="flex flex-col gap-2">
            <SectionTitle title="Category exclusivity" />
            <p className="text-[14.5px] leading-relaxed">
              {deal.exclusivity ? `No other ${deal.exclusivity.toLowerCase()} brand can be a partner, sell, or show its logo at ${deal.events === "season" ? "NIBIRU this season" : "these festivals"}.` : "No exclusivity in this deal."}
            </p>
          </Card>
        </div>
      )}

      {tab === "activity" && (
        <Card>
          <ol className="flex flex-col gap-4">
            {deal.activity.length === 0 && <li className="text-[14px] text-muted">No activity yet.</li>}
            {deal.activity.map((a, i) => (
              <li key={i} className="flex gap-4">
                <span className="w-16 shrink-0 text-[13px] text-muted">{fmtDate(a.at)}</span>
                <span className="text-[14px]"><b>{a.who}</b> {a.text}</span>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  );
}
