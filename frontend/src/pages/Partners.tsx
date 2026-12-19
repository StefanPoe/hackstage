import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Plus } from "lucide-react";
import { measured, publicDemo } from "../data/backend";
import { useStore } from "../data/store";
import type { Tier } from "../data/types";
import { livePace, dealHealth, fmtEur, fmtNum, PACE_LABEL } from "../lib/kpi";
import { BrandMark, Button, Card, cx, Empty, FestivalTags, inputCls, Modal, Field, PacePill, PageHeader, Pill, Tabs } from "../components/ui";
import { TIER_LABEL, TIER_ROLE, TIERS, TierBadge, TierDot } from "../components/Tier";

export { TIER_LABEL };

type TierTab = "all" | Tier | "none";

const rank = (t: Tier | null) => (t ? TIERS.indexOf(t) : TIERS.length);

export function Partners() {
  const { partners, deals, live, demo, saving, createPartner } = useStore();
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [category, setCategory] = useState("");
  async function add() {
    if (!name.trim() || !await createPartner(name.trim(), category.trim())) return;
    setName("");
    setCategory("");
    setQ("");
    setTab("all");
    setAdding(false);
  }
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<TierTab>("all");
  const navigate = useNavigate();

  const rows = useMemo(
    () =>
      partners.map((p) => {
        const d26 = deals.find((d) => d.partnerId === p.id && d.season === 2026 && (d.status === "active" || d.status === "completed")) ?? (!demo ? deals.find(d => d.partnerId === p.id) : undefined);
        const d27 = deals.find((d) => d.partnerId === p.id && d.season === 2027);
        return { p, d26, d27, tier: (d26 ?? d27)?.tier ?? null };
      }),
    [partners, deals, demo],
  );
  const list = useMemo(() => {
    return rows
      .filter(({ tier }) => tab === "all" || (tab === "none" ? !tier : tier === tab))
      .filter(({ p }) => p.name.toLowerCase().includes(q.toLowerCase()) || p.category.toLowerCase().includes(q.toLowerCase()))
      .sort((a, b) => rank(a.tier) - rank(b.tier) || (b.d26?.fee ?? 0) - (a.d26?.fee ?? 0));
  }, [rows, q, tab]);
  const count = (t: TierTab) => rows.filter(({ tier }) => (t === "all" ? true : t === "none" ? !tier : tier === t)).length;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Partners"
        subtitle="Every brand NIBIRU works with."
        actions={<>
          {!publicDemo && <Button onClick={() => setAdding(true)}>New partner</Button>}
          <Button variant="primary" to="/deals/new"><Plus className="h-4 w-4" /> New deal</Button>
        </>}
      />
      <Modal title="New partner" open={adding} onClose={() => setAdding(false)}
        footer={<Button variant="primary" onClick={add} disabled={saving || !name.trim()}>Create partner</Button>}>
        <div className="flex flex-col gap-4">
          <Field label="Partner name">{id => <input id={id} className={inputCls} value={name} onChange={e => setName(e.target.value)} maxLength={120} />}</Field>
          <Field label="Category">{id => <input id={id} className={inputCls} value={category} onChange={e => setCategory(e.target.value)} />}</Field>
        </div>
      </Modal>

      <Tabs<TierTab>
        label="Partner tiers"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "all", label: <>All <span className="font-mono text-[11.5px] text-muted tabular-nums">{count("all")}</span></> },
          ...TIERS.map((t) => ({ id: t, label: <span className="inline-flex items-center gap-1.5"><TierDot tier={t} /> {TIER_LABEL[t]} <span className="font-mono text-[11.5px] text-muted tabular-nums">{count(t)}</span></span> })),
          ...(count("none") ? [{ id: "none" as const, label: <>No deal <span className="font-mono text-[11.5px] text-muted tabular-nums">{count("none")}</span></> }] : []),
        ]}
      />
      {tab !== "all" && tab !== "none" && <p className="-mt-3 text-[13px] text-muted">{TIER_ROLE[tab]}.</p>}

      <div className="flex flex-wrap items-center gap-3">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name or category" aria-label="Filter partners" className={cx(inputCls, "h-8 max-w-[280px]")} />
        <span className="font-mono text-[12px] text-muted">{list.length} partners</span>
      </div>

      {list.length === 0 ? (
        <Empty title="No partners here" action={<Button variant="primary" to="/deals/new">New deal</Button>}>Try another search, or start a deal with a new brand.</Empty>
      ) : (
        <Card pad={false} className="overflow-x-auto">
          <table className="w-full min-w-[740px] border-separate border-spacing-0 text-left text-[13px]">
            <thead>
              <tr className="text-[12px] text-muted [&>th]:border-b [&>th]:border-line [&>th]:bg-surface-2/60 [&>th]:px-2.5 [&>th]:py-2 [&>th]:font-normal">
                <th className="pl-4">Partner</th>
                <th>Tier</th>
                <th>Where</th>
                <th>Exclusivity</th>
                <th className="text-right">Deal value</th>
                <th className="text-right">Goals on pace</th>
                <th className="text-right">Stand visitors</th>
                <th className="pr-4">Status</th>
              </tr>
            </thead>
            <tbody>
              {list.map(({ p, d26, d27 }) => {
                const h = d26 ? dealHealth(d26) : null;
                const brand = live.snapshot?.brands.find(b => b.id === p.id);
                const stand = brand ? measured(brand, "stand_visitors") : d26?.deliverables.filter((x) => x.kind === "stand_visitors").reduce((s, x) => s + x.current, 0) ?? 0;
                const evs = d26 && d26.events !== "season" ? <FestivalTags ids={d26.events} /> : d26 ? "Whole season" : null;
                return (
                  <tr
                    key={p.id}
                    onClick={() => navigate(`/partners/${p.id}`)}
                    className="cursor-pointer transition-colors hover:bg-surface-2/70 [&>td]:border-b [&>td]:border-line [&>td]:px-2.5 [&>td]:py-2.5 last:[&>td]:border-0"
                  >
                    <td className="pl-4">
                      <Link to={`/partners/${p.id}`} onClick={(e) => e.stopPropagation()} className="flex items-center gap-3">
                        <BrandMark partner={p} size={28} />
                        <span className="flex min-w-0 flex-col leading-tight">
                          <span className="truncate font-medium">{p.name}</span>
                          <span className="truncate text-[12px] text-muted">{p.category}</span>
                        </span>
                      </Link>
                    </td>
                    {d26 ? (
                      <>
                        <td>{brand && !brand.nibiru && !TIERS.some(t => t === brand.tier.toLowerCase())
                          ? <Pill>{brand.tier}</Pill> : <TierBadge tier={d26.tier} />}</td>
                        <td className="max-w-[180px] text-muted">{evs}</td>
                        <td className="text-muted">{d26.exclusivity ?? <span className="text-muted/50">—</span>}</td>
                        <td className="text-right font-mono text-[12.5px] tabular-nums">{brand && !brand.nibiru ? "—" : fmtEur(d26.fee + d26.inKind)}</td>
                        <td className="text-right font-mono text-[12.5px] tabular-nums">{h?.total ? <>{h.good}<span className="text-muted">/{h.total}</span></> : "—"}</td>
                        <td className="text-right font-mono text-[12.5px] tabular-nums">{fmtNum(stand)}</td>
                      </>
                    ) : (
                      brand ? <><td colSpan={5} className="text-muted">No deal</td><td className="text-right">{fmtNum(stand)}</td></> : <td colSpan={6} className="text-muted">{d27 && <TierBadge tier={d27.tier} className="mr-2" />}{d27 ? `${d27.title}, ${fmtEur(d27.fee)}` : "No deal yet. Start one from the partner page."}</td>
                    )}
                    <td className="pr-4">
                      {brand ? <PacePill status={livePace[brand.health]} /> : h && h.total > 0 ? <PacePill status={h.status} label={d26?.status === "completed" ? "Completed" : PACE_LABEL[h.status]} /> : d27 ? <Pill tone="accent">2027 {d27.status}</Pill> : <Pill>No deal</Pill>}
                    </td>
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
