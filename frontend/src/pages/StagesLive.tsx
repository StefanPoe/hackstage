import { useChannels } from "../data/useChannels";
import { request } from "../data/backend";
import type { DetectionEvent, LivestreamTimestamp, MediaSource, StreamTelemetry } from "../types/contracts";
import { RemoteStreamPreview, isRemoteLiveStream } from "../components/RemoteStreamPreview";
import { MediaImage } from "../components/MediaImage";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ExternalLink, MonitorPlay, RotateCw, VideoOff } from "lucide-react";
import { useStore } from "../data/store";
import { AD_SLOTS, fmtClock, LIVESTREAM, STAGE_SCREENS, STREAM_HITS, STREAM_VIEWERS, type StageScreen } from "../data/media";
import { activeDeals, fmtDate, fmtNum, fmtValue, pace, PACE_LABEL, PACE_STYLE } from "../lib/kpi";
import { BrandMark, Button, Card, cx, Frame, PageHeader, Pill, SectionTitle, Stat, Tabs } from "../components/ui";
import { fmtShort } from "./Social";

type Tab = "stages" | "live";

export function StagesLive() {
  const [tab, setTab] = useState<Tab>("stages");
  const { live } = useStore();
  const stages = live.snapshot!.sources.filter(s => s.role === "stage");
  const { data, error } = useChannels<LivestreamTimestamp>("livestream-timestamps");
  const streams = data?.channels.filter(c => c.platform === "youtube") ?? [];
  const demo = tab === "stages" ? !stages.length : data && !streams.length && !data.items.length;
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Stages + Live"
        subtitle="Ads on stage screens, read by the cameras pointing at them, and brands seen in the YouTube livestream."
      />
      <Tabs
        label="Stages or livestream"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: "stages", label: `Stage screens (${stages.length || STAGE_SCREENS.length})` },
          { id: "live", label: "YouTube livestream" },
        ]}
      />
      {demo && <p className="text-sm text-muted">NIBIRU demo · No {tab === "stages" ? "stage cameras" : "livestreams"} yet.</p>}
      {tab === "stages" ? (demo ? <Stages /> : <div className="grid gap-6 xl:grid-cols-2">
        {stages.map(source => <StageCamera key={source.id} source={source} />)}
      </div>) : <>
        {error && <p role="alert">{error}</p>}
        {demo ? <Livestream /> : data && <Card>
          <SectionTitle title="Livestream detections" sub={streams.map(c => c.display_name).join(" · ")} />
          {!data.items.length && <p className="mt-4 text-sm text-muted">No brands detected yet.</p>}
          {data.items.map(item => {
            const url = item.deep_link_url || item.livestream_url;
            return <div key={item.id} className="flex items-center gap-3 border-b border-line py-3 text-sm">
              <Pill>{item.timestamp_label}</Pill>
              <span className="flex-1">{item.brand_name} · {item.livestream_title}</span>
              <span>{item.method} · {Math.round(item.confidence * 100)}%</span>
              {/^https?:\/\//i.test(url) && <a href={url} target="_blank" rel="noreferrer" aria-label="View timestamp"><ExternalLink size={16} /></a>}
            </div>;
          })}
        </Card>}
      </>}
    </div>
  );
}

const STATE: Record<StageScreen["state"], { label: string; tone: "success" | "neutral" | "danger" }> = {
  live: { label: "Watching", tone: "success" },
  idle: { label: "Stage dark", tone: "neutral" },
  offline: { label: "Camera offline", tone: "danger" },
};

function Stages() {
  const { partner, notify } = useStore();
  const [restarted, setRestarted] = useState<string[]>([]);
  const screens = STAGE_SCREENS.map((s) => (restarted.includes(s.id) ? { ...s, state: "live" as const, note: "Back online" } : s));
  const tonight = AD_SLOTS.filter((a) => a.playsTonight > 0);
  const seen = tonight.reduce((s, a) => s + a.seenSeconds, 0);
  const expected = tonight.reduce((s, a) => s + a.expectedSeconds, 0);
  const watching = screens.filter((s) => s.state === "live").length;

  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Screens being watched" value={watching} unit={`of ${screens.length}`} tone={screens.some((s) => s.state === "offline") ? "warn" : "good"} note={screens.some((s) => s.state === "offline") ? "1 camera offline" : "All cameras on"} />
        <Stat label="Ad time seen tonight" value={fmtValue(seen, "s")} note={`Booked by now: ${fmtValue(expected, "s")}`} />
        <Stat label="Delivered vs. booked" value={`${Math.round((seen / Math.max(1, expected)) * 100)}%`} tone={seen / expected >= 0.9 ? "good" : "warn"} note="Seconds the camera saw ÷ seconds booked" />
        <Stat label="Brands in rotation" value={new Set(AD_SLOTS.map((a) => a.partnerId)).size} note={`On ${screens.length} stage screens`} />
      </div>

      <div className="flex flex-col gap-4">
        {screens.map((sc) => {
          const slots = AD_SLOTS.filter((a) => a.screenId === sc.id);
          const now = sc.nowShowing ? partner(sc.nowShowing) : null;
          return (
            <Card key={sc.id} pad={false} className="grid grid-cols-1 overflow-hidden lg:grid-cols-[340px_minmax(0,1fr)]">
              <div className="flex flex-col gap-3 border-b border-line p-4 lg:border-r lg:border-b-0">
                <div className="relative">
                  {sc.state === "offline" ? (
                    <div className="flex aspect-video flex-col items-center justify-center gap-2 rounded-md bg-[#111] text-[12px] text-white/70">
                      <VideoOff className="h-5 w-5" /> No signal
                    </div>
                  ) : (
                    <Frame hue={sc.hue} live={sc.state === "live"} box={sc.state === "live"} label={sc.state === "live" ? `Reading screen · ${92 + (sc.hue % 6)}% sure` : "Screen off"} />
                  )}
                  {now && sc.state === "live" && (
                    <span className="absolute top-2 right-2 flex items-center gap-1.5 rounded-md bg-black/60 py-1 pr-2 pl-1 text-[11px] text-white">
                      <BrandMark partner={now} size={18} /> On screen now
                    </span>
                  )}
                </div>
                <div className="flex items-start gap-2">
                  <div className="flex min-w-0 flex-1 flex-col">
                    <span className="text-[14px] font-semibold">{sc.stage}</span>
                    <span className="text-[12.5px] text-muted">{sc.screen} · {sc.camera}</span>
                  </div>
                  <Pill tone={STATE[sc.state].tone}>{STATE[sc.state].label}</Pill>
                </div>
                <div className="flex items-center justify-between gap-2 text-[12.5px] text-muted">
                  <span>{sc.note}</span>
                  {sc.state === "offline" && (
                    <Button size="sm" onClick={() => { setRestarted((r) => [...r, sc.id]); notify(`${sc.camera} is back online`); }}><RotateCw /> Restart</Button>
                  )}
                </div>
                <span className="font-mono text-[11.5px] text-muted">Loop {sc.loopSeconds} s · {slots.length} ads</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full min-w-[520px] border-separate border-spacing-0 text-left text-[13px]">
                  <thead>
                    <tr className="text-[12px] text-muted [&>th]:border-b [&>th]:border-line [&>th]:bg-surface-2/60 [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal [&>th]:whitespace-nowrap">
                      <th className="pl-4">Ad in rotation</th><th className="text-right">Booked / loop</th><th className="text-right">Plays tonight</th><th className="w-[34%]">Seen vs. booked</th><th className="pr-4 text-right">Seen</th>
                    </tr>
                  </thead>
                  <tbody>
                    {slots.map((a) => {
                      const p = partner(a.partnerId);
                      const r = a.expectedSeconds ? a.seenSeconds / a.expectedSeconds : 0;
                      const tone = a.playsTonight === 0 ? "bg-ink/20" : r >= 0.9 ? "bg-success" : r >= 0.7 ? "bg-warning" : "bg-danger";
                      return (
                        <tr key={a.partnerId} className="hover:bg-surface-2/60 [&>td]:border-b [&>td]:border-line [&>td]:px-3 [&>td]:py-2 last:[&>td]:border-0">
                          <td className="pl-4"><Link to={`/partners/${p.id}`} className="flex items-center gap-2 font-medium hover:underline"><BrandMark partner={p} size={22} />{p.name}</Link></td>
                          <td className="text-right font-mono text-[12.5px] tabular-nums">{a.bookedPerLoop} s</td>
                          <td className="text-right font-mono text-[12.5px] tabular-nums">{a.playsTonight || "—"}</td>
                          <td>
                            <div className="h-1.5 overflow-hidden rounded-full bg-ink/[0.06]"><div className={cx("h-full rounded-full", tone)} style={{ width: `${Math.min(100, r * 100)}%` }} /></div>
                          </td>
                          <td className="pr-4 text-right font-mono text-[12px] whitespace-nowrap text-muted tabular-nums">
                            {a.playsTonight ? <><span className="text-ink">{fmtValue(a.seenSeconds, "s")}</span> / {fmtValue(a.expectedSeconds, "s")}</> : "Not tonight"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </Card>
          );
        })}
      </div>
    </div>
  );
}

function Livestream() {
  const { partner, deals, notify } = useStore();
  const L = LIVESTREAM.last;
  const byBrand = Object.values(
    STREAM_HITS.reduce<Record<string, { partnerId: string; seconds: number; hits: number; viewerSeconds: number }>>((acc, h) => {
      const b = (acc[h.partnerId] ??= { partnerId: h.partnerId, seconds: 0, hits: 0, viewerSeconds: 0 });
      b.seconds += h.seconds;
      b.hits += 1;
      b.viewerSeconds += h.seconds * h.viewers;
      return acc;
    }, {}),
  ).sort((a, b) => b.seconds - a.seconds);
  const goals = activeDeals(deals).flatMap((d) => d.deliverables.filter((x) => x.measuredBy === "livestream").map((x) => ({ d, x, st: pace(x) })));
  const maxV = Math.max(...STREAM_VIEWERS);
  const total = L.durationMin;

  return (
    <div className="flex flex-col gap-6">
      <Card className="flex flex-wrap items-center gap-4">
        <span className="grid h-10 w-10 place-items-center rounded-lg border border-line bg-surface-2"><MonitorPlay className="h-5 w-5 text-muted" /></span>
        <div className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-2 text-[14px] font-semibold">{LIVESTREAM.channel} <Pill>Offline</Pill></span>
          <span className="text-[12.5px] text-muted">No festival on the Main Stage tonight. Next stream: {LIVESTREAM.next}. Below: the last stream, analysed.</span>
        </div>
        <Button size="sm" onClick={() => notify("SponSURF will start reading the stream when it goes live")}>Watch for next stream</Button>
      </Card>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Peak viewers" value={fmtShort(L.peakViewers)} note={`Average ${fmtShort(L.avgViewers)} watching`} />
        <Stat label="Total views" value={fmtShort(L.totalViews)} note={`${Math.floor(L.durationMin / 60)} h ${L.durationMin % 60} min stream`} />
        <Stat label="Brand time on screen" value={fmtValue(STREAM_HITS.reduce((s, h) => s + h.seconds, 0), "s")} note={`${STREAM_HITS.length} appearances, ${byBrand.length} brands`} />
        <Stat label="Chat messages" value={fmtShort(L.chatMessages)} note="Brand names mentioned 214 times" />
      </div>

      <Card>
        <SectionTitle title={L.title} sub={`${fmtDate(L.date)} · started ${L.start} · viewers over time, with every brand appearance marked`} />
        <div className="mt-5 flex flex-col gap-1.5">
          <div className="flex h-[120px] items-end gap-[3px]" role="img" aria-label="Viewers over the stream">
            {STREAM_VIEWERS.map((v, i) => (
              <div key={i} className="flex-1 rounded-t-[2px] bg-ink/[0.12]" style={{ height: `${(v / maxV) * 100}%` }} title={`${fmtClock(i * 10)} · ${fmtNum(v)} watching`} />
            ))}
          </div>
          <div className="relative h-5 rounded-[3px] bg-ink/[0.04]" aria-label="Brand appearances">
            {STREAM_HITS.map((h, i) => (
              <span
                key={i}
                className="absolute top-0.5 bottom-0.5 w-[3px] rounded-full"
                style={{ left: `${(h.atMin / total) * 100}%`, background: partner(h.partnerId).color }}
                title={`${fmtClock(h.atMin)} · ${partner(h.partnerId).name} · ${h.where} · ${h.seconds} s`}
              />
            ))}
          </div>
          <div className="flex justify-between font-mono text-[10.5px] text-muted">
            {[0, 1, 2, 3, 4, 5].map((h) => <span key={h}>{h}:00</span>)}
          </div>
        </div>
      </Card>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]">
        <Card pad={false}>
          <div className="p-4 sm:p-5"><SectionTitle title="Brands in the stream" sub="Time on screen and how many people were watching when it showed." /></div>
          <table className="w-full border-separate border-spacing-0 text-left text-[13px]">
            <thead>
              <tr className="text-[12px] text-muted [&>th]:border-y [&>th]:border-line [&>th]:bg-surface-2/60 [&>th]:px-3 [&>th]:py-2 [&>th]:font-normal">
                <th className="pl-5">Brand</th><th className="text-right">Appearances</th><th className="text-right">On screen</th><th className="pr-5 text-right">Avg. watching</th>
              </tr>
            </thead>
            <tbody>
              {byBrand.map((b) => {
                const p = partner(b.partnerId);
                return (
                  <tr key={b.partnerId} className="hover:bg-surface-2/60 [&>td]:border-b [&>td]:border-line [&>td]:px-3 [&>td]:py-2 last:[&>td]:border-0">
                    <td className="pl-5"><Link to={`/partners/${p.id}`} className="flex items-center gap-2 font-medium hover:underline"><BrandMark partner={p} size={22} />{p.name}</Link></td>
                    <td className="text-right font-mono text-[12.5px] tabular-nums">{b.hits}</td>
                    <td className="text-right font-mono text-[12.5px] tabular-nums">{fmtValue(b.seconds, "s")}</td>
                    <td className="pr-5 text-right font-mono text-[12.5px] text-muted tabular-nums">{fmtShort(Math.round(b.viewerSeconds / b.seconds))}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <SectionTitle title="Contract goals from the livestream" />
            <ul className="mt-3 flex flex-col divide-y divide-line">
              {goals.map(({ d, x, st }) => {
                const p = partner(d.partnerId);
                return (
                  <li key={d.id + x.id} className="flex items-center gap-2.5 py-2 text-[13px]">
                    <BrandMark partner={p} size={22} />
                    <span className="min-w-0 flex-1 truncate">{p.name} <span className="text-muted">· {x.label}</span></span>
                    <span className="font-mono text-[12px] text-muted tabular-nums">{fmtValue(x.current, x.unit)}</span>
                    <span className={cx("inline-flex items-center gap-1.5 text-[12px] font-medium", PACE_STYLE[st].fg)}><span className={cx("h-1.5 w-1.5 rounded-full", PACE_STYLE[st].bar)} />{PACE_LABEL[st]}</span>
                  </li>
                );
              })}
            </ul>
          </Card>
          <Card pad={false}>
            <div className="p-4 sm:p-5"><SectionTitle title="Appearances" sub="Click one to open the recording at that moment." /></div>
            <ul className="scroll-quiet max-h-[320px] overflow-y-auto border-t border-line">
              {STREAM_HITS.slice(0, 24).map((h, i) => {
                const p = partner(h.partnerId);
                return (
                  <li key={i}>
                    <button type="button" onClick={() => notify(`Opening the recording at ${fmtClock(h.atMin)}`)} className="flex w-full items-center gap-3 border-b border-line px-5 py-2 text-left text-[13px] last:border-0 hover:bg-surface-2/60">
                      <span className="w-[58px] font-mono text-[12px] text-muted tabular-nums">{fmtClock(h.atMin)}</span>
                      <BrandMark partner={p} size={20} />
                      <span className="min-w-0 flex-1 truncate">{p.name} <span className="text-muted">· {h.where}</span></span>
                      <span className="font-mono text-[12px] text-muted">{h.seconds} s</span>
                      <ExternalLink className="h-3.5 w-3.5 text-muted" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </Card>
        </div>
      </div>
    </div>
  );
}

function StageCamera({ source }: { source: MediaSource }) {
  const { live } = useStore();
  const [sample, setSample] = useState<StreamTelemetry>();
  const [hits, setHits] = useState<DetectionEvent[]>([]);
  const [failed, setFailed] = useState(false);
  const reading = live.readings.find(s => s.source_id === source.id) ?? sample;
  useEffect(() => {
    const controller = new AbortController();
    const id = encodeURIComponent(source.id);
    Promise.all([
      request<StreamTelemetry>("/api/cv/sources/" + id + "/telemetry", "GET", undefined, controller.signal),
      request<DetectionEvent[]>("/api/cv/detections?limit=20&source_id=" + id, "GET", undefined, controller.signal),
    ]).then(([telemetry, detections]) => {
      if (controller.signal.aborted) return;
      setSample(telemetry);
      setHits(detections);
      setFailed(false);
    }).catch(() => { if (!controller.signal.aborted) setFailed(true); });
    return () => controller.abort();
  }, [source.id, live.snapshot]);
  return <Card className="flex flex-col gap-4">
    <SectionTitle title={source.name} sub={reading?.connected ? "Connected" : source.state === "live" ? "Waiting for video" : source.state} />
    {source.state === "live" && isRemoteLiveStream(source) && <RemoteStreamPreview source={source} />}
    {failed && <p role="alert">Could not refresh stage data.</p>}
    {reading && <>
      <div className="flex gap-2"><Pill>{fmtNum(reading.frames_analyzed)} frames</Pill><Pill>{fmtNum(reading.detections_count)} detections</Pill></div>
      <p className="text-sm">Recent brands · {reading.recent_brands.join(", ") || "—"}</p>
      <p className="break-words font-mono text-xs text-muted">OCR · {reading.ocr_texts.join(" · ") || "—"}</p>
    </>}
    {hits.map(hit => <div key={hit.id} className="flex items-center gap-3 border-t border-line pt-3 text-sm">
      {hit.evidence_url && <MediaImage url={hit.evidence_url} alt="Detection" className="h-10 w-16 rounded object-cover" />}
      <span className="flex-1">{hit.brand_name} · {hit.kind.replaceAll("_", " ")}</span>
      <span className="text-xs text-muted">{Math.round(hit.confidence * 100)}% · {new Date(hit.created_at).toLocaleTimeString()}</span>
    </div>)}
  </Card>;
}
