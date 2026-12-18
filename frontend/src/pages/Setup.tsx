import { useState } from "react";
import { Plus, Power, RotateCcw, Trash2 } from "lucide-react";
import { useStore } from "../data/store";
import { useAuth } from "../context/AuthContext";
import { ASSETS, CAMERAS, CHANNELS, EVENTS, PACKAGES, SEASON, TEAM, VENUE, ZONES } from "../data/mock";
import { assetById, fmtDate, fmtEur, fmtNum, KIND_LABEL, zoneById } from "../lib/kpi";
import { Button, Card, cx, Modal, PageHeader, Pill, SectionTitle } from "../components/ui";
import { TierBadge } from "../components/Tier";
import { RON_PER_EUR, setPrefs, usePrefs } from "../lib/prefs";
import { Select } from "../components/Select";
import { AddCameraModal, PilotQuotaMeter, QuotaBanner } from "../components/CameraManagerModal";
import { useLiveCameras } from "../hooks/useLiveCameras";

const SECTIONS = [
  { id: "prefs", label: "Language & currency" },
  { id: "venue", label: "Venue & areas" },
  { id: "season", label: "Season & festivals" },
  { id: "cameras", label: "Cameras" },
  { id: "social", label: "Social accounts" },
  { id: "packages", label: "Packages & rate card" },
  { id: "team", label: "Team" },
  { id: "demo", label: "Demo data" },
] as const;
type Section = (typeof SECTIONS)[number]["id"];

export function Setup() {
  // Remembered for the tab, because changing the language redraws the whole app.
  const [sec, setSecState] = useState<Section>(() => { try { return (sessionStorage.getItem("setup-sec") as Section) || "prefs"; } catch { return "prefs"; } });
  const setSec = (v: Section) => { setSecState(v); try { sessionStorage.setItem("setup-sec", v); } catch { /* ignore */ } };
  const prefs = usePrefs();
  const { reset, notify } = useStore();
  const { isSponsor } = useAuth();
  const {
    sources,
    quota,
    brands: backendBrands,
    busySourceId,
    quotaNotice,
    setQuotaNotice,
    isQuotaFull,
    createCamera,
    toggleCameraState,
    deleteCamera,
  } = useLiveCameras();
  const [confirm, setConfirm] = useState(false);
  const [addCamOpen, setAddCamOpen] = useState(false);
  const [camAssets, setCamAssets] = useState<Record<string, string>>(() => Object.fromEntries(CAMERAS.map((c) => [c.id, c.assetId ?? ""])));

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Setup" subtitle="The things you set once a season: the venue, the festivals, what is for sale, and who measures it." />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[220px_minmax(0,1fr)]">
        <nav aria-label="Setup sections" className="flex gap-1 overflow-x-auto lg:flex-col">
          {SECTIONS.map((s) => (
            <button key={s.id} type="button" onClick={() => setSec(s.id)} aria-current={sec === s.id ? "page" : undefined} className={cx("shrink-0 rounded-md px-2.5 py-1.5 text-left text-[13.5px]", sec === s.id ? "bg-ink/[0.07] font-medium text-ink" : "text-muted hover:bg-ink/[0.04] hover:text-ink")}>
              {s.label}
            </button>
          ))}
        </nav>

        <div className="flex flex-col gap-6">
          {sec === "prefs" && (
            <Card className="flex flex-col gap-6">
              <SectionTitle title="Language & currency" sub="Only for you, in this browser. Everyone else keeps their own choice." />
              <Choice
                label="Language"
                value={prefs.lang}
                onChange={(v) => setPrefs({ lang: v })}
                options={[{ id: "en", label: "English", note: "EN" }, { id: "ro", label: "Română", note: "RO" }]}
              />
              <Choice
                label="Currency"
                value={prefs.currency}
                onChange={(v) => setPrefs({ currency: v })}
                options={[{ id: "EUR", label: "Euro", note: "€" }, { id: "RON", label: "Romanian leu", note: "lei" }]}
              />
              <p className="text-[13px] text-muted">
                Deals are kept in euro. Lei are worked out at 1 € = {RON_PER_EUR.toLocaleString(prefs.lang === "ro" ? "ro-RO" : "en-US")} lei (BNR rate, December 2026), so a fee you type in lei is saved in euro.
              </p>
            </Card>
          )}

          {sec === "venue" && (
            <Card>
              <SectionTitle title={`${VENUE.name}, ${VENUE.place}`} sub="Areas of the venue. Stands, screens and cameras are placed in these." />
              <ul className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                {ZONES.map((z) => (
                  <li key={z.id} className="flex flex-col gap-1 rounded-xl border border-ink/[0.07] p-4">
                    <span className="text-[15px] font-semibold">{z.name}</span>
                    <span className="text-[13px] text-muted">Up to {fmtNum(z.capacity)} people · {ASSETS.filter((a) => a.zoneId === z.id).length} sellable items · {CAMERAS.filter((c) => c.zoneId === z.id).length} cameras</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {sec === "season" && (
            <Card>
              <SectionTitle title={`Season ${SEASON.year}`} sub={`${fmtDate(SEASON.start)} – ${fmtDate(SEASON.end)}. Each festival gets its own reports and can be sold on its own.`} action={<Button size="sm" onClick={() => notify("Adding festivals is not part of the prototype")}>Add festival</Button>} />
              <ul className="mt-4 flex flex-col divide-y divide-ink/[0.06]">
                {EVENTS.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-3 py-3">
                    <span className="h-6 w-1.5 rounded-full" style={{ background: e.color }} />
                    <span className="min-w-[180px] flex-1 text-[14.5px] font-semibold">{e.name}</span>
                    <span className="text-[13.5px] text-muted">{fmtDate(e.start)} – {fmtDate(e.end)}</span>
                    <span className="w-[220px] truncate text-[13px] text-muted">{e.zones.map((z) => zoneById(z)?.name).join(", ")}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {sec === "cameras" && (
            <div className="flex flex-col gap-6">
              <QuotaBanner message={quotaNotice} onDismiss={() => setQuotaNotice(null)} />

              <Card>
                <SectionTitle
                  title="Live backend cameras"
                  sub="Connected RTSP, HLS, and YouTube Live feeds managed by the CV worker."
                  action={
                    <div className="flex flex-wrap items-center gap-2">
                      <PilotQuotaMeter quota={quota} />
                      {!isSponsor && (
                        <Button
                          size="sm"
                          variant="primary"
                          disabled={isQuotaFull}
                          onClick={() => {
                            if (isQuotaFull) {
                              setQuotaNotice(
                                `Pilot camera limit reached (${quota?.used ?? 5} / ${quota?.max_cameras ?? 5} slots). Turn off an active camera or upgrade your Pilot plan.`,
                              );
                              return;
                            }
                            setAddCamOpen(true);
                          }}
                        >
                          <Plus className="h-3.5 w-3.5" /> Add New Camera
                        </Button>
                      )}
                    </div>
                  }
                />
                <ul className="mt-4 flex flex-col divide-y divide-ink/[0.06]">
                  {sources.length === 0 && (
                    <li className="py-4 text-[13.5px] text-muted">
                      No backend cameras added yet. Click &ldquo;Add New Camera&rdquo; to connect a stream.
                    </li>
                  )}
                  {sources.map((src) => {
                    const isLive = src.state === "live";
                    const busy = busySourceId === src.id;
                    return (
                      <li key={src.id} className="flex flex-wrap items-center gap-3 py-3">
                        <span
                          className={cx("h-2 w-2 rounded-full", isLive ? "bg-success" : "bg-muted")}
                          aria-label={isLive ? "Live" : "Idle"}
                        />
                        <div className="flex min-w-[200px] flex-1 flex-col">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[14.5px] font-semibold">{src.name}</span>
                            <Pill tone={src.role === "stage" ? "hl" : "accent"}>
                              {src.role === "stage" ? "Stage" : "Stand"}
                            </Pill>
                          </div>
                          <span className="truncate font-mono text-[12px] text-muted">
                            {src.url || src.source_type}
                          </span>
                        </div>
                        {!isSponsor && (
                          <div className="flex shrink-0 items-center gap-2">
                            <Button
                              size="sm"
                              variant={isLive ? "secondary" : "primary"}
                              disabled={busy || (!isLive && isQuotaFull)}
                              onClick={async () => {
                                const res = await toggleCameraState(src);
                                notify(
                                  res.ok
                                    ? isLive
                                      ? `${src.name} paused`
                                      : `${src.name} is now live`
                                    : res.error || "Unable to update camera",
                                );
                              }}
                            >
                              <Power className="h-3.5 w-3.5" />
                              {isLive ? "Turn OFF" : "Turn ON"}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={busy}
                              onClick={async () => {
                                const res = await deleteCamera(src);
                                notify(res.ok ? `Deleted ${src.name}` : res.error || "Delete failed");
                              }}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </Card>

              <Card>
                <SectionTitle title="Venue camera assignments" sub="Point each venue camera at the thing it measures. Counts go to whichever partner has that item booked." />
                <ul className="mt-4 flex flex-col divide-y divide-ink/[0.06]">
                  {CAMERAS.map((c) => (
                    <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                      <span className={cx("h-2 w-2 rounded-full", c.live ? "bg-success" : "bg-danger")} aria-label={c.live ? "Live" : "Offline"} />
                      <div className="flex min-w-[200px] flex-1 flex-col">
                        <span className="text-[14.5px] font-semibold">{c.name}</span>
                        <span className="text-[12.5px] text-muted">{zoneById(c.zoneId)?.name} · {c.kind === "livestream" ? "Livestream" : "CCTV"}</span>
                      </div>
                      <div className="flex items-center gap-2 text-[13px] text-muted">
                        <span id={`meas-${c.id}`}>Measures</span>
                        <Select
                          variant="pill"
                          size="sm"
                          className="w-[240px]"
                          ariaLabelledBy={`meas-${c.id}`}
                          value={camAssets[c.id]}
                          onChange={(v) => { setCamAssets({ ...camAssets, [c.id]: v }); notify(`${c.name} now measures ${assetById(v)?.name ?? "nothing"}`); }}
                          options={[{ value: "", label: "Nothing yet" }, ...ASSETS.filter((a) => a.measuredBy === "camera" || a.measuredBy === "livestream").map((a) => ({ value: a.id, label: a.name }))]}
                        />
                      </div>
                    </li>
                  ))}
                </ul>
              </Card>
            </div>
          )}

          {sec === "social" && (
            <Card>
              <SectionTitle title="Social accounts we watch" sub="Public tagged posts on these accounts count toward partners’ social goals." action={<Button size="sm" onClick={() => notify("Connecting accounts is not part of the prototype")}>Connect account</Button>} />
              <ul className="mt-4 flex flex-col divide-y divide-ink/[0.06]">
                {CHANNELS.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="flex min-w-[200px] flex-1 flex-col">
                      <span className="text-[14.5px] font-semibold">{c.handle} <span className="font-normal text-muted">· {c.platform}</span></span>
                      <span className="text-[12.5px] text-muted">{c.watching}</span>
                    </div>
                    <Pill tone={c.status === "Scanning" ? "success" : "neutral"}>{c.status}</Pill>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {sec === "packages" && (
            <>
              <Card>
                <SectionTitle title="Packages" sub="Starting points for new deals. Each one fills in the deal builder." />
                <ul className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                  {PACKAGES.map((pk) => (
                    <li key={pk.id} className="flex flex-col gap-2 rounded-xl border border-ink/[0.07] p-4">
                      <span className="flex items-center justify-between"><span className="text-[15px] font-semibold">{pk.name}</span><TierBadge tier={pk.tier} /></span>
                      <span className="text-[13px] text-muted">{pk.description}</span>
                      <span className="text-[13px]">From {fmtEur(pk.fromPrice)} · {pk.items.map((i) => KIND_LABEL[i.kind]).join(", ")}</span>
                    </li>
                  ))}
                </ul>
              </Card>
              <Card>
                <SectionTitle title="Rate card" sub="Season prices. Booking a single festival costs 30% of the season price." />
                <table className="mt-4 w-full text-left text-[14px]">
                  <tbody className="divide-y divide-ink/[0.06]">
                    {ASSETS.map((a) => (
                      <tr key={a.id}>
                        <td className="py-2.5 pr-3 font-semibold">{a.name}</td>
                        <td className="pr-3 text-muted">{zoneById(a.zoneId)?.name}</td>
                        <td className="text-right tabular-nums">{fmtEur(a.rate)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            </>
          )}

          {sec === "team" && (
            <Card>
              <SectionTitle title="Team" action={<Button size="sm" onClick={() => notify("Invites are not part of the prototype")}>Invite</Button>} />
              <ul className="mt-4 flex flex-col divide-y divide-ink/[0.06]">
                {TEAM.map((t) => (
                  <li key={t.name} className="flex flex-wrap items-center gap-3 py-3">
                    <div className="flex flex-1 flex-col">
                      <span className="text-[14.5px] font-semibold">{t.name}</span>
                      <span className="text-[12.5px] text-muted">{t.role}</span>
                    </div>
                    <Pill>{t.access}</Pill>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {sec === "demo" && (
            <Card className="flex flex-col gap-3">
              <SectionTitle title="Demo data" sub="Changes you make in this prototype (new deals, payments, reviews) are saved in this browser only." />
              <Button variant="danger" className="self-start" onClick={() => setConfirm(true)}><RotateCcw className="h-4 w-4" /> Reset demo data</Button>
            </Card>
          )}
        </div>
      </div>

      <Modal title="Reset demo data?" open={confirm} onClose={() => setConfirm(false)} footer={<><Button onClick={() => setConfirm(false)}>Keep my changes</Button><Button variant="danger" onClick={() => { reset(); setConfirm(false); notify("Demo data reset"); }}>Reset</Button></>}>
        <p className="text-[14.5px]">New deals, payments and review answers you made will be removed. The original demo data comes back.</p>
      </Modal>

      <AddCameraModal
        open={addCamOpen}
        onClose={() => setAddCamOpen(false)}
        brands={backendBrands}
        isQuotaFull={isQuotaFull}
        quota={quota}
        onCreate={async (input) => {
          const res = await createCamera(input);
          if (res.ok && res.source) {
            notify(`Added camera ${res.source.name}`);
          }
          return res;
        }}
      />
    </div>
  );
}


/** A row of big radio buttons (segmented choice). */
function Choice<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (v: T) => void; options: { id: T; label: string; note: string }[] }) {
  return (
    <fieldset className="flex flex-col gap-2.5">
      <legend className="mb-2 text-[13px] font-medium">{label}</legend>
      <div className="flex flex-wrap gap-2.5">
        {options.map((o) => (
          <label
            key={o.id}
            className={cx(
              "flex min-w-[180px] cursor-pointer items-center gap-2.5 rounded-lg border px-3 py-2 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-accent",
              value === o.id ? "border-ink/60 ring-1 ring-ink/60" : "border-line hover:border-ink/25",
            )}
          >
            <input type="radio" name={label} value={o.id} checked={value === o.id} onChange={() => onChange(o.id)} className="sr-only" />
            <span className={cx("grid h-7 min-w-7 place-items-center rounded-md px-1.5 font-mono text-[11.5px] font-medium", value === o.id ? "bg-ink text-bg" : "bg-ink/[0.06] text-ink")}>{o.note}</span>
            <span className="text-[13.5px] font-medium">{o.label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
