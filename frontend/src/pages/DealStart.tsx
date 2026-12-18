import { useEffect, useRef, useState } from "react";
import { AlertTriangle, ArrowRight, Check, FileUp, Loader2, PencilRuler, RotateCcw } from "lucide-react";
import { PACKAGES } from "../data/mock";
import type { Deliverable, Id, PackageTemplate, Partner, Tier } from "../data/types";
import { eventById, fmtEur, fmtEurFull, fmtValue, KIND_LABEL } from "../lib/kpi";
import { Button, Card, cx, Pill, SectionTitle } from "../components/ui";
import { Select } from "../components/Select";
import { TIER_ROLE, TierDot, tierOptions } from "../components/Tier";

/**
 * What the (simulated) contract analysis finds. In the real product this comes from
 * reading the uploaded PDF/Word file; in the prototype it is always this sample.
 */
export interface ContractResult {
  file: string;
  size: string;
  brand: { name: string; category: string };
  contact: Partner["contact"];
  season: number;
  tier: Tier;
  events: Id[];
  exclusivity: string;
  fee: number;
  inKind: number;
  schedule: "30-40-30" | "50-50" | "single";
  makeGood: string;
  title: string;
  items: (Omit<Deliverable, "id" | "current"> & { check?: string })[];
}

export function sampleContract(file: string, size: string): ContractResult {
  return {
    file,
    size,
    brand: { name: "Stay Fit", category: "Health & fitness" },
    contact: { name: "Larisa Moga", role: "Marketing", email: "larisa@stayfit.example" },
    season: 2027,
    tier: "silver",
    events: ["bp", "galaxia"],
    exclusivity: "Health & fitness",
    fee: 70000,
    inKind: 10000,
    schedule: "50-50",
    makeGood: "Credit on the final invoice, in proportion to the shortfall.",
    title: "Festival partner 2027 · Beach, Please! & Galaxia",
    items: ["bp", "galaxia"].flatMap((ev) => [
      { kind: "stand_visitors" as const, label: "Stand visitors", assetId: "st-beach", scope: ev, target: 9000, unit: "people", measuredBy: "camera" as const,
        check: ev === "bp" ? "Contract says “a stand on the beach”. Matched to Stand B1 · Beach Club deck." : undefined },
      { kind: "logo_screentime" as const, label: "Main Stage LED wings", assetId: "led-main", scope: ev, target: 1800, unit: "s", measuredBy: "livestream" as const },
      { kind: "shoutouts" as const, label: "MC mentions", assetId: "mc-main", scope: ev, target: 24, unit: "mentions", measuredBy: "audio" as const },
      { kind: "social_mentions" as const, label: "Tagged posts", assetId: "soc-nibiru", scope: ev, target: 8, unit: "posts", measuredBy: "social_scan" as const,
        check: "Contract says “regular posts” with no number. Set to 8 per festival." },
    ]),
  };
}

const ANALYSIS_STEPS = [
  "Reading the document",
  "Finding the partner, season and festivals",
  "Matching what they get to NIBIRU inventory",
  "Reading the fee, payments and make-good terms",
];

const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

export function DealStart({
  origin, presetId, contract, onContract, onPreset, onCustom, onContinue, tier, onTier,
}: {
  tier: Tier;
  onTier: (t: Tier) => void;
  origin: "contract" | "preset" | "custom" | null;
  presetId: string | null;
  contract: ContractResult | null;
  onContract: (r: ContractResult) => void;
  onPreset: (pk: PackageTemplate) => void;
  onCustom: () => void;
  onContinue: () => void;
}) {
  const [phase, setPhase] = useState<"idle" | "reading" | "done">(contract ? "done" : "idle");
  const [done, setDone] = useState(0);
  const [file, setFile] = useState<{ name: string; size: string } | null>(contract ? { name: contract.file, size: contract.size } : null);
  const [drag, setDrag] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  function start(name: string, size: string) {
    setFile({ name, size });
    setDone(0);
    setPhase("reading");
  }

  useEffect(() => {
    if (phase !== "reading") return;
    if (done >= ANALYSIS_STEPS.length) {
      onContract(sampleContract(file!.name, file!.size));
      setPhase("done");
      return;
    }
    const t = window.setTimeout(() => setDone((d) => d + 1), 650);
    return () => window.clearTimeout(t);
  }, [phase, done, file, onContract]);

  const r = contract;
  const checks = r ? r.items.filter((i) => i.check) : [];

  return (
    <div className="flex flex-col gap-6">
      {/* 1. Upload contract */}
      <Card className={cx("flex flex-col gap-5", origin === "contract" && "border-accent")}>
        <SectionTitle title="Upload the contract" sub="SponSURF reads it and fills in the whole deal: partner, festivals, what they get, fee and terms. You check it before saving." />

        {phase === "idle" && (
          <label
            onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
            onDragLeave={() => setDrag(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDrag(false);
              const f = e.dataTransfer.files[0];
              if (f) start(f.name, kb(f.size));
            }}
            className={cx(
              "flex cursor-pointer flex-col items-center gap-3 rounded-2xl border-2 border-dashed px-6 py-10 text-center transition-colors focus-within:border-accent",
              drag ? "border-accent bg-accent-soft" : "border-ink/[0.15] hover:border-accent/60 hover:bg-surface-2",
            )}
          >
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent-soft text-accent"><FileUp className="h-6 w-6" /></span>
            <span className="text-[16px] font-semibold">Drop the signed contract or proposal here</span>
            <span className="text-[13.5px] text-muted">PDF or Word, up to 20 MB. Or click to choose a file.</span>
            <input
              ref={input}
              type="file"
              accept=".pdf,.doc,.docx"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) start(f.name, kb(f.size));
                e.target.value = "";
              }}
            />
          </label>
        )}
        {phase === "idle" && (
          <button type="button" onClick={() => start("StayFit_NIBIRU_2027_agreement.pdf", "412 KB")} className="self-start text-[13.5px] font-semibold text-accent hover:text-accent-hover">
            No file at hand? Try it with a sample contract
          </button>
        )}

        {phase === "reading" && (
          <div className="flex flex-col gap-4 rounded-2xl bg-surface-2 p-5" aria-live="polite">
            <span className="text-[14.5px] font-semibold">Reading {file?.name}</span>
            <div className="h-1.5 rounded-full bg-ink/[0.08]">
              <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${(done / ANALYSIS_STEPS.length) * 100}%` }} />
            </div>
            <ul className="flex flex-col gap-2 text-[14px]">
              {ANALYSIS_STEPS.map((s, i) => (
                <li key={s} className={cx("flex items-center gap-2.5", i > done && "text-muted")}>
                  {i < done ? <Check className="h-4 w-4 text-success" /> : i === done ? <Loader2 className="h-4 w-4 animate-spin text-accent" /> : <span className="h-4 w-4" />}
                  {s}
                </li>
              ))}
            </ul>
          </div>
        )}

        {phase === "done" && r && (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3 rounded-2xl bg-success/10 px-4 py-3 text-[14px]">
              <Check className="h-5 w-5 text-success" />
              <span className="flex-1"><b>{r.file}</b> read. Everything below is filled in for you.</span>
              <button type="button" onClick={() => { setPhase("idle"); setFile(null); }} className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-muted hover:text-ink">
                <RotateCcw className="h-3.5 w-3.5" /> Use another file
              </button>
            </div>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-[14px] sm:grid-cols-2">
              {[
                ["Partner", `${r.brand.name} (${r.brand.category.toLowerCase()})`],
                ["Contact", `${r.contact.name}, ${r.contact.role}`],
                ["Covers", `${r.events.map((e) => eventById(e)?.short).join(" and ")} ${r.season}`],
                ["What they get", `${r.items.length} items: ${[...new Set(r.items.map((i) => KIND_LABEL[i.kind].toLowerCase()))].join(", ")}`],
                ["Fee", `${fmtEurFull(r.fee)} + ${fmtEurFull(r.inKind)} in product`],
                ["Payments", "50% on signing, 50% after the final report"],
                ["Exclusivity", r.exclusivity],
                ["If a goal is missed", r.makeGood],
              ].map(([k, v]) => (
                <div key={k} className="flex flex-col">
                  <dt className="text-[12.5px] text-muted">{k}</dt>
                  <dd className="font-semibold">{v}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line bg-surface-2/60 px-4 py-3">
              <span className="flex flex-col">
                <span id="contract-tier" className="text-[12.5px] text-muted">Tier</span>
                <span className="text-[12.5px] text-muted">{tier === r.tier ? "Read from the contract: festival partner, priced per festival." : "Changed by you. The contract suggested Silver."}</span>
              </span>
              <span className="ml-auto w-[220px]">
                <Select size="sm" ariaLabelledBy="contract-tier" value={tier} onChange={(v) => onTier(v as Tier)} options={tierOptions().map((o) => ({ ...o, icon: <TierDot tier={o.value as Tier} /> }))} />
              </span>
            </div>
            {checks.length > 0 && (
              <div className="flex flex-col gap-2 rounded-2xl border border-warning/30 bg-warning/[0.08] p-4">
                <span className="flex items-center gap-2 text-[14px] font-semibold text-warning"><AlertTriangle className="h-4 w-4" /> {checks.length} things to check</span>
                <ul className="flex flex-col gap-1 text-[13.5px]">
                  {checks.map((c, i) => <li key={i}>{KIND_LABEL[c.kind]} · {eventById(c.scope)?.short}: {c.check}</li>)}
                </ul>
                <span className="text-[12.5px] text-muted">They are marked in the “What they get” step too.</span>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="primary" onClick={onContinue}>Check and continue <ArrowRight className="h-4 w-4" /></Button>
              <span className="text-[12.5px] text-muted">Prototype: the reading is simulated and always returns this sample deal.</span>
            </div>
          </div>
        )}
      </Card>

      {/* 2. Preset */}
      <div className="flex flex-col gap-3">
        <SectionTitle title="Or choose a preset deal" sub="One preset per tier. Fills in what they get, the fee and the payment terms. You pick the partner and adjust the rest." />
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {PACKAGES.map((pk) => {
            const on = origin === "preset" && presetId === pk.id;
            return (
              <button
                key={pk.id}
                type="button"
                onClick={() => onPreset(pk)}
                aria-pressed={on}
                className={cx("flex flex-col gap-2 rounded-2xl border bg-surface p-4 text-left shadow-card transition-colors", on ? "border-accent bg-accent-soft" : "border-ink/[0.07] hover:border-accent/40")}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 text-[15px] font-semibold"><TierDot tier={pk.tier} size={12} /> {pk.name} <span className="text-[12.5px] font-normal text-muted">{TIER_ROLE[pk.tier].split(",")[0]}</span></span>
                  <span className="text-[13px] text-muted">from {fmtEur(pk.fromPrice)}{pk.tier === "silver" ? " / festival" : ""}</span>
                </span>
                <span className="text-[13px] text-muted">{pk.description}</span>
                <span className="flex flex-wrap gap-1.5 pt-1">
                  {pk.items.map((i) => (
                    <Pill key={i.label}>{KIND_LABEL[i.kind]}{i.unit !== "in place" ? ` · ${fmtValue(i.target, i.unit)}${i.unit === "s" ? "" : ` ${i.unit}`}` : ""}</Pill>
                  ))}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Custom */}
      <button
        type="button"
        onClick={onCustom}
        aria-pressed={origin === "custom"}
        className={cx("flex items-center gap-4 rounded-2xl border bg-surface p-5 text-left shadow-card transition-colors", origin === "custom" ? "border-accent bg-accent-soft" : "border-ink/[0.07] hover:border-accent/40")}
      >
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-ink/[0.06]"><PencilRuler className="h-5 w-5" /></span>
        <span className="flex flex-1 flex-col">
          <span className="text-[15px] font-semibold">Or build a custom deal</span>
          <span className="text-[13px] text-muted">Start empty and add each stand, screen, mention or post yourself.</span>
        </span>
        <ArrowRight className="h-5 w-5 text-muted" />
      </button>
    </div>
  );
}
