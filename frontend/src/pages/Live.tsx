import { useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Power, RotateCw, Trash2, VideoOff } from "lucide-react";
import { useStore } from "../data/store";
import { useAuth } from "../context/AuthContext";
import { ASSETS, CAMERAS } from "../data/mock";
import { activeDeals, assetById, fmtNum, zoneById } from "../lib/kpi";
import { BrandMark, Button, Card, Frame, PageHeader, Pill, SectionTitle, Stat } from "../components/ui";
import { Select } from "../components/Select";
import { Gauge, level, useStandCrowding, type StandRow } from "../components/Crowding";
import { isRemoteLiveStream, RemoteStreamPreview } from "../components/RemoteStreamPreview";
import { AddCameraModal, PilotQuotaMeter, QuotaBanner } from "../components/CameraManagerModal";
import { useLiveCameras } from "../hooks/useLiveCameras";

export function Live() {
  const { deals, partner, notify, queueCount, demo, live: backend } = useStore();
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
    updateSourceInState,
  } = useLiveCameras();

  const [restarting, setRestarting] = useState<string[]>([]);
  const [addOpen, setAddOpen] = useState(false);

  // Real backend Stand cameras with remote streams (RTSP / HLS / YouTube Live)
  const liveBackendStands = sources.filter(
    (s) => s.role !== "stage" && isRemoteLiveStream(s),
  );
  const activeBackendStands = liveBackendStands.filter((s) => s.state === "live");

  // Demo simulated stand cameras for unassigned NIBIRU stands
  const simulated = demo && !liveBackendStands.length;
  const standCams = (simulated ? CAMERAS : []).filter((c) => ASSETS.find((a) => a.id === c.assetId)?.kind === "stand");
  const live = standCams.filter((c) => c.live || restarting.includes(c.id));
  const off = standCams.filter((c) => !c.live && !restarting.includes(c.id));
  const owners = (assetId?: string) =>
    activeDeals(deals).find((d) => d.deliverables.some((x) => x.assetId === assetId && x.scope === "season"));

  const [area, setArea] = useState("all");
  const stands = useStandCrowding(deals);
  const areas = [...new Set(stands.map((r) => r.area))];
  // One row per brand: all of its stands added together (stands without a brand are left out).
  const brands = Object.values(
    stands
      .filter((r) => r.partnerId && (area === "all" || r.area === area))
      .reduce<Record<string, { partnerId: string; people: number; capacity: number; trend: number; stands: StandRow[] }>>(
        (acc, r) => {
          const b = (acc[r.partnerId!] ??= {
            partnerId: r.partnerId!,
            people: 0,
            capacity: 0,
            trend: 0,
            stands: [],
          });
          b.people += r.people;
          b.capacity += r.capacity;
          b.trend += r.trend;
          b.stands.push(r);
          return acc;
        },
        {},
      ),
  ).sort((a, b) => simulated ? b.people / b.capacity - a.people / a.capacity : b.people - a.people);
  const counts = { Packed: 0, Busy: 0, Quiet: 0 } as Record<string, number>;
  if (simulated) brands.forEach((b) => counts[level((b.people / b.capacity) * 100).label]++);
  const atStands = stands.reduce((n, r) => n + r.people, 0);

  const handleOpenAdd = () => {
    if (isQuotaFull) {
      setQuotaNotice(
        `Pilot camera limit reached (${quota?.used ?? 5} / ${quota?.max_cameras ?? 5} slots). Turn off an active camera or upgrade your Pilot plan to add more.`,
      );
      return;
    }
    setAddOpen(true);
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Stands"
        subtitle="Right now at NIBIRU: live stand cameras with interactive 4-corner dwell perimeters, how many people are at each brand stand and how many stop to interact."
        actions={
          <>
            <PilotQuotaMeter quota={quota} />
            {!isSponsor && (
              <Button variant="primary" onClick={handleOpenAdd} disabled={isQuotaFull}>
                <Plus className="h-4 w-4" /> Add New Camera
              </Button>
            )}
          </>
        }
      />

      <QuotaBanner message={quotaNotice} onDismiss={() => setQuotaNotice(null)} />

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat
          label="Stand cameras live"
          value={live.length + activeBackendStands.length}
          unit={`of ${standCams.length + liveBackendStands.length}`}
          tone={off.length ? "warn" : "good"}
          note={
            liveBackendStands.length > 0
              ? `${activeBackendStands.length} live stand feeds`
              : off.length
                ? `${off.length} offline`
                : simulated ? "All streaming" : "No stand feeds"
          }
        />
        <Stat label="People at stands now" value={fmtNum(atStands)} note={`At ${stands.length} stands and pitches`} />
        <Stat
          label={simulated ? "Stopped to interact, last hour" : "Counted visitors"}
          value={fmtNum(simulated ? Math.round(atStands * 1.9) : backend.readings.filter(s => s.role === "stand").reduce((n, r) => n + r.counted_visitors, 0))}
          note={simulated ? "Stayed 5 s or more at a stand" : "Current camera sessions"}
        />
        <Stat label="Waiting for review" value={queueCount} to="/review" note="Camera detections and social posts" />
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="flex flex-col gap-5">
          {liveBackendStands.length > 0 && (
            <div className="flex flex-col gap-3">
              <SectionTitle
                title="Live backend stand cameras"
                sub="Real RTSP / HLS / YouTube streams with live CV telemetry and draggable 4-corner dwell perimeters."
              />
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {liveBackendStands.map((src) => {
                  const isLive = src.state === "live";
                  const brandName =
                    src.brand_name || backendBrands.find((b) => b.id === src.brand_id)?.name || null;
                  const busy = busySourceId === src.id;
                  return (
                    <Card key={src.id} className="flex flex-col gap-3 !p-3">
                      {isLive ? (
                        <RemoteStreamPreview
                          source={src}
                          brandName={brandName}
                          editablePerimeter={!isSponsor}
                          onSourceUpdated={updateSourceInState}
                        />
                      ) : (
                        <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded border border-line bg-surface-2 px-4 text-center">
                          <VideoOff className="h-5 w-5 text-muted" />
                          <span className="text-[13px] font-medium">Stream paused</span>
                          <span className="text-[12px] text-muted">
                            Turn ON to connect live CV telemetry &amp; 4-corner perimeter editor.
                          </span>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                        <div className="flex min-w-0 flex-1 flex-col leading-tight">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-[13.5px] font-semibold">{src.name}</span>
                            <Pill tone={isLive ? "success" : "neutral"}>{src.state}</Pill>
                          </div>
                          {brandName && <span className="text-[12px] text-muted">{brandName}</span>}
                        </div>
                        {!isSponsor && (
                          <div className="flex shrink-0 items-center gap-1.5">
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
                                    : res.error || "Unable to toggle camera",
                                );
                              }}
                            >
                              <Power className="h-3.5 w-3.5" />
                              {isLive ? "OFF" : "ON"}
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
                      </div>
                    </Card>
                  );
                })}
              </div>
            </div>
          )}

          {simulated && <div className="flex flex-col gap-4">
            <SectionTitle
              title="Simulated venue stand cameras"
              sub="Demo NIBIRU stand views for unassigned pitches. Boxes are people the camera counts at the stand."
            />
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {live.map((c, i) => {
                const d = owners(c.assetId);
                return (
                  <div key={c.id} className="flex flex-col gap-1.5">
                    <Frame hue={(i * 53 + 200) % 360} live label={`${88 + (i % 9)}% sure`} />
                    <div className="flex items-center gap-2">
                      {d && <BrandMark partner={partner(d.partnerId)} size={20} />}
                      <span className="truncate text-[13.5px] font-semibold">{c.name}</span>
                    </div>
                    <span className="text-[12px] text-muted">
                      {zoneById(c.zoneId)?.name} · {assetById(c.assetId)?.name}
                    </span>
                  </div>
                );
              })}
            </div>
            {off.length > 0 && (
              <Card>
                <SectionTitle
                  title="Offline"
                  sub="These cameras are not counting. Their partners’ numbers will be low."
                />
                <ul className="mt-3 flex flex-col divide-y divide-ink/[0.06]">
                  {off.map((c) => {
                    const d = owners(c.assetId);
                    return (
                      <li key={c.id} className="flex flex-wrap items-center gap-3 py-3">
                        <VideoOff className="h-4 w-4 text-danger" />
                        <div className="flex min-w-[180px] flex-1 flex-col">
                          <span className="text-[14px] font-semibold">{c.name}</span>
                          <span className="text-[12.5px] text-muted">
                            No signal since 19:12
                            {d && ` · affects ${partner(d.partnerId).name}`}
                          </span>
                        </div>
                        <Button
                          size="sm"
                          onClick={() => {
                            setRestarting((r) => [...r, c.id]);
                            notify(`${c.name} is back online`);
                          }}
                        >
                          <RotateCw className="h-4 w-4" /> Restart
                        </Button>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            )}
          </div>}
        </div>

        <Card className="flex flex-col gap-3 xl:sticky xl:top-24 xl:max-h-[calc(100vh-8rem)] xl:self-start">
          <SectionTitle
            title="Brands right now"
            sub="How full each brand’s stands are, all together. Busiest first."
          />
          <div className="flex flex-wrap items-center gap-2">
            <Select
              variant="pill"
              ariaLabel="Filter by area"
              value={area}
              onChange={setArea}
              className="min-w-0 flex-1"
              options={[{ value: "all", label: "All areas" }, ...areas.map((a) => ({ value: a, label: a }))]}
            />
          </div>
          {simulated && <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12.5px] text-muted">
            {(["Packed", "Busy", "Quiet"] as const).map((l) => (
              <span key={l} className="inline-flex items-center gap-1.5">
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ background: level(l === "Packed" ? 90 : l === "Busy" ? 60 : 10).color }}
                />
                <span>{l}</span> <span className="font-semibold text-ink tabular-nums">{counts[l]}</span>
              </span>
            ))}
          </div>}
          <ul className="-mx-2 flex flex-col overflow-y-auto">
            {brands.map((b) => {
              const pct = b.capacity ? Math.round((b.people / b.capacity) * 100) : null;
              const p = partner(b.partnerId);
              const where = [...new Set(b.stands.map((r) => r.area))].join(", ");
              return (
                <li key={b.partnerId}>
                  <Link
                    to={`/partners/${b.partnerId}`}
                    className="flex items-center gap-3 rounded-xl px-2 py-2 hover:bg-ink/[0.04] focus-visible:bg-ink/[0.04]"
                  >
                    {pct !== null && <Gauge pct={pct} />}
                    <BrandMark partner={p} size={24} />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-[13.5px] font-semibold">{p.name}</span>
                      <span className="truncate text-[12px] text-muted">
                        {b.stands.length === 1 ? "1 stand" : `${b.stands.length} stands`} · {where}
                      </span>
                    </div>
                    <span
                      className="w-[56px] shrink-0 text-right text-[12px] text-muted tabular-nums"
                      title={b.people + " people"}
                    >
                      <span className="font-semibold text-ink">{b.people}</span>
                      {b.trend > 0 ? " ↑" : b.trend < 0 ? " ↓" : ""}
                      {b.capacity ? <><br />/ {b.capacity}</> : " now"}
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
          <Link to="/review" className="text-[13.5px] font-semibold text-accent">
            Review uncertain detections
          </Link>
        </Card>
      </div>

      <AddCameraModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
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
