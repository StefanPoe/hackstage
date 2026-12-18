// Demo camera health for the "Cameras" page. Steady numbers derived from ids.
import { ASSETS, CAMERAS, DEALS } from "./mock";
import { ACTIVATIONS, STAND_CAMERAS } from "./promenade";

export type CamState = "live" | "degraded" | "offline";

export interface CamHealth {
  id: string;
  name: string;
  where: string;
  kind: "Stand camera" | "CCTV" | "Webcam" | "Livestream";
  state: CamState;
  /** Why it is degraded or offline, in plain words. */
  issue?: string;
  /** What to do about it. */
  fix?: string;
  lastFrame: string; // "21:40" or "Yesterday 23:52"
  uptime: number; // season, %
  fps: number;
  /** Last 24 hours, one entry per hour: 1 up, 0.5 shaky, 0 down. Index 23 = now. */
  hours: number[];
  /** Brands whose numbers this camera feeds. */
  partnerIds: string[];
  link: string; // network link
}

const seed = (t: string) => [...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);

const DEGRADED: Record<string, { issue: string; fix: string }> = {
  "cam-ring": { issue: "Blurry picture, lens fogged by the sea air", fix: "Wipe the lens; the ops desk has cloths at the Arena" },
  "cam-pz-k": { issue: "Low frame rate (4 fps), weak Wi-Fi link", fix: "Move the router on the light pole next to pitch K" },
  "cam-flags": { issue: "Partly blocked by a new banner", fix: "Ask the rigging team to lower the banner by 1 m" },
};
const OFFLINE: Record<string, { issue: string; fix: string; last: string }> = {
  "cam-e1": { issue: "No power since the gate rebuild", fix: "Electrician to reconnect the PoE switch at gate 2", last: "Yesterday 23:52" },
  "cam-m1": { issue: "Only runs on festival days", fix: "Turns on again for Stardust (14 Aug)", last: "02 Aug 03:10" },
  "cam-wall": { issue: "Network down after the storm", fix: "Replace the fibre patch cable behind the LED wall", last: "19:12" },
  "ls-main": { issue: "Livestream off between festivals", fix: "Turns on again for Stardust (14 Aug)", last: "02 Aug 02:58" },
  "cam-pz-y": { issue: "Camera not answering", fix: "Restart it from the stand's power box, or swap the unit", last: "20:05" },
};

const KIND = { cctv: "CCTV", webcam: "Webcam", livestream: "Livestream" } as const;

function hoursFor(id: string, state: CamState) {
  const s = seed(id);
  return Array.from({ length: 24 }, (_, h) => {
    if (state === "offline") return h < 18 - (s % 6) ? (h % 9 === (s % 9) ? 0.5 : 1) : 0;
    if (state === "degraded") return h > 16 && (h + s) % 3 === 0 ? 0.5 : (h + s) % 11 === 0 ? 0.5 : 1;
    return (h * 7 + s) % 29 === 0 ? 0.5 : 1;
  });
}

function stateOf(id: string, live: boolean): CamState {
  if (!live || OFFLINE[id]) return "offline";
  return DEGRADED[id] ? "degraded" : "live";
}

const partnersForAsset = (assetId?: string) =>
  [...new Set(DEALS.filter((d) => d.season === 2026 && d.deliverables.some((x) => x.assetId === assetId)).map((d) => d.partnerId))];

export const CAM_HEALTH: CamHealth[] = [
  ...CAMERAS.map((c): CamHealth => {
    const state = stateOf(c.id, c.live);
    const s = seed(c.id);
    const asset = ASSETS.find((a) => a.id === c.assetId);
    return {
      id: c.id,
      name: c.name,
      where: asset?.name ?? "",
      kind: KIND[c.kind],
      state,
      issue: DEGRADED[c.id]?.issue ?? OFFLINE[c.id]?.issue,
      fix: DEGRADED[c.id]?.fix ?? OFFLINE[c.id]?.fix,
      lastFrame: OFFLINE[c.id]?.last ?? (state === "degraded" ? "21:39" : "21:40"),
      uptime: state === "live" ? 97 + (s % 30) / 10 : state === "degraded" ? 86 + (s % 80) / 10 : 71 + (s % 150) / 10,
      fps: state === "offline" ? 0 : state === "degraded" ? 4 + (s % 4) : c.kind === "livestream" ? 30 : 12,
      hours: hoursFor(c.id, state),
      partnerIds: partnersForAsset(c.assetId),
      link: c.kind === "webcam" ? "4G router" : s % 2 ? "Fibre" : "PoE switch",
    };
  }),
  ...STAND_CAMERAS.map((c): CamHealth => {
    const a = ACTIVATIONS.find((x) => x.id === c.poiId)!;
    const state = stateOf(c.id, c.live);
    const s = seed(c.id);
    return {
      id: c.id,
      name: c.name,
      where: `Pitch ${a.code} · ${a.name}`,
      kind: "Stand camera",
      state,
      issue: DEGRADED[c.id]?.issue ?? OFFLINE[c.id]?.issue,
      fix: DEGRADED[c.id]?.fix ?? OFFLINE[c.id]?.fix,
      lastFrame: OFFLINE[c.id]?.last ?? (state === "degraded" ? "21:38" : "21:40"),
      uptime: state === "live" ? 97.5 + (s % 25) / 10 : state === "degraded" ? 88 + (s % 60) / 10 : 74 + (s % 120) / 10,
      fps: state === "offline" ? 0 : state === "degraded" ? 4 : 10,
      hours: hoursFor(c.id, state),
      partnerIds: a.partnerId ? [a.partnerId] : [],
      link: s % 3 === 0 ? "Wi-Fi mesh" : "PoE switch",
    };
  }),
];

export const CAM_STATE_LABEL: Record<CamState, string> = { live: "Live", degraded: "Needs a look", offline: "Offline" };
