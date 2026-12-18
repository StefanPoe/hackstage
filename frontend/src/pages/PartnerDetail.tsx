import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Cctv, CheckCircle2, Circle, Download, ExternalLink, Mail, MapPin, Radio, Send, Webcam } from "lucide-react";
import { useStore } from "../data/store";
import { useAuth } from "../context/AuthContext";
import { downloadWithAuth } from "../lib/auth";
import { RemoteStreamPreview, isRemoteLiveStream } from "../components/RemoteStreamPreview";
import type { BrandMiniDash } from "../types/contracts";
import { CAMERAS, HOURS, TODAY_HOURLY } from "../data/mock";
import { ACTIVATIONS, DEMO_CLIPS, STAND_CAMERAS } from "../data/promenade";
import { CctvView } from "../components/CctvView";
import type { Deal, Partner } from "../data/types";
import {
  assetById, elapsed, eventById, expectedNow, fmtDate, fmtEur, fmtNum, fmtValue, inScope, isKpi, KIND_LABEL, MEASURE_LABEL,
  pace, pct, zoneById, type Scope,
} from "../lib/kpi";
import { BrandMark, Button, Card, cx, Empty, FestivalDot, FestivalTags, Frame, PaceBar, PacePill, PageHeader, Pill, SectionTitle, Tabs } from "../components/ui";
import { Bars } from "../components/charts";
import { StageExtra } from "../components/StageExtra";
import { brandCrowd, Gauge, level, useStandCrowding } from "../components/Crowding";
import { TIER_LABEL } from "./Partners";

type Tab = "performance" | "cameras" | "contract" | "proof" | "reports" | "contact";

function normalizeBrandKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function matchPartnerByName(partners: Partner[], name?: string | null): Partner | undefined {
  if (!name) return undefined;
  const norm = normalizeBrandKey(name);
  if (norm.includes("bancatransilvania") || norm === "bt") {
    return partners.find((x) => x.id === "p-bt");
  }
  return partners.find((x) => {
    const pn = normalizeBrandKey(x.name);
    return pn === norm || pn.includes(norm) || norm.includes(pn);
  });
}

export function PartnerDetail() {
  const { id } = useParams();
  const { partners, deals } = useStore();
  const { isSponsor } = useAuth();
  const [miniDash, setMiniDash] = useState<BrandMiniDash | null>(null);
  const [loadingMiniDash, setLoadingMiniDash] = useState(false);

  const directPartner = partners.find((x) => x.id === id);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    if (!directPartner) setLoadingMiniDash(true);
    fetch(`/api/brands/${encodeURIComponent(id)}/mini-dash`)
      .then((res) => (res.ok ? (res.json() as Promise<BrandMiniDash>) : null))
      .then((data) => {
        if (!cancelled) setMiniDash(data);
      })
      .catch(() => {
        if (!cancelled) setMiniDash(null);
      })
      .finally(() => {
        if (!cancelled) setLoadingMiniDash(false);
      });
    return () => {
      cancelled = true;
    };
  }, [id, directPartner]);

  const p = directPartner ?? matchPartnerByName(partners, miniDash?.brand.name);
  const partnerId = p?.id ?? id;
  const [tab, setTab] = useState<Tab>("performance");
  const [scope, setScope] = useState<Scope>("season");
  const deal = deals.find((d) => d.partnerId === partnerId && d.season === 2026 && (d.status === "active" || d.status === "completed"));
  const otherDeals = deals.filter((d) => d.partnerId === partnerId && d.id !== deal?.id);

  if (!p && loadingMiniDash) {
    return <Empty title="Loading partner portal..." />;
  }

  if (!p && miniDash) {
    return <BackendBrandPortal miniDash={miniDash} isSponsor={isSponsor} />;
  }

  if (!p) return <Empty title="Partner not found" action={!isSponsor ? <Button to="/partners">Back to partners</Button> : undefined} />;

  const scopes: { id: Scope; label: string }[] = deal
    ? [
        ...(deal.events === "season" ? [{ id: "season", label: "Whole season" }] : [{ id: "season", label: "All festivals" }]),
        ...[...new Set(deal.deliverables.map((x) => x.scope).filter((s) => s !== "season"))].map((s) => ({ id: s, label: eventById(s)!.short })),
      ]
    : [];

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={isSponsor ? undefined : [{ to: "/partners", label: "Partners" }, { label: p.name }]}
        title={
          <span className="flex items-center gap-4">
            <BrandMark partner={p} size={56} /> {p.name}
          </span>
        }
        subtitle={deal ? `${TIER_LABEL[deal.tier]} tier · ${p.category} · partner since ${p.since}` : `${p.category} · no deal this season`}
        actions={
          deal ? (
            <>
              {!isSponsor && <Button to={`/deals/${deal.id}`}>Open contract</Button>}
              {miniDash && (
                <Button
                  onClick={() =>
                    void downloadWithAuth(
                      `/api/status/brands/${encodeURIComponent(miniDash.brand.id)}/report.pdf`,
                      `${miniDash.brand.name.toLowerCase().replace(/\s+/g, "_")}_report.pdf`,
                    )
                  }
                >
                  <Download className="h-4 w-4" /> Pilot PDF
                </Button>
              )}
              <Button variant="primary" to={`/report/${deal.id}/${scope}`}><Send className="h-4 w-4" /> Report for {p.name}</Button>
            </>
          ) : !isSponsor ? (
            <Button variant="primary" to={`/deals/new?partner=${p.id}`}>Start a deal</Button>
          ) : undefined
        }
      />

      {deal ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div role="tablist" aria-label="Period" className="flex flex-wrap gap-1 rounded-md border border-line bg-surface-2 p-0.5">
              {scopes.map((s) => (
                <button
                  key={s.id}
                  role="tab"
                  type="button"
                  aria-selected={scope === s.id}
                  onClick={() => setScope(s.id)}
                  className={cx("h-7 rounded-[5px] px-3 text-[12.5px] font-medium", scope === s.id ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-line" : "text-muted hover:text-ink")}
                >
                  <span className="flex items-center gap-1.5">{s.id !== "season" && <FestivalDot id={s.id} />}{s.label}</span>
                </button>
              ))}
            </div>
          </div>
          <Tabs<Tab>
            label="Partner sections"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: "performance", label: "Performance" },
              { id: "cameras", label: `Cameras (${camerasFor(deal).length + (miniDash?.cctv_sources.filter(isRemoteLiveStream).length ?? 0)})` },
              { id: "contract", label: "What they get" },
              { id: "proof", label: "Proof" },
              { id: "reports", label: "Reports" },
              { id: "contact", label: "Contact & deals" },
            ]}
          />
          {tab === "performance" && <Performance deal={deal} scope={scope} />}
          {tab === "cameras" && <PartnerCameras deal={deal} isSponsor={isSponsor} backendSources={miniDash?.cctv_sources ?? []} />}
          {tab === "contract" && <Contract deal={deal} scope={scope} isSponsor={isSponsor} />}
          {tab === "proof" && <Proof deal={deal} scope={scope} />}
          {tab === "reports" && <PartnerReports deal={deal} backendBrandId={miniDash?.brand.id} backendBrandName={miniDash?.brand.name} />}
          {tab === "contact" && <Contact deal={deal} others={otherDeals} isSponsor={isSponsor} />}
        </>
      ) : (
        <Card>
          <SectionTitle title="Deals" />
          <ul className="mt-3 flex flex-col divide-y divide-ink/[0.06]">
            {otherDeals.length === 0 && <li className="py-4 text-[14px] text-muted">No deals yet.</li>}
            {otherDeals.map((d) => (
              <li key={d.id} className="flex items-center justify-between py-3 text-[14px]">
                {isSponsor ? (
                  <span className="font-semibold">{d.title}</span>
                ) : (
                  <Link to={`/deals/${d.id}`} className="font-semibold hover:text-accent">{d.title}</Link>
                )}
                <span className="text-muted">{fmtEur(d.fee)} · {d.status}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function Performance({ deal, scope }: { deal: Deal; scope: Scope }) {
  const { partner } = useStore();
  const p = partner(deal.partnerId);
  const items = deal.deliverables.filter((x) => inScope(x, scope));
  const stands = items.filter((x) => x.kind === "stand_visitors");
  const others = items.filter((x) => isKpi(x.kind) && x.kind !== "stand_visitors" && x.kind !== "shoutouts");
  const firstScreen = others.find((x) => x.kind === "logo_screentime");
  const fixed = items.filter((x) => !isKpi(x.kind));
  const cur = stands.reduce((s, x) => s + x.current, 0);
  const tgt = stands.reduce((s, x) => s + x.target, 0);
  const exp = stands.reduce((s, x) => s + expectedNow(x), 0);
  const st = stands.length ? (cur >= tgt ? "met" : stands.some((x) => elapsed(x.scope) > 0) ? pace({ ...stands[0], current: cur, target: tgt, scope: stands[0].scope }) : "upcoming") : "upcoming";
  const share = useMemo(() => TODAY_HOURLY.map((v) => Math.round(v * (0.12 + (p.name.length % 5) * 0.03))), [p.name]);
  const passed = Math.round(cur * 3.4);

  return (
    <div className="flex flex-col gap-6">
      {stands.length > 0 && (
        <Card>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <SectionTitle title="At the stand" sub={`${stands.map((x) => assetById(x.assetId)?.name).filter((v, i, a) => a.indexOf(v) === i).join(", ")}. People who stayed 5 seconds or more inside the stand area.`} />
            <PacePill status={st} label={cur >= tgt ? `Met: ${(cur / tgt).toFixed(1)}× target` : undefined} />
          </div>
          <div className="mt-6 grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)]">
            <div className="flex flex-col gap-5">
              <div className="flex flex-col gap-1">
                <span className="text-[13px] text-muted">Visitors</span>
                <span className="flex items-baseline gap-2">
                  <span className="text-[44px] leading-none font-semibold tracking-[-0.04em] tabular-nums">{fmtNum(cur)}</span>
                  <span className="font-mono text-[13px] text-muted">/ {fmtNum(tgt)}</span>
                </span>
              </div>
              <PaceBar value={pct(cur, tgt)} status={st} marker={pct(exp, tgt)} height={6} label="Stand visitors" />
              <span className="text-[13px] text-muted">{cur < tgt && exp > 0 ? `${fmtNum(exp)} expected by now. ` : ""}The tick shows where it should be today.</span>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-line p-3">
                  <div className="text-[12px] text-muted">Average time at the stand</div>
                  <div className="mt-1 text-[18px] font-semibold tabular-nums">{2 + (p.name.length % 4)} min {10 + (p.name.length * 7) % 50} s</div>
                </div>
                <div className="rounded-lg border border-line p-3">
                  <div className="text-[12px] text-muted">Walked past → stopped</div>
                  <div className="mt-1 text-[18px] font-semibold tabular-nums">{Math.round((cur / Math.max(1, passed)) * 100)}%</div>
                </div>
              </div>
              <div className="flex flex-col gap-2 text-[13px]">
                <span className="font-semibold">From walking past to visiting</span>
                {[
                  ["Walked past the stand", passed],
                  ["Stopped 5 s or more", cur],
                  ["Stayed over 1 minute", Math.round(cur * 0.46)],
                ].map(([label, v]) => (
                  <div key={label as string} className="flex items-center gap-3">
                    <div className="h-5 rounded-[4px] bg-accent/70" style={{ width: `${Math.max(4, pct(v as number, passed))}%` }} />
                    <span className="shrink-0 font-mono text-[12px] tabular-nums">{fmtNum(v as number)}</span>
                    <span className="truncate text-muted">{label}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="flex flex-col gap-3">
              <span className="text-[13px] font-semibold">Today, per hour</span>
              <Bars values={share} labels={HOURS} nowIndex={8} height={200} />
              <span className="text-[12.5px] text-muted">Busiest at 22:00. Use this to time stage announcements and giveaways.</span>
            </div>
          </div>
        </Card>
      )}

      {others.length > 0 && (
        <>
          <SectionTitle title={stands.length ? "Beyond the stand" : "Goals"} sub="The rest of the contract, in this period." />
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {others.map((x) => {
              const s = pace(x);
              return (
                <Card key={x.id} className="flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[13px] font-semibold text-muted">{KIND_LABEL[x.kind]}</span>
                    <PacePill status={s} />
                  </div>
                  <span className="text-[14.5px] font-semibold">{x.label}{x.scope !== "season" && <span className="ml-2 inline-flex text-[13px] font-normal text-muted"><FestivalTags ids={[x.scope]} /></span>}</span>
                  <span className="flex items-baseline gap-1.5">
                    <span className="text-[28px] leading-none font-semibold tracking-[-0.03em] tabular-nums">{fmtValue(x.current, x.unit)}</span>
                    <span className="text-muted">of {fmtValue(x.target, x.unit)}</span>
                  </span>
                  <PaceBar value={pct(x.current, x.target)} status={s} marker={elapsed(x.scope) * 100} label={x.label} />
                  <span className="text-[12.5px] text-muted">{MEASURE_LABEL[x.measuredBy]}</span>
                  {x === firstScreen && <StageExtra items={items} className="border-t border-ink/[0.06] pt-3" />}
                </Card>
              );
            })}
          </div>
          {!firstScreen && <StageExtra items={items} />}
        </>
      )}
      {others.length === 0 && <StageExtra items={items} />}

      {fixed.length > 0 && (
        <Card>
          <SectionTitle title="Also in the contract" sub="Rights and items the team confirms by hand." />
          <ul className="mt-3 flex flex-col divide-y divide-ink/[0.06]">
            {fixed.map((x) => (
              <li key={x.id} className="flex items-center gap-3 py-3 text-[14px]">
                {x.current >= x.target ? <CheckCircle2 className="h-5 w-5 text-success" /> : <Circle className="h-5 w-5 text-muted" />}
                <span className="flex-1">{x.label}</span>
                <span className="text-muted tabular-nums">{x.unit === "in place" ? fmtValue(x.current, x.unit) : `${fmtNum(x.current)} of ${fmtNum(x.target)} ${x.unit}`}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </div>
  );
}

function Contract({ deal, scope, isSponsor }: { deal: Deal; scope: Scope; isSponsor: boolean }) {
  const items = deal.deliverables.filter((x) => inScope(x, scope));
  return (
    <Card>
      <SectionTitle title="What the contract includes" sub="Each line is bookable inventory with a target." action={!isSponsor ? <Button size="sm" to={`/deals/${deal.id}`}>Edit in the contract</Button> : undefined} />
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[720px] text-left text-[14px]">
          <thead className="text-[12.5px] text-muted">
            <tr><th className="py-2 font-medium">Item</th><th className="font-medium">Where</th><th className="font-medium">When</th><th className="font-medium">Target</th><th className="font-medium">How it is measured</th><th className="font-medium">Status</th></tr>
          </thead>
          <tbody className="divide-y divide-ink/[0.06]">
            {items.map((x) => (
              <tr key={x.id}>
                <td className="py-3 pr-3 font-semibold">{x.label}</td>
                <td className="pr-3">{assetById(x.assetId)?.name}<div className="text-[12.5px] text-muted">{zoneById(assetById(x.assetId)?.zoneId)?.name}</div></td>
                <td className="pr-3">{x.scope === "season" ? "Whole season" : <FestivalTags ids={[x.scope]} />}</td>
                <td className="pr-3 tabular-nums">{fmtValue(x.target, x.unit)}{x.unit !== "s" && x.unit !== "in place" ? ` ${x.unit}` : ""}</td>
                <td className="pr-3 text-muted">{MEASURE_LABEL[x.measuredBy]}</td>
                <td><PacePill status={pace(x)} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function Proof({ deal, scope }: { deal: Deal; scope: Scope }) {
  const [kind, setKind] = useState<"frames" | "stream" | "posts">("frames");
  const items = deal.deliverables.filter((x) => inScope(x, scope));
  const count = (k: string) => items.filter((x) => x.kind === k).reduce((s, x) => s + x.current, 0);
  const [open, setOpen] = useState<number | null>(null);
  return (
    <div className="flex flex-col gap-4">
      <div role="tablist" aria-label="Proof type" className="flex flex-wrap gap-1 self-start rounded-md border border-line bg-surface-2 p-0.5">
        {([
          ["frames", `Camera frames · ${fmtNum(Math.round(count("stand_visitors") / 12 + count("logo_screentime") / 20))}`],
          ["stream", `Stage & stream moments · ${fmtNum(count("shoutouts"))}`],
          ["posts", `Social posts · ${fmtNum(count("social_mentions"))}`],
        ] as const).map(([id, label]) => (
          <button key={id} role="tab" type="button" aria-selected={kind === id} onClick={() => setKind(id)} className={cx("h-7 rounded-[5px] px-3 text-[12.5px] font-medium", kind === id ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-line" : "text-muted hover:text-ink")}>
            {label}
          </button>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 12 }).map((_, i) => (
          <button key={i} type="button" onClick={() => setOpen(i)} className="flex flex-col gap-1.5 text-left">
            <Frame hue={(i * 37 + (kind === "posts" ? 300 : kind === "stream" ? 20 : 240)) % 360} box={kind !== "posts"} className={kind === "posts" ? "!aspect-square" : ""} />
            <span className="text-[12.5px] font-medium">{kind === "frames" ? ["Stand camera", "LED ring camera", "Arch camera"][i % 3] : kind === "stream" ? "Main Stage, MC mention" : "@nibiru.ro story"}</span>
            <span className="text-[12px] text-muted">{fmtDate(["2026-08-06", "2026-08-05", "2026-08-04", "2026-07-12"][i % 4])}, {20 + (i % 4)}:{String((i * 13) % 60).padStart(2, "0")} · {94 - (i % 6) * 2}% sure</span>
          </button>
        ))}
      </div>
      {open !== null && (
        <div className="anim-fade fixed inset-0 z-50 flex items-center justify-center overscroll-contain bg-black/70 p-6" onClick={() => setOpen(null)} onKeyDown={(e) => e.key === "Escape" && setOpen(null)} role="dialog" aria-modal="true" aria-label="Evidence">
          <div className="anim-pop w-full max-w-[860px]" onClick={(e) => e.stopPropagation()}>
            <Frame hue={(open * 37 + 240) % 360} label="Evidence frame · people blurred" />
            <div className="mt-3 flex items-center justify-between text-[14px] text-white">
              <span>Detection #{4810 + open} · {94 - (open % 6) * 2}% sure</span>
              <button type="button" autoFocus onClick={() => setOpen(null)} className="rounded-full bg-white/15 px-4 py-2 font-semibold transition-colors hover:bg-white/25">Close</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function PartnerReports({ deal, backendBrandId, backendBrandName }: { deal: Deal; backendBrandId?: string; backendBrandName?: string }) {
  const { sentReports } = useStore();
  const scopes = ["season", ...new Set(deal.deliverables.map((x) => x.scope).filter((s) => s !== "season"))];
  const slug = (backendBrandName ?? deal.partnerId).toLowerCase().replace(/[^a-z0-9]+/g, "_");
  return (
    <Card>
      <SectionTitle
        title="Reports for this partner"
        sub="One per festival, plus a season report. Open one to preview, print or send."
        action={
          backendBrandId ? (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                onClick={() =>
                  void downloadWithAuth(
                    `/api/status/brands/${encodeURIComponent(backendBrandId)}/report.csv`,
                    `${slug}_report.csv`,
                  )
                }
              >
                <Download className="h-3.5 w-3.5" /> CSV
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() =>
                  void downloadWithAuth(
                    `/api/status/brands/${encodeURIComponent(backendBrandId)}/report.pdf`,
                    `${slug}_report.pdf`,
                  )
                }
              >
                <Download className="h-3.5 w-3.5" /> PDF
              </Button>
            </div>
          ) : undefined
        }
      />
      <ul className="mt-3 flex flex-col divide-y divide-ink/[0.06]">
        {scopes.map((s) => {
          const ev = s === "season" ? null : eventById(s);
          const ready = s === "season" ? false : elapsed(s) >= 1;
          const sent = sentReports.includes(`${deal.id}:${s}`);
          return (
            <li key={s} className="flex flex-wrap items-center gap-3 py-3.5">
              <div className="flex flex-1 flex-col">
                <span className="text-[14.5px] font-semibold">{ev ? ev.name : "Season 2026"}</span>
                <span className="text-[12.5px] text-muted">{sent ? "Sent" : ready ? "Final numbers, ready to send" : "In progress, numbers still changing"}</span>
              </div>
              {sent ? <Pill tone="success">Sent</Pill> : ready ? <Pill tone="accent">Ready</Pill> : <Pill>Draft</Pill>}
              <Button size="sm" to={`/report/${deal.id}/${s}`}><ExternalLink className="h-4 w-4" /> Open</Button>
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

function Contact({ deal, others, isSponsor }: { deal: Deal; others: Deal[]; isSponsor: boolean }) {
  const { partner } = useStore();
  const p = partner(deal.partnerId);
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
      <Card className="flex flex-col gap-3">
        <SectionTitle title="Main contact" />
        <span className="text-[16px] font-semibold">{p.contact.name}</span>
        <span className="text-[14px] text-muted">{p.contact.role}</span>
        <a href={`mailto:${p.contact.email}`} className="inline-flex items-center gap-2 text-[14px] font-semibold text-accent"><Mail className="h-4 w-4" /> {p.contact.email}</a>
        <span className="text-[13.5px] text-muted">Deal owner at NIBIRU: {deal.owner}</span>
      </Card>
      <Card>
        <SectionTitle title="All deals with this partner" />
        <ul className="mt-3 flex flex-col divide-y divide-ink/[0.06]">
          {[deal, ...others].map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-3 py-3 text-[14px]">
              {isSponsor ? (
                <span className="font-semibold">{d.title}</span>
              ) : (
                <Link to={`/deals/${d.id}`} className="font-semibold hover:text-accent">{d.title}</Link>
              )}
              <span className="shrink-0 text-muted">{fmtEur(d.fee)} · {d.status}</span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------- cameras
interface CamRow {
  id: string;
  name: string;
  kind: "stand" | "cctv" | "webcam" | "livestream";
  live: boolean;
  what: string;
  where: string;
  poiId?: string; // stand cameras on the Promenade (live 3D picture)
  clip?: string; // recorded demo clip
  hue: number;
}

/** Every camera that measures something for this partner: its stand cameras on
 * the Promenade, plus the cameras pointed at the assets in its contract. */
function camerasFor(deal: Deal): CamRow[] {
  const pitches = ACTIVATIONS.filter((a) => a.partnerId === deal.partnerId);
  const stand: CamRow[] = STAND_CAMERAS.filter((c) => pitches.some((a) => a.id === c.poiId)).map((c, i) => {
    const a = pitches.find((x) => x.id === c.poiId)!;
    return {
      id: c.id, name: c.name, kind: "stand", live: c.live, poiId: c.poiId,
      what: "Stand visitors (people who stop at the pitch)",
      where: `Pitch ${a.code} · ${a.name} · Promenada`,
      clip: i === 0 ? DEMO_CLIPS[deal.partnerId] : undefined,
      hue: (i * 47 + 200) % 360,
    };
  });
  const assets = new Set(deal.deliverables.map((x) => x.assetId));
  const other: CamRow[] = CAMERAS.filter((c) => c.assetId && assets.has(c.assetId)).map((c, i) => ({
    id: c.id, name: c.name, kind: c.kind, live: c.live,
    what: [...new Set(deal.deliverables.filter((x) => x.assetId === c.assetId).map((x) => x.label))].join(", "),
    where: `${assetById(c.assetId)?.name ?? ""} · ${zoneById(c.zoneId)?.name ?? ""}`,
    hue: (i * 61 + 20) % 360,
  }));
  return [...stand, ...other];
}

const CAM_ICON = { stand: Cctv, cctv: Cctv, webcam: Webcam, livestream: Radio } as const;
const CAM_KIND = { stand: "Stand camera", cctv: "CCTV", webcam: "Webcam", livestream: "Livestream" } as const;

function PartnerCameras({ deal, isSponsor, backendSources = [] }: { deal: Deal; isSponsor: boolean; backendSources?: BrandMiniDash["cctv_sources"] }) {
  const { partner, partners, deals } = useStore();
  const stands = useStandCrowding(deals);
  const crowd = brandCrowd(stands, deal.partnerId);
  const standPct = (poiId?: string) => {
    const r = poiId ? stands.find((x) => x.id === poiId) : undefined;
    return r ? Math.round((r.people / r.capacity) * 100) : undefined;
  };
  const p = partner(deal.partnerId);
  const rows = camerasFor(deal);
  const liveRemoteSources = backendSources.filter(isRemoteLiveStream);
  const [selId, setSelId] = useState(rows[0]?.id);
  const sel = rows.find((r) => r.id === selId) ?? rows[0];
  if (!sel && liveRemoteSources.length === 0) return <Empty title="No cameras yet">No camera measures anything for {p.name} this season.</Empty>;
  const live = rows.filter((r) => r.live).length + liveRemoteSources.filter((s) => s.state === "live").length;
  const others = sel ? rows.filter((r) => r.id !== sel.id) : [];

  return (
    <div className="flex flex-col gap-4">
      <SectionTitle title="Cameras for this partner" sub={`${rows.length + liveRemoteSources.length} cameras measure ${p.name}'s goals, ${live} live now. Click a small one to watch it big.`} />
      {liveRemoteSources.length > 0 && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {liveRemoteSources.map((src) => (
            <div key={src.id} className="flex flex-col gap-2 rounded-lg border border-line bg-surface p-3">
              <RemoteStreamPreview
                source={src}
                brandName={p.name}
                editablePerimeter={!isSponsor && src.role !== "stage"}
              />
              <div className="flex items-center justify-between gap-2 px-1">
                <span className="truncate text-[14px] font-semibold">{src.name}</span>
                <Pill tone={src.state === "live" ? "success" : "neutral"}>{src.state}</Pill>
              </div>
            </div>
          ))}
        </div>
      )}
      {crowd.stands.length > 0 && (
        <Card className="flex flex-wrap items-center gap-x-6 gap-y-4 !py-4">
          <div className="flex min-w-[260px] flex-1 items-center gap-4">
          <Gauge pct={crowd.pct} size={56} />
          <div className="flex min-w-0 flex-1 flex-col">
            <span className="text-[15px] font-semibold">{level(crowd.pct).label} at {p.name}&rsquo;s stands right now</span>
            <span className="text-[13px] text-muted tabular-nums">
              {fmtNum(crowd.people)} people{crowd.trend > 0 ? " ↑" : crowd.trend < 0 ? " ↓" : ""}, comfortable for {fmtNum(crowd.capacity)} · {crowd.stands.length === 1 ? "1 stand" : `${crowd.stands.length} stands`}
            </span>
          </div>
          </div>
          <ul className="flex flex-wrap gap-x-5 gap-y-3" aria-label="Each stand">
            {crowd.stands.map((r) => (
              <li key={r.id} className="flex items-center gap-2 text-[12.5px]">
                <Gauge pct={Math.round((r.people / r.capacity) * 100)} size={32} />
                <span className="flex flex-col leading-tight"><b>{r.name}</b><span className="text-muted tabular-nums">{r.people} / {r.capacity}</span></span>
              </li>
            ))}
          </ul>
        </Card>
      )}
      {/* One big feed (two columns, two rows); the others fill the grid beside and below it. */}
      {sel && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <FeaturedCamera key={sel.id} cam={sel} pct={standPct(sel.poiId)} isSponsor={isSponsor} />
          {others.map((r) => (
            <button
              key={r.id}
              type="button"
              onClick={() => setSelId(r.id)}
              aria-label={`Watch ${r.name}`}
              className="group flex min-w-0 flex-col gap-2 rounded-lg border border-line bg-surface p-2 text-left transition-colors hover:border-ink/25"
            >
              <CameraPicture cam={r} partners={partners} lite />
              <span className="flex items-center gap-1.5 px-1 pb-0.5">
                <span className={cx("h-1.5 w-1.5 shrink-0 rounded-full", r.live ? "bg-success" : "bg-danger")} />
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold group-hover:text-accent">{r.name}</span>
                {standPct(r.poiId) !== undefined && <Gauge pct={standPct(r.poiId)!} size={26} />}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** The picture of one camera: live 3D CCTV for stand cameras, a frame for the others. */
function CameraPicture({ cam: r, partners, lite }: { cam: CamRow; partners: Partner[]; lite?: boolean }) {
  // Small tiles fill the height of their grid row, so they line up with the big camera.
  const size = lite ? "min-h-[96px] w-full flex-1" : "aspect-video w-full";
  if (r.poiId) return <CctvView lite={lite} partners={partners} camera={{ poiId: r.poiId, name: r.name, live: r.live }} className={cx(size, "rounded-xl bg-[#15141a]")} />;
  return (
    <div className={cx("relative", lite && "flex min-h-[96px] flex-1")}>
      <Frame hue={r.hue} live={r.live} label={lite ? undefined : r.name} box={r.live} className={lite ? "!aspect-auto w-full" : undefined} />
      {!r.live && <div className="absolute inset-0 flex items-center justify-center rounded-xl bg-black/55 text-[12.5px] font-semibold text-white">No signal</div>}
    </div>
  );
}

/** The big camera: picture at full size with what it measures underneath. */
function FeaturedCamera({ cam: r, pct, isSponsor }: { cam: CamRow; pct?: number; isSponsor: boolean }) {
  const { partners } = useStore();
  const [clip, setClip] = useState(false);
  const Icon = CAM_ICON[r.kind];
  return (
    <div className="col-span-2 flex flex-col gap-3 rounded-lg border border-line bg-surface p-3 lg:row-span-2">
      {clip && r.clip ? (
        <video src={`/media/demo_cctv/${r.clip}`} className="aspect-video w-full rounded-xl bg-black object-cover" autoPlay muted loop playsInline controls />
      ) : (
        <CameraPicture cam={r} partners={partners} />
      )}
      <div className="flex flex-col gap-1.5 px-1 pb-1">
        <span className="flex items-center gap-2">
          <Icon className="h-4 w-4 shrink-0 text-muted" />
          <span className="min-w-0 flex-1 truncate text-[15px] font-semibold">{r.name}</span>
          {pct !== undefined && <Gauge pct={pct} size={32} />}
          <span className={cx("inline-flex items-center gap-1.5 rounded-[5px] px-1.5 py-px text-[11.5px] font-medium", r.live ? "bg-success/12 text-success" : "bg-danger/12 text-danger")}>
            <span className={cx("h-1.5 w-1.5 rounded-full", r.live ? "bg-success" : "bg-danger")} />
            {r.live ? "Live" : "Offline"}
          </span>
        </span>
        <span className="text-[12.5px] text-muted">{CAM_KIND[r.kind]} · {r.where}</span>
        <span className="text-[13px]">Counts: {r.what}</span>
        {(r.poiId || r.clip) && (
          <span className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-[12.5px] font-semibold">
            {r.clip && (
              <button type="button" onClick={() => setClip((v) => !v)} className="text-accent hover:text-accent-hover">
                {clip ? "Back to live view" : "Play recorded clip"}
              </button>
            )}
            {r.poiId && !isSponsor && (
              <Link to={`/?spot=${r.poiId}`} className="inline-flex items-center gap-1 text-accent hover:text-accent-hover"><MapPin className="h-3.5 w-3.5" /> Show on the Promenade</Link>
            )}
          </span>
        )}
      </div>
    </div>
  );
}

/** Fallback live brand portal for backend-seeded sponsor accounts not in the static NIBIRU mock list. */
function BackendBrandPortal({ miniDash, isSponsor }: { miniDash: BrandMiniDash; isSponsor: boolean }) {
  const { brand, cctv_sources } = miniDash;
  const slug = brand.name.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  const remoteStreams = cctv_sources.filter(isRemoteLiveStream);
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        crumbs={isSponsor ? undefined : [{ to: "/partners", label: "Partners" }, { label: brand.name }]}
        title={brand.name}
        subtitle={`${brand.tier} tier · ${brand.contract_completion_pct.toFixed(1)}% contract completion · Exposure score ${fmtNum(Math.round(brand.exposure_score))}`}
        actions={
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              onClick={() =>
                void downloadWithAuth(
                  `/api/status/brands/${encodeURIComponent(brand.id)}/report.csv`,
                  `${slug}_report.csv`,
                )
              }
            >
              <Download className="h-4 w-4" /> Export CSV
            </Button>
            <Button
              size="sm"
              variant="primary"
              onClick={() =>
                void downloadWithAuth(
                  `/api/status/brands/${encodeURIComponent(brand.id)}/report.pdf`,
                  `${slug}_report.pdf`,
                )
              }
            >
              <Download className="h-4 w-4" /> Export PDF
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        <Card className="flex flex-col gap-1">
          <span className="text-[12.5px] text-muted">Stand visitors</span>
          <span className="text-[26px] font-semibold tabular-nums">{fmtNum(brand.stand_people_count)}</span>
        </Card>
        <Card className="flex flex-col gap-1">
          <span className="text-[12.5px] text-muted">Logo screentime</span>
          <span className="text-[26px] font-semibold tabular-nums">{Math.round(brand.logo_screentime_sec)} s</span>
        </Card>
        <Card className="flex flex-col gap-1">
          <span className="text-[12.5px] text-muted">Social mentions</span>
          <span className="text-[26px] font-semibold tabular-nums">{fmtNum(brand.social_mentions)}</span>
        </Card>
        <Card className="flex flex-col gap-1">
          <span className="text-[12.5px] text-muted">Completion</span>
          <span className="text-[26px] font-semibold tabular-nums">{brand.contract_completion_pct.toFixed(1)}%</span>
        </Card>
      </div>

      {remoteStreams.length > 0 && (
        <Card className="flex flex-col gap-4">
          <SectionTitle title="Live camera feeds" sub="Real-time monitored streams assigned to this partner." />
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {remoteStreams.map((src) => (
              <div key={src.id} className="flex flex-col gap-2">
                <RemoteStreamPreview
                  source={src}
                  brandName={brand.name}
                  editablePerimeter={!isSponsor && src.role !== "stage"}
                />
                <div className="flex items-center justify-between text-[13px]">
                  <span className="font-semibold">{src.name}</span>
                  <Pill tone={src.state === "live" ? "success" : "neutral"}>{src.state}</Pill>
                </div>
              </div>
            ))}
          </div>
        </Card>
      )}

      <Card>
        <SectionTitle title="Contract obligations" />
        <ul className="mt-4 flex flex-col divide-y divide-ink/[0.06]">
          {brand.obligations.length === 0 && (
            <li className="py-4 text-[13.5px] text-muted">No obligations configured yet.</li>
          )}
          {brand.obligations.map((ob) => (
            <li key={ob.id} className="flex items-center justify-between gap-4 py-3 text-[13.5px]">
              <span className="font-medium">{ob.label}</span>
              <span className="font-mono text-[12.5px] text-muted tabular-nums">
                {fmtNum(Math.round(ob.current_value))} / {fmtNum(Math.round(ob.target_value))} {ob.unit}
              </span>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
