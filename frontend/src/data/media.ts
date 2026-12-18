// Demo data for the "Social media" and "Stages + Live" pages.
// Numbers are made up but steady (derived from ids), like the rest of the prototype.
import { EVENTS } from "./mock";

const seed = (t: string) => [...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const pick = <T,>(list: T[], key: string) => list[seed(key) % list.length];

export type Platform = "Instagram" | "TikTok" | "Facebook" | "YouTube";

/* ───────────────────────────── Social media ───────────────────────────── */

/** An account NIBIRU (or one of its festivals) runs. Posts made by the admins are counted for partners. */
export interface SocialAccount {
  id: string;
  platform: Platform;
  handle: string;
  /** "nibiru" for the venue's own accounts, otherwise a festival id. */
  owner: string;
  followers: number;
  posts: number;
  brandPosts: number;
  reach: number;
  status: "Connected" | "Needs login" | "Paused";
}

const FESTIVAL_HANDLES: Record<string, string> = {
  bp: "beachplease.festival",
  galaxia: "galaxia.festival",
  rock: "rockdays.ro",
  kpop: "kpopdays.ro",
  stardust: "stardust.festival",
  retro: "retrograde.festival",
  nebula: "nebulax.festival",
};

export const SOCIAL_ACCOUNTS: SocialAccount[] = [
  { id: "n-ig", platform: "Instagram", handle: "@nibiru.ro", owner: "nibiru", followers: 412000, posts: 186, brandPosts: 71, reach: 9_840_000, status: "Connected" },
  { id: "n-tt", platform: "TikTok", handle: "@nibiru", owner: "nibiru", followers: 655000, posts: 142, brandPosts: 48, reach: 21_300_000, status: "Connected" },
  { id: "n-fb", platform: "Facebook", handle: "NIBIRU Costinești", owner: "nibiru", followers: 238000, posts: 97, brandPosts: 29, reach: 2_150_000, status: "Connected" },
  { id: "n-yt", platform: "YouTube", handle: "NIBIRU Live", owner: "nibiru", followers: 96000, posts: 24, brandPosts: 11, reach: 1_420_000, status: "Connected" },
  ...EVENTS.flatMap((e) => {
    const s = seed(e.id);
    const ended = e.end < "2026-08-06";
    const scale = e.expected / 55000;
    return (["Instagram", "TikTok"] as Platform[]).map((pl, i) => ({
      id: `${e.id}-${pl}`,
      platform: pl,
      handle: `@${FESTIVAL_HANDLES[e.id]}`,
      owner: e.id,
      followers: Math.round((80000 + (s % 120) * 1500) * scale * (i ? 1.4 : 1)),
      posts: (ended ? 30 + (s % 40) : 8 + (s % 12)) + i * (7 + (s % 9)),
      brandPosts: (ended ? 9 + (s % 14) : 2 + (s % 4)) + i * (2 + (s % 5)),
      reach: Math.round((ended ? 1_800_000 : 420_000) * scale * (i ? 1.8 : 1) + (s % 97) * 9000),
      status: (e.id === "nebula" && pl === "TikTok" ? "Needs login" : "Connected") as SocialAccount["status"],
    }));
  }),
];

export const ownerName = (owner: string) => (owner === "nibiru" ? "NIBIRU" : EVENTS.find((e) => e.id === owner)?.name ?? owner);

/** A post found on social media that shows one or more partner brands. */
export interface SocialPost {
  id: string;
  at: string; // "2026-08-06 19:20"
  platform: Platform;
  /** Admin posts come from our own accounts; the rest are scraped public posts. */
  source: "admin" | "tagged" | "location" | "hashtag";
  account: string;
  format: "Post" | "Reel" | "Story" | "Video";
  caption: string;
  brands: string[];
  views: number;
  likes: number;
  /** How sure the brand match is (scraped posts only). */
  confidence?: number;
  status: "Counted" | "To review" | "Not counted";
  hue: number;
}

const CAPTIONS_ADMIN = [
  "Sunset on the Promenade, see you tonight",
  "Line-up drop for the weekend",
  "Behind the scenes at the Arena",
  "Who's ready for the Main Stage?",
  "Giveaway: two VIP passes",
  "Best moments from last night",
  "Golden hour at the Beach Club",
  "Meet us at the Center Stage",
];
const CAPTIONS_UGC = [
  "best summer of my life",
  "nibiru never misses",
  "we stayed till sunrise again",
  "costinești diaries ep. 4",
  "the queue was worth it",
  "found the best spot on the promenade",
  "vibes at the arena tonight",
  "first time at nibiru!!",
];
const HANDLES_UGC = ["@andreea.m", "@vlad_c", "@ioana.travels", "@mihai.raw", "@ralu.bianca", "@tudor.films", "@daria_s", "@alex.pop"];
const BRANDS = ["p-redbull", "p-ursus", "p-bt", "p-lidl", "p-oppo", "p-cocacola", "p-emag", "p-glo", "p-jager", "p-sprite", "p-takis", "p-bumbu"];

const times = ["21:12", "20:48", "20:05", "19:31", "18:54", "18:10", "17:22", "16:40", "15:58", "14:31", "13:05", "11:47"];

export const SOCIAL_POSTS: SocialPost[] = Array.from({ length: 28 }, (_, i) => {
  const src = (i % 7 < 3 ? "admin" : (["tagged", "location", "hashtag"] as const)[i % 3]) as SocialPost["source"];
  const k = `post${i}`;
  const day = i < 12 ? "2026-08-06" : i < 22 ? "2026-08-05" : "2026-08-04";
  const nBrands = 1 + (seed(k) % 3 === 0 ? 1 : 0);
  const brands = [pick(BRANDS, k), ...(nBrands > 1 ? [pick(BRANDS, k + "b")] : [])].filter((b, j, a) => a.indexOf(b) === j);
  const admin = src === "admin";
  const platform: Platform = admin ? pick(["Instagram", "TikTok", "Instagram", "Facebook"] as Platform[], k) : pick(["Instagram", "TikTok", "TikTok"] as Platform[], k);
  const account = admin
    ? pick(["@nibiru.ro", "@nibiru", "@beachplease.festival", "@kpopdays.ro", "@stardust.festival"], k)
    : pick(HANDLES_UGC, k);
  const confidence = admin ? undefined : 0.55 + (seed(k + "c") % 44) / 100;
  return {
    id: k,
    at: `${day} ${times[i % times.length]}`,
    platform,
    source: src,
    account,
    format: pick(platform === "TikTok" ? ["Video"] : ["Post", "Reel", "Story", "Reel"], k) as SocialPost["format"],
    caption: admin ? pick(CAPTIONS_ADMIN, k) : pick(CAPTIONS_UGC, k),
    brands,
    views: admin ? 40000 + (seed(k) % 300) * 1100 : 800 + (seed(k) % 400) * 90,
    likes: admin ? 2000 + (seed(k) % 200) * 60 : 40 + (seed(k) % 300) * 5,
    confidence,
    status: admin ? "Counted" : confidence! >= 0.8 ? "Counted" : confidence! >= 0.65 ? "To review" : "Not counted",
    hue: (i * 67 + 15) % 360,
  };
});

/** Everyone who can own an account: NIBIRU plus each festival. */
export const ACCOUNT_OWNERS = [{ id: "nibiru", name: "NIBIRU" }, ...EVENTS.map((e) => ({ id: e.id, name: e.name }))];

/** A branded post on one of our accounts, with the screenshot we saved as proof. */
export interface AccountPost {
  id: string;
  at: string;
  format: SocialPost["format"];
  caption: string;
  brands: string[];
  views: number;
  likes: number;
  comments: number;
  /** How sure the logo match in the screenshot is. */
  match: number;
  /** When the screenshot was taken (a few minutes after posting). */
  capturedAt: string;
  hue: number;
}

const POST_DAYS = ["2026-08-06", "2026-08-05", "2026-08-04", "2026-08-02", "2026-08-01", "2026-07-30", "2026-07-27", "2026-07-25", "2026-07-19", "2026-07-18", "2026-07-12", "2026-07-05"];

/** The branded posts of one account (as many as its "With a brand" count), newest first. */
export function accountPosts(a: SocialAccount): AccountPost[] {
  return Array.from({ length: a.brandPosts }, (_, i) => {
    const k = `${a.id}-bp${i}`;
    const s = seed(k);
    const day = POST_DAYS[Math.min(POST_DAYS.length - 1, Math.floor((i * POST_DAYS.length) / Math.max(a.brandPosts, 1)))];
    const time = times[(i + (s % 5)) % times.length];
    const [h, m] = time.split(":").map(Number);
    const cm = m + 3 + (s % 9);
    const brands = [pick(BRANDS, k), ...(s % 4 === 0 ? [pick(BRANDS, k + "b")] : [])].filter((b, j, l) => l.indexOf(b) === j);
    const big = a.followers / 400000;
    return {
      id: k,
      at: `${day} ${time}`,
      format: pick(a.platform === "TikTok" ? ["Video"] : a.platform === "YouTube" ? ["Video"] : a.platform === "Facebook" ? ["Post", "Video"] : ["Post", "Reel", "Story", "Reel"], k) as SocialPost["format"],
      caption: pick(CAPTIONS_ADMIN, k),
      brands,
      views: Math.round((30000 + (s % 300) * 1300) * Math.max(big, 0.2)),
      likes: Math.round((1500 + (s % 200) * 70) * Math.max(big, 0.2)),
      comments: Math.round((40 + (s % 90) * 4) * Math.max(big, 0.2)),
      match: 0.86 + (s % 14) / 100,
      capturedAt: `${day} ${String(h + Math.floor(cm / 60)).padStart(2, "0")}:${String(cm % 60).padStart(2, "0")}`,
      hue: (i * 67 + (s % 40) + 10) % 360,
    };
  });
}

/** What the scraper looks for. Set up in the Social media page. */
export interface TrackRule {
  id: string;
  kind: "hashtag" | "location" | "tag";
  value: string;
  platforms: Platform[];
  found: number;
  on: boolean;
}

export const TRACK_RULES: TrackRule[] = [
  { id: "r1", kind: "hashtag", value: "#nibiru", platforms: ["Instagram", "TikTok"], found: 4820, on: true },
  { id: "r2", kind: "hashtag", value: "#beachplease", platforms: ["Instagram", "TikTok"], found: 9310, on: true },
  { id: "r3", kind: "hashtag", value: "#costinesti", platforms: ["Instagram", "TikTok"], found: 12640, on: true },
  { id: "r4", kind: "location", value: "NIBIRU, Costinești", platforms: ["Instagram"], found: 6150, on: true },
  { id: "r5", kind: "location", value: "Plaja Costinești", platforms: ["Instagram"], found: 3980, on: false },
  { id: "r6", kind: "tag", value: "@nibiru.ro", platforms: ["Instagram"], found: 2710, on: true },
  { id: "r7", kind: "tag", value: "@nibiru", platforms: ["TikTok"], found: 1940, on: true },
  { id: "r8", kind: "hashtag", value: "#galaxiafestival", platforms: ["Instagram", "TikTok"], found: 2230, on: true },
];

/** Posts showing a brand, per partner, this season (admin vs. scraped). */
export const SOCIAL_BY_BRAND = BRANDS.map((id) => {
  const s = seed(id + "soc");
  return { partnerId: id, admin: 4 + (s % 26), scraped: 40 + (s % 380), reach: 150_000 + (s % 900) * 4200 };
}).sort((a, b) => b.admin + b.scraped - (a.admin + a.scraped));

/* ───────────────────────────── Stages + Live ───────────────────────────── */

/** A stage screen watched by a CCTV camera that reads which ad is on it. */
export interface StageScreen {
  id: string;
  stage: string;
  screen: string;
  assetId: string;
  camera: string;
  state: "live" | "idle" | "offline";
  note: string;
  loopSeconds: number;
  nowShowing?: string;
  hue: number;
}

export const STAGE_SCREENS: StageScreen[] = [
  { id: "sc-arena", stage: "NIBIRU Arena", screen: "Arena LED ring", assetId: "led-arena", camera: "Arena LED ring camera", state: "live", note: "Show running · DJ set until 01:00", loopSeconds: 120, nowShowing: "p-redbull", hue: 250 },
  { id: "sc-center", stage: "Center Stage (Promenade)", screen: "Promenade LED wall", assetId: "led-prom", camera: "Promenade LED wall camera", state: "offline", note: "No signal since 19:12", loopSeconds: 90, hue: 200 },
  { id: "sc-main", stage: "Main Stage", screen: "Main Stage LED wings", assetId: "led-main", camera: "Main Stage screen camera", state: "idle", note: "No festival tonight · next: Retrograde, 21 Aug", loopSeconds: 180, hue: 20 },
  { id: "sc-essence", stage: "The Essence Stage", screen: "Essence Stage side screens", assetId: "led-essence", camera: "Essence Stage screen camera", state: "idle", note: "No festival tonight · next: Nebula X, 28 Aug", loopSeconds: 60, hue: 320 },
];

/** One ad in a screen's rotation: how long it is booked for per loop and what the camera saw tonight. */
export interface AdSlot {
  screenId: string;
  partnerId: string;
  bookedPerLoop: number; // seconds per loop
  playsTonight: number;
  seenSeconds: number; // seconds the camera actually saw it tonight
  expectedSeconds: number; // what the booking promises by now
}

const ROTATION: Record<string, string[]> = {
  "sc-arena": ["p-redbull", "p-oppo", "p-jager", "p-glo", "p-emag", "p-sprite"],
  "sc-center": ["p-lidl", "p-bt", "p-cocacola", "p-takis"],
  "sc-main": ["p-redbull", "p-ursus", "p-oppo", "p-bt", "p-emag"],
  "sc-essence": ["p-essence", "p-hs", "p-velo"],
};

export const AD_SLOTS: AdSlot[] = STAGE_SCREENS.flatMap((sc) => {
  const brands = ROTATION[sc.id];
  return brands.map((partnerId, i) => {
    const s = seed(sc.id + partnerId);
    const booked = i === 0 ? 30 : 15 + (s % 3) * 5;
    const plays = sc.state === "live" ? 70 + (s % 20) : sc.state === "offline" ? 38 : 0;
    const expected = booked * plays;
    const ratio = sc.state === "offline" ? 0.52 : 0.82 + (s % 24) / 100;
    return { screenId: sc.id, partnerId, bookedPerLoop: booked, playsTonight: plays, seenSeconds: Math.round(expected * ratio), expectedSeconds: expected };
  });
});

/** The YouTube livestream of the Main Stage: the last recorded stream, analysed for ads on screen. */
export const LIVESTREAM = {
  channel: "NIBIRU Live",
  state: "offline" as const,
  next: "Retrograde Festival · Fri 21 Aug, 20:00",
  last: { title: "Galaxia Festival · Main Stage · Night 2", date: "2026-07-18", start: "20:00", durationMin: 330, peakViewers: 48200, avgViewers: 21600, totalViews: 612000, chatMessages: 38400 },
};

/** Brand on screen in the stream: when (minutes from start) and for how long (seconds). */
export interface StreamHit { partnerId: string; atMin: number; seconds: number; where: "LED wings" | "Front-of-house banner" | "Pre-roll" | "Overlay"; viewers: number }

const STREAM_BRANDS = ["p-redbull", "p-ursus", "p-oppo", "p-bt", "p-emag", "p-cocacola"];
export const STREAM_HITS: StreamHit[] = Array.from({ length: 46 }, (_, i) => {
  const k = `hit${i}`;
  const atMin = Math.round((i / 46) * 320 + (seed(k) % 6));
  const curve = Math.sin((atMin / 330) * Math.PI) * 0.8 + 0.2;
  return {
    partnerId: pick(STREAM_BRANDS, k),
    atMin,
    seconds: 8 + (seed(k + "s") % 40),
    where: pick(["LED wings", "LED wings", "Front-of-house banner", "Overlay", "Pre-roll"] as StreamHit["where"][], k),
    viewers: Math.round(48200 * curve * (0.85 + (seed(k + "v") % 30) / 100)),
  };
});

/** Viewers over the stream, one value per 10 minutes. */
export const STREAM_VIEWERS = Array.from({ length: 34 }, (_, i) => {
  const t = i / 33;
  return Math.round((Math.sin(t * Math.PI) * 0.75 + 0.15 + (seed(`v${i}`) % 10) / 100) * 48200 * (t > 0.55 && t < 0.75 ? 1.12 : 1));
});

export const fmtClock = (min: number) => `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}:00`;
