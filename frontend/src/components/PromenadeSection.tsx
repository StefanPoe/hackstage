import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Cctv, Plus, RotateCcw, Search, Trash2, X } from "lucide-react";
import { PARTNERS } from "../data/mock";
import { useStore } from "../data/store";
import {
  ACTIVATIONS, ALL_POIS, cameraForPoi, STAGE_POIS, type PromCam, DEMO_CLIPS, KIND_LABEL, type Poi, type PoiKind,
} from "../data/promenade";
import type { Deal } from "../data/types";
const Promenade3D = lazy(() =>
  import("./Promenade3D").then((m) => ({ default: m.Promenade3D })),
);
import { Select } from "./Select";
import { BrandMark, Button, Card, cx, inputCls, PaceBar, PacePill, SectionTitle } from "./ui";
import { expectedNow, fmtEur, fmtValue, isKpi, pace, pct } from "../lib/kpi";

const KINDS: PoiKind[] = ["partner", "location", "experience", "sport", "music"];
const ALL_ON: Record<PoiKind, boolean> = { partner: true, location: true, experience: true, sport: true, music: true };

/** The 3D Promenade with its spot list and details. Lives on the Overview page. */
export function PromenadeSection() {
  const box = useRef<HTMLElement>(null);
  const { partners: records, deals, partner, theme, demo } = useStore();
  // Map geometry uses the venue's original artwork IDs even when API IDs differ.
  const partners = useMemo(() => demo ? records : PARTNERS.map(p => {
    const live = records.find(r => r.artworkId === p.id);
    return live ? { ...live, id: p.id } : p;
  }), [records, demo]);
  const [selected, setSelected] = useState<string | null>(null);
  const [focus, setFocus] = useState<{ id: string; n: number } | null>(null);
  const [resetN, setResetN] = useState(0);
  // CCTV cameras on the map: one per stand and stage by default; can be moved, added and re-pointed.
  const [cams, setCams] = useState<PromCam[] | null>(null);
  const [showCams, setShowCams] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [selCam, setSelCam] = useState<string | null>(null);
  const [visible, setVisible] = useState(ALL_ON);
  const [q, setQ] = useState("");
  // Stand camera picture-in-picture: opens when a partner pitch is selected.
  const [camHidden, setCamHidden] = useState(false);
  const [camExpanded, setCamExpanded] = useState(false);

  const pick = (id: string | null) => {
    setSelected(id);
    setCamHidden(false);
  };
  const go = (id: string) => {
    pick(id);
    setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 }));
  };
  // Opened from a partner page ("Show on the Promenade"): select and fly to that spot.
  const [params] = useSearchParams();
  const spot = params.get("spot");
  useEffect(() => {
    if (spot && ALL_POIS.some((p) => p.id === spot)) {
      go(spot);
      box.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spot]);
  const poi = selected ? ALL_POIS.find((p) => p.id === selected) ?? null : null;
  const cam = poi ? cameraForPoi(poi.id) : undefined;
  const activeCam = showCams && selCam ? cams?.find((c) => c.id === selCam) : undefined;
  const feed = activeCam
    ? { poiId: activeCam.target, name: activeCam.name, live: activeCam.id !== "cam-pz-y", camId: activeCam.id }
    : cam && !camHidden ? { poiId: cam.poiId, name: cam.name, live: cam.live } : null;
  const targetName = (id: string) => {
    const p = ALL_POIS.find((x) => x.id === id);
    const brand = p?.partnerId ? partner(p.partnerId)?.name : undefined;
    return p ? `${p.code} · ${brand ? `${brand} (${p.name})` : p.name}` : id;
  };
  const targetOptions = [
    ...STAGE_POIS.map((id) => ({ value: id, label: targetName(id), note: "stage" })),
    ...ACTIVATIONS.map((a) => ({ value: a.id, label: targetName(a.id), dot: "#e5007d" })),
  ];
  const updateCam = (id: string, patch: Partial<PromCam>) => setCams((l) => (l ?? []).map((c) => (c.id === id ? { ...c, ...patch } : c)));
  useEffect(() => {
    if (selCam) document.getElementById(`camrow-${selCam}`)?.scrollIntoView({ block: "nearest" });
  }, [selCam, cams]);
  const removeCam = (id: string) => {
    setCams((l) => (l ?? []).filter((c) => c.id !== id));
    if (selCam === id) setSelCam(null);
  };

  // Partner brands with their spots on the map.
  const brands = useMemo(() => {
    const ids = [...new Set(ACTIVATIONS.map((a) => a.partnerId!))];
    return ids
      .map((id) => ({ p: partners.find((x) => x.id === id), spots: ACTIVATIONS.filter((a) => a.partnerId === id) }))
      .filter((b): b is { p: NonNullable<typeof b.p>; spots: Poi[] } => !!b.p);
  }, [partners]);

  const s = q.trim().toLowerCase();
  const brandList = brands.filter((b) => !s || b.p.name.toLowerCase().includes(s) || b.p.category.toLowerCase().includes(s));

  return (
    <section ref={box} aria-label="Promenada 3D" className="flex scroll-mt-24 flex-col gap-4">
      <SectionTitle
        title="Promenada 3D"
        sub="The NIBIRU Promenade in Costinești, modelled from the official map 2026. Click a partner pitch to see its deal and stand camera."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              aria-pressed={showCams}
              onClick={() => { setShowCams((v) => !v); setPlacing(false); setSelCam(null); }}
              className={showCams ? "ring-1 ring-[#e5007d]/50" : undefined}
            >
              <Cctv className="h-4 w-4" /> {showCams ? "Hide cameras" : "Show cameras"}
            </Button>
            <Button variant="secondary" onClick={() => { setSelected(null); setResetN((n) => n + 1); }}>
              <RotateCcw className="h-4 w-4" /> Reset view
            </Button>
          </div>
        }
      />

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="flex min-w-0 flex-col gap-3">
          <Card pad={false} className="relative overflow-hidden">
            <Suspense
              fallback={
                <div className="flex h-[min(66vh,680px)] min-h-[440px] w-full items-center justify-center text-sm text-muted">
                  Loading 3D Promenade...
                </div>
              }
            >
              <Promenade3D
              key={theme}
              look={theme === "dark" ? "night" : "day"}
              partners={partners}
              selectedId={selected}
              onSelect={(id) => { pick(id); if (id) setFocus((f) => ({ id, n: (f?.n ?? 0) + 1 })); }}
              cams={cams}
              onCamsChange={setCams}
              showCameras={showCams}
              placing={placing}
              selectedCam={selCam}
              onSelectCam={(id) => { setSelCam(id); setPlacing(false); setCamHidden(false); }}
              visible={visible}
              focus={focus}
              resetN={resetN}
              camera={feed}
              cameraExpanded={camExpanded}
              onCameraClose={() => { setCamHidden(true); setSelCam(null); }}
              onCameraToggleSize={() => setCamExpanded((v) => !v)}
              className="h-[min(66vh,680px)] min-h-[440px] w-full rounded-2xl"
            />
            </Suspense>
            <div className="pointer-events-none absolute top-3 left-3 max-w-[calc(100%-80px)] rounded-xl bg-[#1b1a23]/80 px-3 py-2 text-[12.5px] text-white backdrop-blur">
              {placing
                ? "Click the map where the new camera goes"
                : showCams
                  ? "Drag a camera to move it · click it to see its picture"
                  : "Drag to turn · right-drag to move · scroll to zoom · click a spot for details"}
            </div>
            <div className="pointer-events-none absolute top-3 right-3 flex flex-col items-center rounded-xl bg-[#1b1a23]/70 px-2 py-1.5 text-[11px] font-bold text-white">
              <span aria-hidden="true">▲</span>N
            </div>
          </Card>
          <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Show on the map">
            {KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={visible[k]}
                onClick={() => setVisible((v) => ({ ...v, [k]: !v[k] }))}
                className={cx(
                  "inline-flex h-7 items-center gap-2 rounded-md border px-2.5 text-[12.5px] transition-colors",
                  visible[k] ? "border-transparent bg-ink/[0.07] text-ink" : "border-ink/[0.12] text-muted line-through",
                )}
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ background: k === "partner" ? "#e5007d" : "#6b6b6b" }} />
                {KIND_LABEL[k]}
              </button>
            ))}
            <span className="ml-auto text-[12.5px] text-muted">
              Sources: <a className="underline hover:text-ink" href="https://nibiru.net/harta/harta-oficiala-2026-v2.webp" target="_blank" rel="noreferrer">official map 2026</a>,{" "}
              <a className="underline hover:text-ink" href="https://nibiru.net/promenada" target="_blank" rel="noreferrer">nibiru.net/promenada</a>
            </span>
          </div>
        </div>

        <aside className="scroll-quiet flex min-w-0 flex-col gap-4 xl:h-[calc(min(66vh,680px)+2px)] xl:min-h-[442px] xl:overflow-y-auto">
          {poi && (
            <Details
              poi={poi}
              deals={deals}
              partnerName={(id) => partner(id)?.name}
              onClose={() => pick(null)}
              onGo={go}
              cameraShown={!!cam && !camHidden}
              onShowCamera={() => setCamHidden(false)}
            />
          )}

          {showCams && (
            <Card pad={false} className="flex max-h-[620px] min-h-[260px] flex-col xl:max-h-none xl:flex-1">
              <div className="flex items-center justify-between gap-2 border-b border-line p-3">
                <div className="flex flex-col">
                  <h3 className="text-[14px] font-semibold">Cameras <span className="font-mono text-[12px] font-normal text-muted">{cams?.length ?? 0}</span></h3>
                  <span className="text-[12px] text-muted">Drag on the map to move. Pick what each one watches.</span>
                </div>
                <Button variant={placing ? "primary" : "secondary"} onClick={() => setPlacing((v) => !v)}>
                  {placing ? <><X className="h-4 w-4" /> Cancel</> : <><Plus className="h-4 w-4" /> Add camera</>}
                </Button>
              </div>
              <div className="flex flex-col overflow-y-auto">
                {[
                  { title: "Stages", list: (cams ?? []).filter((c) => STAGE_POIS.includes(c.target)) },
                  { title: "Stands", list: (cams ?? []).filter((c) => !STAGE_POIS.includes(c.target)) },
                ].map((g) => g.list.length > 0 && (
                  <section key={g.title} className="flex flex-col">
                    <h4 className="border-b border-line bg-surface-2/60 px-3 py-1.5 text-[11.5px] font-medium text-muted">{g.title} · {g.list.length}</h4>
                    {g.list.map((c) => (
                      <div key={c.id} id={`camrow-${c.id}`} className={cx("flex flex-col gap-1.5 border-b border-line px-3 py-2.5", selCam === c.id && "bg-[#e5007d]/[0.06]")}>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => { setSelCam(c.id); setCamHidden(false); setFocus((f) => ({ id: c.target, n: (f?.n ?? 0) + 1 })); }}
                            className="flex min-w-0 flex-1 items-center gap-2 text-left"
                          >
                            <span className={cx("h-1.5 w-1.5 shrink-0 rounded-full", c.id === "cam-pz-y" ? "bg-muted" : "bg-[#16a34a]")} />
                            <span className="truncate font-mono text-[12px] font-medium">{c.name}</span>
                          </button>
                          <button type="button" onClick={() => removeCam(c.id)} aria-label={`Remove ${c.name}`} className="rounded-md p-1 text-muted hover:bg-ink/[0.06] hover:text-ink">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <Select
                          size="sm"
                          ariaLabel={`What ${c.name} watches`}
                          value={c.target}
                          onChange={(v) => updateCam(c.id, { target: v })}
                          options={targetOptions}
                        />
                      </div>
                    ))}
                  </section>
                ))}
              </div>
            </Card>
          )}

          <Card pad={false} className={cx("flex max-h-[620px] min-h-[260px] flex-col xl:max-h-none xl:flex-1", showCams && "hidden")}>
            <div className="relative border-b border-ink/[0.07] p-3">
              <Search className="pointer-events-none absolute top-1/2 left-6 h-4 w-4 -translate-y-1/2 text-muted" />
              <input
                type="search"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                placeholder="Find a partner"
                aria-label="Find a partner"
                className={cx(inputCls, "h-8 pl-8")}
              />
            </div>
            <div className="flex flex-col gap-4 overflow-y-auto p-3">
              {brandList.length > 0 && (
                <section className="flex flex-col gap-1">
                  <h3 className="px-2 text-[12px] font-semibold tracking-wide text-muted uppercase">Partners ({brandList.length})</h3>
                  {brandList.map(({ p, spots }) => (
                    <div key={p.id} className="flex items-center gap-2.5 rounded-xl px-2 py-1.5 hover:bg-surface-2">
                      <BrandMark partner={p} size={30} />
                      <button type="button" onClick={() => go(spots[0].id)} className="min-w-0 flex-1 text-left">
                        <span className="block truncate text-[14px] font-semibold">{p.name}</span>
                        <span className="block truncate text-[12px] text-muted">{p.category}</span>
                      </button>
                      <div className="flex gap-1">
                        {spots.map((sp) => (
                          <button
                            key={sp.id}
                            type="button"
                            onClick={() => go(sp.id)}
                            title={sp.name}
                            aria-label={`Show ${sp.name} on the map`}
                            className={cx(
                              "inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-bold text-white",
                              selected === sp.id ? "bg-ink text-bg" : "bg-[#e5007d]",
                            )}
                          >
                            {sp.code}
                          </button>
                        ))}
                      </div>
                    </div>
                  ))}
                </section>
              )}
            </div>
          </Card>
        </aside>
      </div>
    </section>
  );
}

function Details({
  poi, deals, partnerName, onClose, onGo, cameraShown, onShowCamera,
}: {
  poi: Poi; deals: Deal[]; partnerName: (id: string) => string | undefined; onClose: () => void; onGo: (id: string) => void;
  cameraShown: boolean; onShowCamera: () => void;
}) {
  const { partner, partners, demo } = useStore();
  const p = poi.partnerId ? partner(poi.partnerId) : undefined;
  const deal = p ? deals.find((d) => d.partnerId === p.id && d.season === 2026) : undefined;
  const next = p ? deals.find((d) => d.partnerId === p.id && d.season === 2027) : undefined;
  const others = p ? ACTIVATIONS.filter((a) => a.partnerId === poi.partnerId && a.id !== poi.id) : [];
  // Places branded by a partner ("by BT", "Lidl").
  const sponsoredBy = !p ? ["BT", "Lidl", "Ursus"].find((n) => poi.name.includes(n)) : undefined;
  const items = deal?.deliverables.filter((x) => isKpi(x.kind) && (x.assetId === poi.id || x.kind === "stand_visitors")).slice(0, 3) ?? [];

  return (
    <Card className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        {p ? (
          <BrandMark partner={p} size={44} />
        ) : (
          <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#6b6b6b] font-display text-[18px] font-extrabold text-white">{poi.code}</span>
        )}
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="text-[12px] text-muted">
            {p ? `Partner pitch ${poi.code} on the official map` : `${KIND_LABEL[poi.kind].replace(/s$/, "")} ${poi.code}`}
          </span>
          <h2 className="font-display text-[19px] leading-tight font-bold">{p ? p.name : poi.name}</h2>
          {p && poi.name !== p.name && <span className="text-[13px] text-muted">{poi.name}</span>}
        </div>
        <button type="button" onClick={onClose} aria-label="Close details" className="rounded-md p-1.5 text-muted hover:bg-ink/[0.06] hover:text-ink">
          <X className="h-4 w-4" />
        </button>
      </div>

      {poi.blurb && <p className="text-[14px]">{poi.blurb}</p>}

      {p && (
        <>
          <p className="text-[13.5px] text-muted">{p.category}</p>
          {deal ? (
            <div className="flex flex-col gap-3 rounded-xl bg-surface-2 p-3">
              <div className="flex items-center justify-between gap-2">
                <Link to={`/deals/${deal.id}`} className="truncate text-[14px] font-semibold hover:text-accent">{deal.title}</Link>
                <span className="text-[13px] font-semibold">{fmtEur(deal.fee)}</span>
              </div>
              {items.map((x) => {
                const st = pace(x);
                return (
                  <div key={x.id} className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2 text-[13px]">
                      <span className="truncate">{x.label}</span>
                      <PacePill status={st} />
                    </div>
                    <PaceBar value={pct(x.current, x.target)} status={st} marker={pct(expectedNow(x), x.target)} height={6} label={x.label} />
                    <span className="text-[12px] text-muted">{fmtValue(x.current, x.unit)} of {fmtValue(x.target, x.unit)}</span>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-[13.5px] text-muted">No 2026 deal recorded.</p>
          )}
          {next && <p className="text-[13px] text-muted">2027: <Link to={`/deals/${next.id}`} className="font-semibold text-ink hover:text-accent">{next.title}</Link></p>}
          {others.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[13px]">
              <span className="text-muted">Also at:</span>
              {others.map((o) => (
                <button key={o.id} type="button" onClick={() => onGo(o.id)} className="rounded-[5px] bg-ink/[0.05] px-1.5 py-px font-medium hover:bg-ink/[0.1]">
                  {o.code} · {o.name}
                </button>
              ))}
            </div>
          )}
          <StandCamera poi={poi} partnerId={poi.partnerId!} shown={cameraShown} onShow={onShowCamera} />
          {partners.some(record => record.id === p.id) && <Link to={`/partners/${p.id}`} className="text-[13.5px] font-semibold text-accent hover:text-accent-hover">Open partner page →</Link>}
        </>
      )}
      {sponsoredBy && (
        <p className="text-[13px] text-muted">
          Branded by {sponsoredBy}.{" "}
          {(() => {
            const id = { BT: "p-bt", Lidl: "p-lidl", Ursus: "p-ursus" }[sponsoredBy]!;
            const record = partner(id);
            if (!demo && !record.artworkId) return null;
            return <Link to={`/partners/${record.id}`} className="font-semibold text-accent">{partnerName(id) ?? sponsoredBy} partner page →</Link>;
          })()}
        </p>
      )}
    </Card>
  );
}

function StandCamera({ poi, partnerId, shown, onShow }: { poi: Poi; partnerId: string; shown: boolean; onShow: () => void }) {
  const cam = cameraForPoi(poi.id);
  if (!cam) return null;
  const clip = DEMO_CLIPS[partnerId];
  return (
    <div className="flex flex-col gap-2.5 border-t border-ink/[0.07] pt-3">
      <div className="flex items-center gap-2">
        <Cctv className="h-4 w-4 text-muted" />
        <span className="min-w-0 flex-1 truncate font-mono text-[12.5px] font-semibold">{cam.name}</span>
        <span className={cx("inline-flex items-center gap-1.5 rounded-[5px] px-1.5 py-px text-[11.5px] font-medium", cam.live ? "bg-success/12 text-success" : "bg-danger/12 text-danger")}>
          <span className={cx("h-1.5 w-1.5 rounded-full", cam.live ? "bg-success" : "bg-danger")} />
          {cam.live ? "Live" : "Offline"}
        </span>
      </div>
      <p className="text-[12.5px] text-muted">
        {shown ? "Its picture is in the corner of the 3D view, with a box around each person it counts at the stand." : "The camera view is closed."}{" "}
        {!shown && (
          <button type="button" onClick={onShow} className="font-semibold text-accent hover:text-accent-hover">Show camera</button>
        )}
      </p>
      {clip && (
        <figure className="flex flex-col gap-1.5">
          <video
            key={clip}
            src={`/media/demo_cctv/${clip}`}
            className="aspect-video w-full rounded-lg bg-black object-cover"
            autoPlay
            muted
            loop
            playsInline
            controls
          />
          <figcaption className="text-[12px] text-muted">Recorded clip from this partner's stand camera (demo footage from the SponSURF CCTV renderer).</figcaption>
        </figure>
      )}
    </div>
  );
}
