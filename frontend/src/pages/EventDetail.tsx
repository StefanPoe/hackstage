import { Link, useNavigate, useParams } from "react-router-dom";
import { BarChart3 } from "lucide-react";
import { useStore } from "../data/store";
import { ASSETS } from "../data/mock";
import { activeDeals, bookingOf, eventById, eventState, FESTIVAL_RATE, fmtEur, fmtRange, fmtValue, isGood, isKpi, pace, zoneById } from "../lib/kpi";
import { BrandMark, Button, Card, Empty, PacePill, PageHeader, Pill, SectionTitle, Stat } from "../components/ui";
import { TierBadge } from "../components/Tier";

export function EventDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { deals, partner, setScope } = useStore();
  const e = eventById(id ?? "");
  if (!e) return <Empty title="Festival not found" action={<Button to="/">Back to Overview</Button>} />;
  const st = eventState(e);
  const active = activeDeals(deals).filter((d) => d.events === "season" || d.events.includes(e.id));
  const specific = active.flatMap((d) => d.deliverables.filter((x) => x.scope === e.id).map((x) => ({ d, x })));
  const measured = specific.filter(({ x }) => isKpi(x.kind) && st !== "upcoming");
  const good = measured.filter(({ x }) => isGood(pace(x))).length;
  const sellable = ASSETS.filter((a) => a.kind !== "social" && a.kind !== "mc_slot" && e.zones.includes(a.zoneId));
  const free = sellable.filter((a) => !bookingOf(deals.filter((d) => d.season === 2026), a.id, e.id));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={[{ to: "/", label: "Overview" }, { label: e.name }]}
        title={<span className="flex items-center gap-3"><span className="h-8 w-2 rounded-full" style={{ background: e.color }} />{e.name}</span>}
        subtitle={`${fmtRange(e.start, e.end)} 2026 · ${e.genre} · ${e.zones.map((z) => zoneById(z)?.name).join(", ")}`}
        actions={<Button variant="primary" onClick={() => { setScope(e.id); navigate("/"); }}><BarChart3 className="h-4 w-4" /> See it in Overview</Button>}
      />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Status" value={st === "past" ? "Done" : st === "live" ? "On now" : "Coming up"} />
        <Stat label="Partners on site" value={active.length} note={`${active.filter((d) => d.events !== "season").length} only for this festival`} />
        <Stat label="Festival goals on pace" value={st === "upcoming" ? "–" : good} unit={st === "upcoming" ? undefined : `of ${measured.length}`} tone={good === measured.length ? "good" : "warn"} />
        <Stat label="Still for sale" value={free.length} unit={`of ${sellable.length}`} note={`${fmtEur(free.reduce((s, a) => s + a.rate * FESTIVAL_RATE, 0))} at festival rates`} />
      </div>

      <Card>
        <SectionTitle title="Partners at this festival" sub="Season partners are here too. Festival-only items are listed under each partner." />
        <ul className="mt-3 flex flex-col divide-y divide-ink/[0.06]">
          {active.map((d) => {
            const p = partner(d.partnerId);
            const mine = d.deliverables.filter((x) => x.scope === e.id);
            return (
              <li key={d.id} className="flex flex-col gap-2 py-4">
                <div className="flex flex-wrap items-center gap-3">
                  <BrandMark partner={p} size={34} />
                  <Link to={`/partners/${p.id}`} className="text-[15px] font-semibold hover:text-accent">{p.name}</Link>
                  <TierBadge tier={d.tier} />
                  {d.events === "season" && <Pill tone="hl">Season partner</Pill>}
                </div>
                {mine.length > 0 && (
                  <ul className="ml-[46px] flex flex-col gap-1.5">
                    {mine.map((x) => (
                      <li key={x.id} className="flex flex-wrap items-center gap-3 text-[13.5px]">
                        <span className="min-w-[200px] flex-1">{x.label}</span>
                        <span className="text-muted tabular-nums">{fmtValue(x.current, x.unit)} of {fmtValue(x.target, x.unit)}</span>
                        {isKpi(x.kind) && <PacePill status={pace(x)} />}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
      </Card>

      <Card>
        <SectionTitle title="Inventory at this festival" sub="Stands, screens and banners in the festival’s areas." />
        <ul className="mt-3 grid grid-cols-1 gap-2 md:grid-cols-2">
          {sellable.map((a) => {
            const b = bookingOf(deals.filter((d) => d.season === 2026), a.id, e.id);
            return (
              <li key={a.id} className="flex items-center gap-3 rounded-xl border border-ink/[0.07] p-3">
                <div className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[14px] font-semibold">{a.name}</span>
                  <span className="truncate text-[12.5px] text-muted">{a.detail}</span>
                </div>
                {b ? <span className="flex items-center gap-2 text-[12.5px]"><BrandMark partner={partner(b.partnerId)} size={22} />{partner(b.partnerId).name}</span> : <Pill tone="success">Available</Pill>}
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
