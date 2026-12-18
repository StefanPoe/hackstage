import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, ArrowRight, Check, ChevronsRight, ClipboardList, FileText, Plus, Trash2, X } from "lucide-react";
import { useStore } from "../data/store";
import { ASSETS, EVENTS, PACKAGES, TEAM } from "../data/mock";
import type { Deal, Deliverable, DeliverableKind, Id, PackageTemplate, Partner, Tier } from "../data/types";
import { assetById, bookingOf, eventById, FESTIVAL_RATE, fmtEur, fmtEurFull, fmtRange, fmtValue, KIND_LABEL, MEASURE_LABEL, vsRateCard, zoneById } from "../lib/kpi";
import { BrandMark, Button, Card, cx, FestivalTags, Field, inputCls, PageHeader, Pill, SectionTitle } from "../components/ui";
import { TIER_LABEL, TierBadge, TierDot, tierOptions } from "../components/Tier";
import { DealStart, type ContractResult } from "./DealStart";
import { fromShown, getPrefs, toShown } from "../lib/prefs";
import { Select } from "../components/Select";

const STEPS = ["How to start", "Partner", "What they get", "Money & terms", "Review"];

const KIND_DEFAULTS: Record<DeliverableKind, { unit: string; measuredBy: Deliverable["measuredBy"]; assetKinds: string[]; target: number }> = {
  stand_visitors: { unit: "people", measuredBy: "camera", assetKinds: ["stand"], target: 10000 },
  logo_screentime: { unit: "s", measuredBy: "camera", assetKinds: ["led_screen", "banner"], target: 3600 },
  shoutouts: { unit: "mentions", measuredBy: "audio", assetKinds: ["mc_slot"], target: 30 },
  social_mentions: { unit: "posts", measuredBy: "social_scan", assetKinds: ["social"], target: 10 },
  naming_rights: { unit: "in place", measuredBy: "manual", assetKinds: ["naming"], target: 1 },
  pouring_rights: { unit: "in place", measuredBy: "manual", assetKinds: ["pouring"], target: 1 },
  hospitality: { unit: "tables", measuredBy: "manual", assetKinds: ["hospitality"], target: 10 },
  sampling: { unit: "units", measuredBy: "manual", assetKinds: ["pouring"], target: 20000 },
};

const SCHEDULES = {
  "30-40-30": [0.3, 0.4, 0.3],
  "50-50": [0.5, 0.5],
  single: [1],
} as const;

const MAKE_GOODS = [
  "Extra exposure at the next festival until the target is met.",
  "Credit on the final invoice, in proportion to the shortfall.",
  "Extra MC mentions and LED rotations until the target is met.",
  "No make-good: targets are estimates.",
];

/** True on screens where the desktop sidebar is shown (lg and up). */
function useWide() {
  const q = "(min-width: 1024px)";
  const [wide, setWide] = useState(() => window.matchMedia(q).matches);
  useEffect(() => {
    const m = window.matchMedia(q);
    const on = () => setWide(m.matches);
    m.addEventListener("change", on);
    return () => m.removeEventListener("change", on);
  }, []);
  return wide;
}

let seq = 0;
const newId = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export function DealWizard() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { partners, deals, saveDeal, saving, notify, sidebarCollapsed } = useStore();
  const wide = useWide();
  const [cartOpen, setCartOpen] = useState(true);
  const editing = deals.find((d) => d.id === params.get("deal"));

  const [step, setStep] = useState(editing ? 1 : 0);
  const [partnerId, setPartnerId] = useState<Id>(editing?.partnerId ?? params.get("partner") ?? "");
  const [newBrand, setNewBrand] = useState({ name: "", category: "" });
  const [season, setSeason] = useState<number>(editing?.season ?? 2027);
  const [tier, setTier] = useState<Tier>(editing?.tier ?? "gold");
  const [coverage, setCoverage] = useState<"season" | "events">(editing && editing.events !== "season" ? "events" : "season");
  const [events, setEvents] = useState<Id[]>(editing && editing.events !== "season" ? editing.events : []);
  const [exclusive, setExclusive] = useState<string>(editing?.exclusivity ?? "");
  const [items, setItems] = useState<Deliverable[]>(editing?.deliverables ?? []);
  const [fee, setFee] = useState<number>(editing?.fee ?? 0);
  const [inKind, setInKind] = useState<number>(editing?.inKind ?? 0);
  const [schedule, setSchedule] = useState<keyof typeof SCHEDULES>(
    editing?.payments.length === 1 ? "single" : editing?.payments.length === 2 ? "50-50" : "30-40-30",
  );
  const [makeGood, setMakeGood] = useState(editing?.makeGood || MAKE_GOODS[0]);
  const [owner, setOwner] = useState(editing?.owner ?? TEAM[0].name);
  const [title, setTitle] = useState(editing?.title ?? "");
  // How the deal was started: from an uploaded contract, a preset, or by hand.
  const [origin, setOrigin] = useState<"contract" | "preset" | "custom" | null>(editing ? "custom" : null);
  const [presetId, setPresetId] = useState<string | null>(null);
  const [contract, setContract] = useState<ContractResult | null>(null);
  const [checks, setChecks] = useState<Record<string, string>>({});
  const [contact, setContact] = useState<Partner["contact"] | null>(null);
  const [itemsTouched, setItemsTouched] = useState(!!editing);
  const [feeTouched, setFeeTouched] = useState(!!editing);

  const partner = partners.find((p) => p.id === partnerId);
  const otherDeals = deals.filter((d) => d.id !== editing?.id && d.season === season);
  const exclusivityClash = exclusive.trim()
    ? otherDeals.find((d) => d.exclusivity && d.exclusivity.toLowerCase() === exclusive.trim().toLowerCase() && d.status !== "lost")
    : undefined;

  function fillFromPreset(pk: PackageTemplate, cov: "season" | "events", evs: Id[], withFee: boolean) {
    const scopes: ("season" | Id)[] = cov === "season" ? ["season"] : evs;
    setItems(scopes.flatMap((sc) => pk.items.map((it) => ({ ...it, id: newId("i"), scope: sc, current: 0 }))));
    if (withFee) setFee(pk.tier === "silver" ? pk.fromPrice * Math.max(1, evs.length) : pk.fromPrice);
  }

  function choosePreset(pk: PackageTemplate) {
    const cov = pk.tier === "silver" ? "events" : "season";
    setOrigin("preset");
    setPresetId(pk.id);
    setContract(null);
    setChecks({});
    setContact(null);
    setTier(pk.tier);
    setCoverage(cov);
    setItemsTouched(false);
    setFeeTouched(false);
    setSchedule(pk.tier === "silver" ? "50-50" : pk.tier === "bronze" ? "single" : "30-40-30");
    setInKind(pk.tier === "bronze" ? Math.round(pk.fromPrice * 0.5) : 0);
    setMakeGood(MAKE_GOODS[0]);
    setTitle("");
    fillFromPreset(pk, cov, events, true);
    setStep(1);
  }

  function chooseCustom() {
    setOrigin("custom");
    setPresetId(null);
    setContract(null);
    setChecks({});
    setContact(null);
    setItems([]);
    setItemsTouched(true);
    setFee(0);
    setFeeTouched(false);
    setInKind(0);
    setTitle("");
    setStep(1);
  }

  const applyContract = useCallback(
    (r: ContractResult) => {
      const known = partners.find((p) => p.name.toLowerCase() === r.brand.name.toLowerCase());
      setOrigin("contract");
      setPresetId(null);
      setContract(r);
      setPartnerId(known?.id ?? "");
      setNewBrand(known ? { name: "", category: "" } : r.brand);
      setContact(r.contact);
      setSeason(r.season);
      setTier(r.tier);
      setCoverage("events");
      setEvents(r.events);
      setExclusive(r.exclusivity);
      const next: Deliverable[] = [];
      const found: Record<string, string> = {};
      for (const { check, ...it } of r.items) {
        const id = newId("i");
        next.push({ ...it, id, current: 0 });
        if (check) found[id] = check;
      }
      setItems(next);
      setChecks(found);
      setItemsTouched(true);
      setFee(r.fee);
      setFeeTouched(true);
      setInKind(r.inKind);
      setSchedule(r.schedule);
      setMakeGood(r.makeGood);
      setTitle(r.title);
    },
    [partners],
  );

  // A preset follows the festivals you pick, until you edit its items or fee by hand.
  const eventsKey = events.join(",");
  useEffect(() => {
    if (origin !== "preset" || itemsTouched) return;
    const pk = PACKAGES.find((p) => p.id === presetId);
    if (pk) fillFromPreset(pk, coverage, events, !feeTouched);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [coverage, eventsKey]);

  function editItems(fn: (v: Deliverable[]) => Deliverable[]) {
    setItemsTouched(true);
    setItems(fn);
  }

  const rateValue = useMemo(
    () => items.reduce((s, x) => s + (assetById(x.assetId)?.rate ?? 0) * (x.scope === "season" ? 1 : FESTIVAL_RATE), 0),
    [items],
  );

  const clashes = items
    .map((x) => {
      if (!x.assetId) return null;
      const a = assetById(x.assetId);
      if (!a || ["social", "mc_slot", "hospitality"].includes(a.kind)) return null; // shareable inventory
      const b = bookingOf(otherDeals, x.assetId, x.scope === "season" ? "season" : x.scope);
      return b ? { item: x, deal: b } : null;
    })
    .filter(Boolean) as { item: Deliverable; deal: Deal }[];

  const canNext = [
    origin !== null,
    !!partnerId || newBrand.name.trim().length > 1,
    (coverage === "season" || events.length > 0) && items.length > 0,
    fee > 0,
    true,
  ][step];

  function ensurePartner(): Partner | undefined {
    if (partner) return partner;
    if (!newBrand.name.trim()) return undefined;
    const existing = partners.find((x) => x.name.toLowerCase() === newBrand.name.trim().toLowerCase());
    if (existing) return existing;
    const p: Partner = {
      id: `p-${newBrand.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
      name: newBrand.name.trim(),
      category: newBrand.category.trim() || "Other",
      color: "#5B2EFF",
      initials: newBrand.name.trim().split(/\s+/).map((w) => w[0]).join("").slice(0, 2).toUpperCase(),
      contact: contact ?? { name: "—", role: "Main contact", email: "—" },
      since: season,
    };
    return p;
  }

  async function save(status: Deal["status"]) {
    const p = ensurePartner();
    if (!p || (editing && editing.partnerId !== p.id)) return;
    const parts = SCHEDULES[schedule];
    const labels = parts.length === 3 ? ["On signing", "Before season", "After final report"] : parts.length === 2 ? ["On signing", "After final report"] : ["On signing"];
    const dues = parts.length === 3 ? ["04-15", "06-30", "09-30"] : parts.length === 2 ? ["04-15", "09-30"] : ["04-15"];
    const deal: Deal = {
      id: editing?.id ?? newId("d-"),
      partnerId: p.id,
      season,
      title: title.trim() || `${TIER_LABEL[tier]} ${season}`,
      tier,
      status: editing && status === "proposal" && editing.status !== "lead" ? editing.status : status,
      fee,
      inKind,
      exclusivity: exclusive.trim() || null,
      events: coverage === "season" ? "season" : events,
      deliverables: items,
      payments: parts.map((f, i) => ({ id: `pay${i + 1}`, label: `${labels[i]} (${Math.round(f * 100)}%)`, due: `${season}-${dues[i]}`, amount: Math.round(fee * f), paid: editing?.payments[i]?.paid ?? false })),
      makeGood,
      owner,
      activity: [{ at: new Date().toISOString().slice(0, 10), who: "You", text: editing ? "Deal updated." : `${origin === "contract" ? "Deal created from the uploaded contract" : origin === "preset" ? "Deal created from a preset" : "Custom deal created"}${status === "signed" ? ", marked as signed." : ", proposal ready."}` }, ...(editing?.activity ?? [])],
      documents: [...(contract ? [{ name: contract.file, size: contract.size, at: new Date().toISOString().slice(0, 10) }] : []), ...(editing?.documents ?? [])],
      probability: editing?.probability ?? (status === "signed" ? 100 : 40),
    };
    if (!await saveDeal(deal, p)) return;
    notify(editing ? "Deal saved" : `Deal with ${p.name} created`);
    navigate(`/deals/${deal.id}`);
  }

  // The summary floats like a cart when the sidebar is collapsed (desktop only).
  const floating = sidebarCollapsed && wide && step > 0;
  const summary = (
    <>
      <span className="flex items-center gap-3">
        {partner ? <BrandMark partner={partner} size={36} /> : <span className="h-9 w-9 rounded-xl bg-ink/[0.07]" />}
        <span className="text-[16px] font-semibold">{partner?.name ?? (newBrand.name || "No partner yet")}</span>
      </span>
      <div className="flex flex-wrap gap-1.5">
        <TierBadge tier={tier} />
        {origin === "contract" && <Pill tone="hl">From contract</Pill>}
        {origin === "preset" && <Pill tone="hl">Preset</Pill>}
        {origin === "custom" && !editing && <Pill tone="hl">Custom</Pill>}
        {coverage === "season" || !events.length ? <Pill>{coverage === "season" ? `Season ${season}` : "Pick festivals"}</Pill> : <FestivalTags ids={events} className="text-[12px]" />}
      </div>
      <div className="border-t border-ink/[0.07] pt-3 text-[13.5px]">
        {items.length === 0 ? (
          <span className="text-muted">No items yet</span>
        ) : floating ? (
          <ul className="flex flex-col">
            {items.map((x) => (
              <li key={x.id} className="group flex items-center gap-2 py-1.5">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate">{x.label}</span>
                  <span className="truncate text-[12px] text-muted">{x.scope === "season" ? "Whole season" : eventById(x.scope)?.short} · {fmtValue(x.target, x.unit)}{x.unit !== "s" && x.unit !== "in place" ? ` ${x.unit}` : ""}</span>
                </span>
                {checks[x.id] && <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-warning" aria-label="Check this item" />}
                <button type="button" onClick={() => editItems((v) => v.filter((y) => y.id !== x.id))} aria-label={`Remove ${x.label}`} className="rounded-md p-1 text-muted opacity-60 group-hover:opacity-100 hover:bg-danger/10 hover:text-danger">
                  <X className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <ul className="flex flex-col gap-1.5">
            {items.slice(0, 8).map((x) => (
              <li key={x.id} className="flex justify-between gap-2"><span className="truncate">{x.label}</span><span className="shrink-0 text-muted">{x.scope === "season" ? "Season" : eventById(x.scope)?.short}</span></li>
            ))}
            {items.length > 8 && <li className="text-muted">+ {items.length - 8} more</li>}
          </ul>
        )}
      </div>
      <div className="flex items-baseline justify-between border-t border-ink/[0.07] pt-3">
        <span className="text-[13px] text-muted">Fee{inKind ? ` + ${fmtEur(inKind)} in kind` : ""}</span>
        <span className="text-[22px] font-semibold tracking-[-0.02em] tabular-nums">{fmtEur(fee)}</span>
      </div>
      {rateValue > 0 && <span className="text-[12.5px] text-muted">Rate card {fmtEur(rateValue)}{fee ? `, ${vsRateCard(fee, rateValue).toLowerCase()}` : ""}</span>}
      {clashes.length > 0 && <span className="flex items-center gap-1.5 text-[13px] font-semibold text-danger"><AlertTriangle className="h-4 w-4" /> {clashes.length} booking clash{clashes.length > 1 ? "es" : ""}</span>}
    </>
  );

  return (
    <div className={cx("flex flex-col gap-6 transition-[padding] duration-200 motion-reduce:transition-none", floating && cartOpen && "pr-[344px]")}>
      <PageHeader
        crumbs={[{ to: "/deals", label: "Deals" }, { label: editing ? "Edit deal" : "New deal" }]}
        title={editing ? `Edit: ${editing.title}` : "New deal"}
        subtitle="One deal per partner per season. It can cover the whole season, specific festivals, or both."
      />

      <ol className="grid grid-cols-5 gap-2" aria-label="Steps">
        {STEPS.map((s, i) => (
          <li key={s}>
            <button
              type="button"
              onClick={() => i < step && (!editing || i > 0) && setStep(i)}
              disabled={i > step}
              aria-current={i === step ? "step" : undefined}
              aria-label={`Step ${i + 1}: ${s}`}
              className={cx("flex min-h-6 w-full flex-col justify-center gap-2 py-1.5 text-left sm:justify-start sm:py-0", i > step && "cursor-default")}
            >
              <span className={cx("h-[3px] rounded-full transition-colors duration-300", i <= step ? "bg-ink" : "bg-ink/[0.08]")} />
              <span className={cx("hidden text-[12.5px] sm:block", i === step ? "font-medium" : "text-muted")}>{i + 1}. {s}</span>
            </button>
          </li>
        ))}
      </ol>

      <div
        className={cx(
          "grid grid-cols-1 gap-6",
          step === 0 ? "max-w-[960px]" : floating ? "" : "xl:grid-cols-[minmax(0,1fr)_340px]",
        )}
      >
        <div className="flex flex-col gap-6">
          {step === 0 && (
            <DealStart
              origin={origin}
              presetId={presetId}
              contract={contract}
              onContract={applyContract}
              tier={tier}
              onTier={(t) => { setTier(t); setContract((c) => (c ? { ...c, tier: t } : c)); }}
              onPreset={choosePreset}
              onCustom={chooseCustom}
              onContinue={() => setStep(1)}
            />
          )}

          {step > 0 && origin && origin !== "custom" && !editing && (
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-accent-soft px-4 py-3 text-[14px]">
              <FileText className="h-5 w-5 text-accent" />
              <span className="flex-1">
                {origin === "contract"
                  ? <>Filled in from <b>{contract?.file}</b>. Check each step{Object.keys(checks).length ? `: ${Object.keys(checks).length} items are marked “Check”` : ""}.</>
                  : <>Filled in from the <b>{PACKAGES.find((x) => x.id === presetId)?.name}</b> preset. Change anything you need.</>}
              </span>
              <button type="button" onClick={() => setStep(0)} className="text-[13px] font-semibold text-accent hover:text-accent-hover">Start differently</button>
            </div>
          )}

          {step === 1 && (
            <Card className="flex flex-col gap-5">
              <SectionTitle title="Who is the partner?" sub={editing ? "This deal belongs to " + partner?.name : "Pick a brand you already work with, or add a new one."} />
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {partners.filter(p => !editing || p.id === editing.partnerId).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => { setPartnerId(p.id); setNewBrand({ name: "", category: "" }); }}
                    aria-pressed={partnerId === p.id}
                    className={cx("flex items-center gap-3 rounded-xl border p-3 text-left transition-colors", partnerId === p.id ? "border-accent bg-accent-soft" : "border-ink/[0.08] hover:border-ink/20")}
                  >
                    <BrandMark partner={p} size={34} />
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-[14px] font-semibold">{p.name}</span>
                      <span className="truncate text-[12.5px] text-muted">{p.category}</span>
                    </span>
                  </button>
                ))}
              </div>
              {!editing && <div className="grid grid-cols-1 gap-4 border-t border-ink/[0.07] pt-5 sm:grid-cols-2">
                <Field label="Or a new brand">{(id) => <input id={id} className={inputCls} value={newBrand.name} placeholder="Brand name" onChange={(e) => { setNewBrand({ ...newBrand, name: e.target.value }); setPartnerId(""); }} />}</Field>
                <Field label="Category">{(id) => <input id={id} className={inputCls} value={newBrand.category} placeholder="e.g. Ice cream" onChange={(e) => setNewBrand({ ...newBrand, category: e.target.value })} />}</Field>
              </div>}
              <Field label="Season">
                {(id) => (
                  <Select id={id} className="max-w-[240px]" value={String(season)} onChange={(v) => setSeason(Number(v))} options={[{ value: "2027", label: "2027 (next summer)" }, { value: "2026", label: "2026 (this summer)" }]} />
                )}
              </Field>
            </Card>
          )}

          {step === 2 && (
            <>
              <Card className="flex flex-col gap-5">
                <SectionTitle title="What does it cover?" sub="A season deal runs every day from July to August. Festival deals only run on festival days." />
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {([["season", "Whole season", "Every day at NIBIRU, all festivals included"], ["events", "Specific festivals", "Only the festivals you pick below"]] as const).map(([id, label, sub]) => (
                    <button key={id} type="button" aria-pressed={coverage === id} onClick={() => setCoverage(id)} className={cx("flex flex-col gap-1 rounded-2xl border p-4 text-left", coverage === id ? "border-accent bg-accent-soft" : "border-ink/[0.08] hover:border-ink/20")}>
                      <span className="text-[15px] font-semibold">{label}</span>
                      <span className="text-[13px] text-muted">{sub}</span>
                    </button>
                  ))}
                </div>
                {coverage === "events" && (
                  <div className="flex flex-wrap gap-2">
                    {EVENTS.map((e) => {
                      const on = events.includes(e.id);
                      return (
                        <button
                          key={e.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => setEvents((v) => (on ? v.filter((x) => x !== e.id) : [...v, e.id]))}
                          className={cx("flex items-center gap-2 rounded-full border px-3.5 py-2 text-[13.5px] font-medium", on ? "border-transparent text-white" : "border-ink/[0.12] hover:border-ink/25")}
                          style={on ? { background: e.color } : undefined}
                        >
                          {on ? <Check className="h-3.5 w-3.5" /> : <span aria-hidden="true" className="h-2 w-2 rounded-full" style={{ background: e.color }} />} {e.short} <span className={on ? "text-white/80" : "text-muted"}>{fmtRange(e.start, e.end)}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </Card>

            </>
          )}

          {step === 2 && (
            <Card className="flex flex-col gap-4">
              <SectionTitle
                title="What the partner gets"
                sub="Each line books a piece of the venue and sets a target SponSURF will measure."
                action={
                  <Button size="sm" onClick={() => editItems((v) => [...v, { id: newId("i"), kind: "stand_visitors", label: "Stand visitors", assetId: "st-prom-s", scope: coverage === "season" ? "season" : events[0] ?? "season", target: 10000, current: 0, unit: "people", measuredBy: "camera" }])}>
                    <Plus className="h-4 w-4" /> Add item
                  </Button>
                }
              />
              {items.length === 0 && (
                <p className="rounded-xl bg-surface-2 p-4 text-[14px] text-muted">
                  {origin === "preset" && coverage === "events" && events.length === 0 ? "Pick the festivals above and the preset fills in the items." : "No items yet. Add each stand, screen, mention or post with “Add item”."}
                </p>
              )}
              <ul className="flex flex-col gap-3">
                {items.map((x) => {
                  const def = KIND_DEFAULTS[x.kind];
                  const clash = clashes.find((c) => c.item.id === x.id);
                  const update = (patch: Partial<Deliverable>) => {
                    editItems((v) => v.map((y) => (y.id === x.id ? { ...y, ...patch } : y)));
                    if (checks[x.id]) setChecks(({ [x.id]: _drop, ...rest }) => rest);
                  };
                  return (
                    <li key={x.id} className={cx("grid grid-cols-1 gap-3 rounded-2xl border p-4 md:grid-cols-2 2xl:grid-cols-[1fr_1.4fr_1fr_0.8fr_auto]", clash ? "border-danger/40 bg-danger/[0.04]" : "border-ink/[0.08]")}>
                      <Field label="Type">
                        {(id) => (
                          <Select id={id} value={x.kind} options={Object.keys(KIND_DEFAULTS).map((k) => ({ value: k, label: KIND_LABEL[k as DeliverableKind] }))} onChange={(v) => {
                            const k = v as DeliverableKind;
                            const d = KIND_DEFAULTS[k];
                            update({ kind: k, label: KIND_LABEL[k], unit: d.unit, measuredBy: d.measuredBy, target: d.target, assetId: ASSETS.find((a) => d.assetKinds.includes(a.kind))?.id });
                          }} />
                        )}
                      </Field>
                      <Field label="Where">
                        {(id) => (
                          <Select id={id} value={x.assetId ?? ""} onChange={(v) => update({ assetId: v })} options={ASSETS.filter((a) => def.assetKinds.includes(a.kind)).map((a) => {
                            const b = bookingOf(otherDeals, a.id, x.scope === "season" ? "season" : x.scope);
                            return { value: a.id, label: a.name, note: b && !["social", "mc_slot", "hospitality"].includes(a.kind) ? "(booked)" : undefined };
                          })} />
                        )}
                      </Field>
                      <Field label="When">
                        {(id) => (
                          <Select id={id} value={x.scope} onChange={(v) => update({ scope: v })} options={[
                            ...(coverage === "season" ? [{ value: "season", label: "Whole season" }] : []),
                            ...(coverage === "season" ? EVENTS.map((e) => e.id) : events).map((eid) => ({ value: eid, label: eventById(eid)?.short ?? eid, dot: eventById(eid)?.color })),
                          ]} />
                        )}
                      </Field>
                      <Field label={`Target (${x.unit === "s" ? "minutes" : x.unit})`}>
                        {(id) =>
                          x.unit === "in place" ? (
                            <input id={id} className={inputCls} value="Yes" disabled />
                          ) : (
                            <input id={id} type="number" min={1} className={inputCls} value={x.unit === "s" ? Math.round(x.target / 60) : x.target} onChange={(e) => update({ target: Math.max(1, Number(e.target.value) || 1) * (x.unit === "s" ? 60 : 1) })} />
                          )
                        }
                      </Field>
                      <div className="flex items-end">
                        <button type="button" aria-label={`Remove ${x.label}`} onClick={() => editItems((v) => v.filter((y) => y.id !== x.id))} className="flex h-11 w-11 items-center justify-center rounded-xl text-muted hover:bg-danger/10 hover:text-danger">
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-muted md:col-span-2 2xl:col-span-5">
                        <span>{assetById(x.assetId)?.detail}</span>·<span>{zoneById(assetById(x.assetId)?.zoneId)?.name}</span>·<span>{MEASURE_LABEL[def.measuredBy]}</span>
                        {checks[x.id] && <span className="flex basis-full items-center gap-1 font-semibold text-warning"><AlertTriangle className="h-3.5 w-3.5" /> Check: {checks[x.id]}</span>}
                        {clash && <span className="flex items-center gap-1 font-semibold text-danger"><AlertTriangle className="h-3.5 w-3.5" /> Already booked by {clash.deal.title}. Pick another spot or festival.</span>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Card>
          )}

          {step === 2 && (
            <Card className="flex flex-col gap-3">
                <SectionTitle title="Category exclusivity" sub="Leave empty if competitors are allowed." />
                <input className={cx(inputCls, "max-w-[360px]")} value={exclusive} onChange={(e) => setExclusive(e.target.value)} placeholder="e.g. Energy drinks" aria-label="Exclusive category" />
                {exclusivityClash && (
                  <p className="flex items-center gap-2 text-[13.5px] text-danger"><AlertTriangle className="h-4 w-4" /> {exclusivityClash.title} already has exclusivity on “{exclusivityClash.exclusivity}”.</p>
                )}
              </Card>
          )}

          {step === 3 && (
            <Card className="flex flex-col gap-5">
              <SectionTitle title="Money and terms" />
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label={`Cash fee (${getPrefs().currency})`} hint={rateValue ? `Rate-card value of the items: ${fmtEurFull(rateValue)}` : undefined}>
                  {(id) => <input id={id} type="number" min={0} step={1000} className={inputCls} value={Math.round(toShown(fee))} onChange={(e) => { setFee(Math.round(fromShown(Number(e.target.value) || 0))); setFeeTouched(true); }} />}
                </Field>
                <Field label={`In-kind value (${getPrefs().currency})`} hint="Product or services instead of cash.">
                  {(id) => <input id={id} type="number" min={0} step={1000} className={inputCls} value={Math.round(toShown(inKind))} onChange={(e) => setInKind(Math.round(fromShown(Number(e.target.value) || 0)))} />}
                </Field>
                <Field label="Payment schedule">
                  {(id) => (
                    <Select id={id} value={schedule} onChange={(v) => setSchedule(v as keyof typeof SCHEDULES)} options={[
                      { value: "30-40-30", label: "30% on signing, 40% before season, 30% after report" },
                      { value: "50-50", label: "50% on signing, 50% after report" },
                      { value: "single", label: "100% on signing" },
                    ]} />
                  )}
                </Field>
                <Field label="Deal owner">
                  {(id) => (
                    <Select id={id} value={owner} onChange={setOwner} options={TEAM.slice(0, 2).map((t) => ({ value: t.name, label: t.name }))} />
                  )}
                </Field>
              </div>
              <Field label="If a goal is missed (make-good)">
                {(id) => (
                  <Select id={id} value={MAKE_GOODS.includes(makeGood) ? makeGood : "custom"} onChange={(v) => setMakeGood(v === "custom" ? "" : v)} options={[...MAKE_GOODS.map((m) => ({ value: m, label: m })), { value: "custom", label: "Write my own…" }]} />
                )}
              </Field>
              {!MAKE_GOODS.includes(makeGood) && <textarea aria-label="Custom make-good" className={cx(inputCls, "h-24 py-3")} value={makeGood} onChange={(e) => setMakeGood(e.target.value)} />}
              <Field label="Deal name" hint="Shown in lists and on reports.">
                {(id) => <input id={id} className={inputCls} value={title} placeholder={`${TIER_LABEL[tier]} ${season}`} onChange={(e) => setTitle(e.target.value)} />}
              </Field>
            </Card>
          )}

          {step === 4 && (
            <Card className="flex flex-col gap-5">
              <SectionTitle title="Check and save" sub="Save it as a proposal to send, or as signed if the contract is done." />
              <dl className="grid grid-cols-1 gap-4 text-[14px] sm:grid-cols-2">
                <div><dt className="text-muted">Partner</dt><dd className="font-semibold">{partner?.name ?? newBrand.name}</dd></div>
                <div>
                  <dt id="wiz-tier" className="text-muted">Tier{origin === "contract" ? " (read from the contract)" : origin === "preset" ? " (from the preset)" : ""}</dt>
                  <dd className="mt-1 max-w-[260px]"><Select size="sm" ariaLabelledBy="wiz-tier" value={tier} onChange={(v) => setTier(v as Tier)} options={tierOptions().map((o) => ({ ...o, icon: <TierDot tier={o.value as Tier} /> }))} /></dd>
                </div>
                <div><dt className="text-muted">Deal</dt><dd className="font-semibold">{title || `${TIER_LABEL[tier]} ${season}`}</dd></div>
                <div><dt className="text-muted">Covers</dt><dd className="font-semibold">{coverage === "season" ? `Whole season ${season}` : <FestivalTags ids={events} />}</dd></div>
                <div><dt className="text-muted">Exclusivity</dt><dd className="font-semibold">{exclusive || "None"}</dd></div>
                <div><dt className="text-muted">Value</dt><dd className="font-semibold">{fmtEurFull(fee)}{inKind ? ` + ${fmtEurFull(inKind)} in kind` : ""}</dd></div>
                <div><dt className="text-muted">Items</dt><dd className="font-semibold">{items.length} ({[...new Set(items.map((i) => KIND_LABEL[i.kind]))].join(", ")})</dd></div>
              </dl>
              {(clashes.length > 0 || exclusivityClash) && (
                <p className="flex items-start gap-2 rounded-xl bg-danger/10 p-3 text-[13.5px] text-danger">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" /> {clashes.length > 0 && `${clashes.length} item${clashes.length > 1 ? "s are" : " is"} already booked by another partner. `}{exclusivityClash && "The exclusivity clashes with another deal. "}You can still save it as a proposal.
                </p>
              )}
              <div className="flex flex-wrap gap-2">
                <Button disabled={saving} onClick={() => save("proposal")}>Save as proposal</Button>
                <Button variant="primary" onClick={() => save("signed")} disabled={saving || clashes.length > 0 || !!exclusivityClash}>Save as signed</Button>
              </div>
            </Card>
          )}

          <div className="flex justify-between">
            <Button onClick={() => (step === 0 || (editing && step === 1) ? navigate(-1) : setStep(step - 1))}><ArrowLeft className="h-4 w-4" /> {step === 0 ? "Cancel" : "Back"}</Button>
            {step > 0 && step < 4 && (
              <Button variant="primary" disabled={!canNext} onClick={() => setStep(step + 1)}>
                Next <ArrowRight className="h-4 w-4" />
              </Button>
            )}
          </div>
        </div>

        {step > 0 && !floating && (
          <aside className="flex flex-col gap-4 xl:sticky xl:top-24 xl:self-start">
            <Card className="flex flex-col gap-3">
              <span className="text-[13px] text-muted">Summary</span>
              {summary}
            </Card>
          </aside>
        )}
      </div>

      {floating && cartOpen && (
        <aside
          aria-label="Deal summary"
          className="fixed top-[64px] right-6 z-30 flex max-h-[calc(100vh-88px)] w-[320px] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lift motion-safe:animate-[cart-in_220ms_ease-out]"
        >
          <div className="flex items-center gap-2 border-b border-ink/[0.07] px-5 py-3.5">
            <ClipboardList className="h-[18px] w-[18px] text-accent" />
            <span className="flex-1 text-[14.5px] font-semibold">Your deal</span>
            <span className="rounded-full bg-accent px-2 py-0.5 text-[11.5px] font-bold text-on-accent tabular-nums">{items.length}</span>
            <button type="button" onClick={() => setCartOpen(false)} aria-label="Minimise deal summary" title="Minimise" className="rounded-lg p-1.5 text-muted hover:bg-ink/[0.06] hover:text-ink">
              <ChevronsRight className="h-4 w-4" />
            </button>
          </div>
          <div className="flex flex-col gap-3 overflow-y-auto px-5 py-4">{summary}</div>
          <div className="flex flex-col gap-2 border-t border-ink/[0.07] px-5 py-4">
            {step < 4 ? (
              <Button variant="primary" disabled={!canNext} onClick={() => setStep(step + 1)} className="w-full">
                Next: {STEPS[step + 1]} <ArrowRight className="h-4 w-4" />
              </Button>
            ) : (
              <>
                <Button variant="primary" className="w-full" onClick={() => save("signed")} disabled={saving || clashes.length > 0 || !!exclusivityClash}>Save as signed</Button>
                <Button className="w-full" disabled={saving} onClick={() => save("proposal")}>Save as proposal</Button>
              </>
            )}
          </div>
        </aside>
      )}

      {floating && !cartOpen && (
        <button
          type="button"
          onClick={() => setCartOpen(true)}
          aria-label={`Open deal summary: ${items.length} items, ${fmtEur(fee)}`}
          className="fixed right-6 bottom-6 z-30 inline-flex h-10 items-center gap-3 rounded-lg bg-ink pr-4 pl-3.5 text-bg shadow-lift transition-colors hover:bg-ink/90 motion-safe:animate-[cart-in_220ms_ease-out]"
        >
          <span className="relative">
            <ClipboardList className="h-4 w-4" />
            <span className="absolute -top-2 -right-2.5 min-w-[16px] rounded-[4px] bg-accent px-1 text-center font-mono text-[10px] leading-[16px] font-semibold text-on-accent tabular-nums">{items.length}</span>
          </span>
          <span className="text-[13px] font-medium">{partner?.name ?? (newBrand.name || "New deal")}</span>
          <span className="font-mono text-[13px] text-bg/70">{fmtEur(fee)}</span>
        </button>
      )}
    </div>
  );
}
