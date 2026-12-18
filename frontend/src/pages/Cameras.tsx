import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Plus, Power, Radio, RotateCw, Send, Trash2, Video } from "lucide-react";
import { useStore } from "../data/store";
import { useAuth } from "../context/AuthContext";
import { CAM_HEALTH, CAM_STATE_LABEL, type CamHealth, type CamState } from "../data/health";
import { BrandMark, Button, Card, cx, Empty, inputCls, PageHeader, Pill, SectionTitle, Stat } from "../components/ui";
import { Select } from "../components/Select";
import { isRemoteLiveStream, RemoteStreamPreview } from "../components/RemoteStreamPreview";
import { AddCameraModal, PilotQuotaMeter, QuotaBanner } from "../components/CameraManagerModal";
import { useLiveCameras } from "../hooks/useLiveCameras";
import type { MediaSource } from "../types/contracts";

const DOT: Record<CamState, string> = { live: "bg-success", degraded: "bg-warning", offline: "bg-danger" };
const TEXT: Record<CamState, string> = { live: "text-success", degraded: "text-warning", offline: "text-danger" };
type Filter = "all" | CamState;

/** Camera health & live backend camera fleet management (5-camera Pilot cap + perimeter editor). */
export function Cameras() {
  const { notify, demo, live } = useStore();
  const { isSponsor } = useAuth();
  const {
    sources,
    quota,
    brands,
    busySourceId,
    quotaNotice,
    setQuotaNotice,
    isQuotaFull,
    createCamera,
    toggleCameraState,
    deleteCamera,
    updateSourceInState,
  } = useLiveCameras();

  const [filter, setFilter] = useState<Filter>("all");
  const [kind, setKind] = useState("all");
  const [q, setQ] = useState("");
  const [addOpen, setAddOpen] = useState(false);

  const n = (s: CamState) => CAM_HEALTH.filter((c) => c.state === s).length;
  const problems = CAM_HEALTH.filter((c) => c.state !== "live").sort((a, b) =>
    a.state === b.state ? 0 : a.state === "offline" ? -1 : 1,
  );
  const avgUptime = CAM_HEALTH.reduce((s, c) => s + c.uptime, 0) / CAM_HEALTH.length;
  const brandsHit = new Set(problems.flatMap((c) => c.partnerIds)).size;

  const list = useMemo(
    () =>
      CAM_HEALTH.filter((c) => (filter === "all" || c.state === filter) && (kind === "all" || c.kind === kind)).filter(
        (c) => `${c.name} ${c.where}`.toLowerCase().includes(q.toLowerCase()),
      ),
    [filter, kind, q],
  );

  const venueDemo = demo && !sources.length && !live.snapshot?.sources.length;
  const liveBackendCount = sources.filter((s) => s.state === "live").length;
  const remoteSources = sources.filter(isRemoteLiveStream);
  const otherBackendSources = sources.filter((s) => !isRemoteLiveStream(s));

  const resolveBrandName = (src: MediaSource): string | null => {
    if (src.brand_name?.trim()) return src.brand_name.trim();
    if (!src.brand_id) return null;
    return brands.find((b) => b.id === src.brand_id)?.name ?? null;
  };

  const handleOpenAdd = () => {
    if (isQuotaFull) {
      setQuotaNotice(
        `Pilot camera limit reached (${quota?.used ?? 5} / ${quota?.max_cameras ?? 5} slots). Turn off an active camera or upgrade your Pilot plan to add more.`,
      );
      return;
    }
    setAddOpen(true);
  };

  const handleToggle = async (src: MediaSource) => {
    const res = await toggleCameraState(src);
    if (res.ok) {
      notify(src.state === "live" ? `${src.name} paused` : `${src.name} is now live`);
    } else if (res.error) {
      notify(res.error);
    }
  };

  const handleDelete = async (src: MediaSource) => {
    const res = await deleteCamera(src);
    if (res.ok) {
      notify(`Deleted camera ${src.name}`);
    } else if (res.error) {
      notify(res.error);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Cameras"
        subtitle="Every camera that counts something for a partner: live RTSP/HLS/YouTube feeds, 4-corner stand perimeters, uptime health, and Pilot slot usage."
        actions={
          <>
            <PilotQuotaMeter quota={quota} />
            {venueDemo && <span className="hidden items-center gap-1.5 text-[12.5px] text-muted sm:inline-flex">
              <Radio className="h-3.5 w-3.5" /> Ops desk: radio channel 3
            </span>}
            {!isSponsor && (
              <Button
                variant="primary"
                onClick={handleOpenAdd}
                disabled={isQuotaFull}
              >
                <Plus className="h-4 w-4" /> Add New Camera
              </Button>
            )}
          </>
        }
      />

      <QuotaBanner message={quotaNotice} onDismiss={() => setQuotaNotice(null)} />

      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {venueDemo ? <>
        <Stat
          label="Live"
          value={n("live") + liveBackendCount}
          unit={`of ${CAM_HEALTH.length + sources.length}`}
          tone={n("live") === CAM_HEALTH.length ? "good" : undefined}
          note={sources.length > 0 ? `${liveBackendCount} live backend · ${n("live")} venue` : "Sending pictures now"}
        />
        <Stat
          label="Need a look"
          value={n("degraded")}
          tone={n("degraded") ? "warn" : "good"}
          note={n("degraded") ? "Working, but counting less" : "None"}
        />
        <Stat
          label="Offline"
          value={n("offline")}
          tone={n("offline") ? "bad" : "good"}
          note={brandsHit ? `${brandsHit} brands undercounted` : "None"}
        />
        <Stat
          label="Uptime this season"
          value={`${avgUptime.toFixed(1)}%`}
          note="Average of all cameras"
        />
        </> : <>
          <Stat label="Live" value={liveBackendCount} unit={"of " + sources.length} note="Sources switched on" />
          <Stat label="Connected" value={live.readings.filter(s => s.connected).length} note="Receiving remote video" />
          <Stat label="Stand cameras" value={sources.filter(s => s.role !== "stage").length} />
          <Stat label="Stage cameras" value={sources.filter(s => s.role === "stage").length} />
        </>}
      </div>

      {/* Real Backend Live Cameras (WebRTC / MJPEG / Pooled JPEG + Interactive 4-Corner Perimeter Editor) */}
      <Card className="flex flex-col gap-4">
        <SectionTitle
          title={`Live Pilot Camera Feeds (${sources.length})`}
          sub="Real backend RTSP, HLS, and YouTube Live sources. Drag the 4 perimeter corners on Stand cameras to set the visitor dwell zone."
          action={
            !isSponsor ? (
              <Button size="sm" onClick={handleOpenAdd} disabled={isQuotaFull}>
                <Plus className="h-3.5 w-3.5" /> Add New Camera
              </Button>
            ) : undefined
          }
        />

        {sources.length === 0 ? (
          <Empty
            title="No live backend cameras configured yet"
            action={
              !isSponsor ? (
                <Button variant="primary" onClick={handleOpenAdd} disabled={isQuotaFull}>
                  <Plus className="h-4 w-4" /> Add New Camera
                </Button>
              ) : undefined
            }
          >
            Connect an RTSP, HLS, or YouTube Live stream to run live CV person dwell or stage logo analysis.
          </Empty>
        ) : (
          <div className="flex flex-col gap-5">
            {remoteSources.length > 0 && (
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {remoteSources.map((src) => {
                  const isLive = src.state === "live";
                  const brandName = resolveBrandName(src);
                  const busy = busySourceId === src.id;
                  return (
                    <div
                      key={src.id}
                      className="flex flex-col gap-3 rounded-lg border border-line bg-surface-2/40 p-3"
                    >
                      {isLive ? (
                        <RemoteStreamPreview
                          source={src}
                          brandName={brandName}
                          editablePerimeter={!isSponsor && src.role !== "stage"}
                          onSourceUpdated={updateSourceInState}
                        />
                      ) : (
                        <div className="flex aspect-video w-full flex-col items-center justify-center gap-2 rounded border border-line bg-surface px-4 text-center">
                          <Video className="h-5 w-5 text-muted" />
                          <span className="text-[13px] font-medium">Stream paused</span>
                          <span className="text-[12px] text-muted">
                            Turn ON to connect live {src.role === "stage" ? "logo/OCR" : "CV & perimeter"} monitoring.
                          </span>
                        </div>
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                        <div className="flex min-w-0 flex-1 flex-col leading-tight">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={cx(
                                "h-2 w-2 shrink-0 rounded-full",
                                isLive ? "bg-success" : src.state === "error" ? "bg-danger" : "bg-muted",
                              )}
                            />
                            <span className="truncate text-[14px] font-semibold">{src.name}</span>
                            <Pill tone={src.role === "stage" ? "hl" : "accent"}>
                              {src.role === "stage" ? "Stage" : "Stand"}
                            </Pill>
                            {brandName && <Pill tone="neutral">{brandName}</Pill>}
                          </div>
                          {src.url && (
                            <span className="mt-0.5 truncate font-mono text-[11.5px] text-muted">
                              {src.url}
                            </span>
                          )}
                        </div>
                        {!isSponsor && (
                          <div className="flex shrink-0 items-center gap-2">
                            <Button
                              size="sm"
                              variant={isLive ? "secondary" : "primary"}
                              disabled={busy || (!isLive && isQuotaFull)}
                              onClick={() => void handleToggle(src)}
                            >
                              <Power className="h-3.5 w-3.5" />
                              {isLive ? "Turn OFF" : "Turn ON"}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={busy}
                              onClick={() => void handleDelete(src)}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Delete
                            </Button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {otherBackendSources.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="text-[12.5px] font-medium text-muted">
                  Other camera sources ({otherBackendSources.length})
                </span>
                <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                  {otherBackendSources.map((src) => {
                    const isLive = src.state === "live";
                    const brandName = resolveBrandName(src);
                    const busy = busySourceId === src.id;
                    return (
                      <li
                        key={src.id}
                        className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                      >
                        <div className="flex min-w-[200px] flex-1 items-center gap-3">
                          <Video className="h-4 w-4 shrink-0 text-muted" />
                          <div className="flex min-w-0 flex-col leading-tight">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={cx(
                                  "h-2 w-2 shrink-0 rounded-full",
                                  isLive ? "bg-success" : "bg-muted",
                                )}
                              />
                              <span className="truncate text-[13.5px] font-semibold">{src.name}</span>
                              <Pill tone={src.role === "stage" ? "hl" : "accent"}>
                                {src.role === "stage" ? "Stage" : "Stand"}
                              </Pill>
                              {brandName && <Pill tone="neutral">{brandName}</Pill>}
                            </div>
                            <span className="truncate font-mono text-[11.5px] text-muted">
                              {src.url || src.source_type}
                            </span>
                          </div>
                        </div>
                        {!isSponsor && (
                          <div className="flex shrink-0 items-center gap-2">
                            <Button
                              size="sm"
                              variant={isLive ? "secondary" : "primary"}
                              disabled={busy || (!isLive && isQuotaFull)}
                              onClick={() => void handleToggle(src)}
                            >
                              <Power className="h-3.5 w-3.5" />
                              {isLive ? "ON" : "OFF"}
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              disabled={busy}
                              onClick={() => void handleDelete(src)}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </Button>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>
        )}
      </Card>

      {venueDemo && <>
      {problems.length > 0 && (
        <Card pad={false}>
          <div className="p-4 sm:p-5">
            <SectionTitle
              title="Fix first"
              sub="Offline cameras first, then the ones counting less than they should."
            />
          </div>
          <ul className="flex flex-col border-t border-line">
            {problems.map((c) => (
              <li
                key={c.id}
                className="flex flex-col gap-3 border-b border-line px-4 py-3.5 last:border-0 sm:flex-row sm:items-center sm:px-5"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className={cx("h-2 w-2 shrink-0 rounded-full", DOT[c.state])} aria-hidden="true" />
                    <span className="font-mono text-[12.5px] font-medium">{c.name}</span>
                    <span className={cx("text-[12px] font-medium", TEXT[c.state])}>{CAM_STATE_LABEL[c.state]}</span>
                    <span className="text-[12px] text-muted">· last frame {c.lastFrame}</span>
                  </span>
                  <span className="text-[13.5px]">{c.issue}</span>
                  <span className="text-[12.5px] text-muted">
                    {c.where} · Fix: {c.fix}
                  </span>
                </div>
                <Feeds ids={c.partnerIds} />
                <div className="flex shrink-0 gap-2">
                  <Button size="sm" onClick={() => notify(`Restart sent to ${c.name}`)}>
                    <RotateCw className="h-3.5 w-3.5" /> Restart
                  </Button>
                  <Button size="sm" onClick={() => notify(`Sent to the ops desk: ${c.name}`)}>
                    <Send className="h-3.5 w-3.5" /> Send to ops
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div role="tablist" aria-label="Camera state" className="flex rounded-md border border-line bg-surface-2 p-0.5">
            {(["all", "live", "degraded", "offline"] as const).map((f) => (
              <button
                key={f}
                role="tab"
                type="button"
                aria-selected={filter === f}
                onClick={() => setFilter(f)}
                className={cx(
                  "flex h-7 items-center gap-1.5 rounded-[5px] px-3 text-[12.5px] font-medium transition-colors",
                  filter === f
                    ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-line"
                    : "text-muted hover:text-ink",
                )}
              >
                {f !== "all" && <span className={cx("h-1.5 w-1.5 rounded-full", DOT[f])} aria-hidden="true" />}
                {f === "all" ? "All" : CAM_STATE_LABEL[f]}
                <span className="font-mono text-[11px] text-muted tabular-nums">
                  {f === "all" ? CAM_HEALTH.length : n(f)}
                </span>
              </button>
            ))}
          </div>
          <Select
            size="sm"
            variant="pill"
            ariaLabel="Camera type"
            value={kind}
            onChange={setKind}
            options={[
              { value: "all", label: "All types" },
              ...["Stand camera", "CCTV", "Webcam", "Livestream"].map((k) => ({ value: k, label: k })),
            ]}
          />
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Find a camera or place"
            aria-label="Find a camera"
            className={cx(inputCls, "h-8 max-w-[240px]")}
          />
        </div>

        {list.length === 0 ? (
          <Empty title="No cameras here">Try another filter.</Empty>
        ) : (
          <Card pad={false} className="overflow-x-auto">
            <table className="w-full min-w-[920px] border-separate border-spacing-0 text-left text-[13px]">
              <thead>
                <tr className="text-[12px] text-muted [&>th]:border-b [&>th]:border-line [&>th]:bg-surface-2/60 [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal">
                  <th className="pl-4">Camera</th>
                  <th>Counts for</th>
                  <th>Last 24 hours</th>
                  <th className="text-right">Uptime</th>
                  <th className="text-right">FPS</th>
                  <th>Last frame</th>
                  <th className="pr-4">Status</th>
                </tr>
              </thead>
              <tbody>
                {list.map((c) => (
                  <tr
                    key={c.id}
                    className="hover:bg-surface-2/60 [&>td]:border-b [&>td]:border-line [&>td]:px-3 [&>td]:py-2.5 last:[&>td]:border-0"
                  >
                    <td className="pl-4">
                      <span className="flex flex-col leading-tight">
                        <span className="font-mono text-[12.5px] font-medium">{c.name}</span>
                        <span className="text-[12px] text-muted">
                          {c.kind} · {c.where} · {c.link}
                        </span>
                      </span>
                    </td>
                    <td>
                      <Feeds ids={c.partnerIds} />
                    </td>
                    <td>
                      <Strip hours={c.hours} />
                    </td>
                    <td className={cx("text-right font-mono text-[12.5px] tabular-nums", c.uptime < 90 && "text-warning")}>
                      {c.uptime.toFixed(1)}%
                    </td>
                    <td className="text-right font-mono text-[12.5px] text-muted tabular-nums">{c.fps || "–"}</td>
                    <td className="font-mono text-[12px] whitespace-nowrap text-muted">{c.lastFrame}</td>
                    <td className="pr-4">
                      <span
                        className={cx(
                          "inline-flex items-center gap-1.5 text-[12.5px] font-medium whitespace-nowrap",
                          TEXT[c.state],
                        )}
                      >
                        <span className={cx("h-1.5 w-1.5 rounded-full", DOT[c.state])} aria-hidden="true" />
                        {CAM_STATE_LABEL[c.state]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
        <p className="text-[12px] text-muted">
          Stand cameras on the Promenade can be moved or re-pointed from the{" "}
          <Link to="/" className="underline underline-offset-2 hover:text-ink">
            Promenade map
          </Link>
          .
        </p>
      </div>

      </>}
      <AddCameraModal
        open={addOpen}
        onClose={() => setAddOpen(false)}
        brands={brands}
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

function Feeds({ ids }: { ids: string[] }) {
  const { partner } = useStore();
  if (!ids.length) return <span className="text-[12px] text-muted">No partner yet</span>;
  return (
    <span className="flex items-center gap-1.5">
      <span className="flex -space-x-1">
        {ids.slice(0, 3).map((id) => (
          <Link key={id} to={`/partners/${id}`} title={partner(id).name}>
            <BrandMark partner={partner(id)} size={22} />
          </Link>
        ))}
      </span>
      {ids.length > 3 && <span className="text-[12px] text-muted">+{ids.length - 3}</span>}
    </span>
  );
}

/** 24 small blocks, one per hour: green up, amber shaky, red down. */
function Strip({ hours }: { hours: CamHealth["hours"] }) {
  const down = hours.filter((h) => h === 0).length;
  return (
    <span
      className="flex h-4 items-stretch gap-px"
      role="img"
      aria-label={`Last 24 hours: ${24 - down} hours up, ${down} down`}
    >
      {hours.map((h, i) => (
        <span
          key={i}
          className={cx("w-[5px] rounded-[1px]", h === 1 ? "bg-success/70" : h > 0 ? "bg-warning/80" : "bg-danger/70")}
        />
      ))}
    </span>
  );
}
