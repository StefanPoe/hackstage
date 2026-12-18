import { useState } from "react";
import { ArrowLeftRight } from "lucide-react";
import { EVENTS } from "../data/mock";
import { FESTIVAL_YEARS, fy, METRICS, type FestivalYear, type Year } from "../data/compare";
import { eventById, fmtEur, fmtNum, fmtValue } from "../lib/kpi";
import { Card, cx, PageHeader, SectionTitle, Stat, Tabs } from "../components/ui";
import { Select } from "../components/Select";

type Mode = "festivals" | "years";
type Metric = (typeof METRICS)[number];

function fmtMetric(v: number, m: Metric) {
  if (m.unit === "eur") return fmtEur(v);
  if (m.unit === "%") return `${Math.round(v)}%`;
  if (m.unit === "s") return fmtValue(v, "s");
  return fmtNum(v);
}

/** "+12%" / "−8%" with its colour; "same" when within 0.5%. */
function Delta({ a, b, className }: { a: number; b: number; className?: string }) {
  if (!a) return <span className={cx("text-muted", className)}>–</span>;
  const d = ((b - a) / a) * 100;
  if (Math.abs(d) < 0.5) return <span className={cx("text-muted", className)}>same</span>;
  return <span className={cx("font-mono tabular-nums", d > 0 ? "text-success" : "text-danger", className)}>{d > 0 ? "+" : "−"}{Math.abs(d).toFixed(0)}%</span>;
}

export function Compare() {
  const [mode, setMode] = useState<Mode>("festivals");
  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Compare" subtitle="Put two festivals side by side, or see how this season is going against last year." />
      <Tabs<Mode> label="What to compare" value={mode} onChange={setMode} tabs={[{ id: "festivals", label: "Festival vs festival" }, { id: "years", label: "2025 vs 2026" }]} />
      {mode === "festivals" ? <Festivals /> : <Years />}
    </div>
  );
}

const key = (x: FestivalYear) => `${x.eventId}:${x.year}`;
const options = FESTIVAL_YEARS.filter((x) => x.done)
  .sort((a, b) => b.year - a.year)
  .map((x) => ({ value: key(x), label: `${eventById(x.eventId)!.short} ${x.year}`, dot: eventById(x.eventId)!.color }));
const parse = (k: string) => { const [id, y] = k.split(":"); return fy(id, Number(y) as Year); };

function Festivals() {
  const [a, setA] = useState("bp:2026");
  const [b, setB] = useState("galaxia:2026");
  const [perDay, setPerDay] = useState(true);
  const A = parse(a);
  const B = parse(b);
  const val = (x: FestivalYear, m: Metric) => (perDay && m.perDay ? (x[m.key] as number) / x.days : (x[m.key] as number));
  const nameA = `${eventById(A.eventId)!.short} ${A.year}`;
  const nameB = `${eventById(B.eventId)!.short} ${B.year}`;
  // Each festival keeps its own colour. Same festival on both sides: the older year is the lighter shade.
  const same = A.eventId === B.eventId;
  const colA = eventById(A.eventId)!.color;
  const colB = eventById(B.eventId)!.color;
  const opA = same && A.year < B.year ? 0.4 : 1;
  const opB = same && B.year < A.year ? 0.4 : 1;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-[12.5px] text-muted">
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: colA, opacity: opA }} aria-hidden="true" /> First</span>
          <span className="w-[220px]"><Select ariaLabel="First festival" value={a} onChange={setA} options={options} /></span>
        </label>
        <button type="button" aria-label="Swap the two festivals" onClick={() => { setA(b); setB(a); }} className="mb-0.5 grid h-8 w-8 place-items-center rounded-md border border-line bg-surface text-muted transition-colors hover:text-ink">
          <ArrowLeftRight className="h-4 w-4" />
        </button>
        <label className="flex flex-col gap-1 text-[12.5px] text-muted">
          <span className="flex items-center gap-1.5"><span className="h-2 w-2 rounded-sm" style={{ background: colB, opacity: opB }} aria-hidden="true" /> Second</span>
          <span className="w-[220px]"><Select ariaLabel="Second festival" value={b} onChange={setB} options={options} /></span>
        </label>
        <button
          type="button"
          role="switch"
          aria-checked={perDay}
          onClick={() => setPerDay((v) => !v)}
          className="mb-1 ml-auto flex items-center gap-2 text-[13px]"
        >
          <span className={cx("relative h-5 w-9 shrink-0 rounded-full transition-colors", perDay ? "bg-ink" : "bg-ink/15")}>
            <span className={cx("absolute top-0.5 left-0.5 h-4 w-4 rounded-full bg-bg shadow transition-transform duration-150", perDay && "translate-x-4")} />
          </span>
          Per festival day
        </button>
      </div>
      <p className="-mt-1 text-[12.5px] text-muted">
        {nameA} ran {A.days} days, {nameB} ran {B.days}. {perDay ? "Counts are shown per day so festivals of different lengths compare fairly." : "Counts are totals for each festival."}
      </p>

      <Card pad={false}>
        <ul className="flex flex-col">
          {METRICS.map((m) => {
            const va = val(A, m);
            const vb = val(B, m);
            const max = Math.max(va, vb, 1);
            return (
              <li key={m.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 border-b border-line px-4 py-3 last:border-0 sm:grid-cols-[180px_minmax(0,1fr)_64px] sm:px-5">
                <span className="text-[13px] font-medium">{m.label}{perDay && m.perDay && <span className="font-normal text-muted"> / day</span>}</span>
                <Delta a={va} b={vb} className="text-right text-[12.5px] sm:order-last" />
                <span className="col-span-2 flex flex-col gap-1.5 sm:col-span-1">
                  {([[va, colA, opA, nameA], [vb, colB, opB, nameB]] as const).map(([v, c, o, n], i) => (
                    <span key={i} className="flex items-center gap-2">
                      <span className="h-2 flex-1 overflow-hidden rounded-full bg-ink/[0.06]">
                        <span className="anim-bar block h-full rounded-full" title={n} style={{ width: `${(v / max) * 100}%`, background: c, opacity: o }} />
                      </span>
                      <span className="w-[92px] text-right font-mono text-[12px] tabular-nums">{fmtMetric(v, m)}</span>
                    </span>
                  ))}
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
      <p className="text-[12px] text-muted">Change is the second festival against the first. Prototype numbers.</p>
    </div>
  );
}

function Years() {
  const [metric, setMetric] = useState<string>("visitors");
  const m = METRICS.find((x) => x.key === metric)!;
  const done = EVENTS.filter((e) => fy(e.id, 2026).done);
  const sum = (year: Year, k: keyof FestivalYear) => done.reduce((s, e) => s + (fy(e.id, year)[k] as number), 0);
  const max = Math.max(...EVENTS.flatMap((e) => [fy(e.id, 2025)[m.key] as number, fy(e.id, 2026)[m.key] as number]));
  const cards: { k: keyof FestivalYear; label: string; fmt: (n: number) => string }[] = [
    { k: "visitors", label: "Festival visitors", fmt: fmtNum },
    { k: "standVisitors", label: "Stand visitors", fmt: fmtNum },
    { k: "posts", label: "Tagged posts", fmt: fmtNum },
    { k: "revenue", label: "Sponsorship revenue", fmt: fmtEur },
  ];

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-col gap-3">
        <SectionTitle title="Season so far" sub={`The ${done.length} festivals already held in 2026 (${done.map((e) => e.short).join(", ")}), against the same festivals in 2025.`} />
        <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
          {cards.map((c) => {
            const a = sum(2025, c.k);
            const b = sum(2026, c.k);
            return <Stat key={c.k} label={c.label} value={c.fmt(b)} note={<><Delta a={a} b={b} /> <span className="text-muted">vs {c.fmt(a)} in 2025</span></>} />;
          })}
        </div>
      </div>

      <Card className="flex flex-col gap-4">
        <SectionTitle
          title="Festival by festival"
          sub="Each festival in its own colour: the light bar is 2025, the solid bar is 2026. Festivals still to come this year show 2025 only."
          action={<span className="w-[220px]"><Select size="sm" ariaLabel="Number to compare" value={metric} onChange={setMetric} options={METRICS.map((x) => ({ value: x.key, label: x.label }))} /></span>}
        />
        <ul className="flex flex-col gap-3">
          {EVENTS.map((e) => {
            const a = fy(e.id, 2025);
            const b = fy(e.id, 2026);
            const va = a[m.key] as number;
            const vb = b[m.key] as number;
            return (
              <li key={e.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1.5 sm:grid-cols-[150px_minmax(0,1fr)_64px]">
                <span className="flex items-center gap-2 text-[13px] font-medium"><span className="h-2 w-2 rounded-full" style={{ background: e.color }} aria-hidden="true" />{e.short}</span>
                <span className="text-right text-[12.5px] sm:order-last">{b.done ? <Delta a={va} b={vb} /> : <span className="text-muted">upcoming</span>}</span>
                <span className="col-span-2 flex flex-col gap-1 sm:col-span-1">
                  <span className="flex items-center gap-2">
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-ink/[0.06]"><span className="anim-bar block h-full rounded-full" style={{ width: `${(va / max) * 100}%`, background: e.color, opacity: 0.4 }} /></span>
                    <span className="w-[92px] text-right font-mono text-[12px] text-muted tabular-nums">{fmtMetric(va, m)}</span>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="h-2 flex-1 overflow-hidden rounded-full bg-ink/[0.06]">{b.done && <span className="anim-bar block h-full rounded-full" style={{ width: `${(vb / max) * 100}%`, background: e.color }} />}</span>
                    <span className="w-[92px] text-right font-mono text-[12px] tabular-nums">{b.done ? fmtMetric(vb, m) : "–"}</span>
                  </span>
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
      <p className="text-[12px] text-muted">Prototype numbers. In the product, 2025 comes from last season's saved reports.</p>
    </div>
  );
}
