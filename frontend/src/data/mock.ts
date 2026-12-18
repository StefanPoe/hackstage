// Demo data for NIBIRU, season 2026. Partner brands are the ones on the official
// 2026 map ("Parteneri"); venue and festival names are real. Deals, dates, money
// and contacts are illustrative.
import type {
  Asset, Camera, Deal, FestivalEvent, PackageTemplate, Partner, ReviewItem, Zone,
} from "./types";
import { ACTIVATIONS } from "./promenade";

export const VENUE = { name: "NIBIRU", place: "Costinești, Romania" };
export const SEASON = { year: 2026, start: "2026-07-08", end: "2026-08-31" };
export const DEMO_TODAY = "2026-08-06";
export const DEMO_NOW = "21:40";

export const ZONES: Zone[] = [
  { id: "main", name: "Main Stage", kind: "stage", capacity: 60000 },
  { id: "essence", name: "The Essence Stage", kind: "stage", capacity: 12000 },
  { id: "arena", name: "NIBIRU Arena", kind: "arena", capacity: 15000 },
  { id: "promenade", name: "Promenada · Center Stage", kind: "promenade", capacity: 25000 },
  { id: "food", name: "Food Field", kind: "food", capacity: 8000 },
  { id: "beach", name: "Beach Club", kind: "beach", capacity: 4000 },
  { id: "entrance", name: "Entrance Plaza", kind: "entrance", capacity: 10000 },
];

export const EVENTS: FestivalEvent[] = [
  { id: "bp", name: "Beach, Please!", short: "Beach, Please!", start: "2026-07-08", end: "2026-07-12", zones: ["main", "essence", "arena"], color: "#FF5A36", expected: 55000, genre: "Hip-hop, trap" },
  { id: "galaxia", name: "Galaxia Festival", short: "Galaxia", start: "2026-07-17", end: "2026-07-19", zones: ["main", "arena"], color: "#8C6BFF", expected: 38000, genre: "Latin, reggaeton, pop" },
  { id: "rock", name: "Rock Days", short: "Rock Days", start: "2026-07-24", end: "2026-07-26", zones: ["arena", "promenade"], color: "#5FA81E", expected: 14000, genre: "Rock" },
  { id: "kpop", name: "K-Pop Days", short: "K-Pop Days", start: "2026-08-01", end: "2026-08-02", zones: ["arena"], color: "#FF4FA3", expected: 12000, genre: "K-pop" },
  { id: "stardust", name: "Stardust", short: "Stardust", start: "2026-08-14", end: "2026-08-15", zones: ["arena", "promenade"], color: "#F5A000", expected: 16000, genre: "90s and 2000s" },
  { id: "retro", name: "Retrograde Festival", short: "Retrograde", start: "2026-08-21", end: "2026-08-23", zones: ["main", "arena"], color: "#00A3A3", expected: 30000, genre: "Electronic" },
  { id: "nebula", name: "Nebula X Festival", short: "Nebula X", start: "2026-08-28", end: "2026-08-30", zones: ["main", "essence"], color: "#2F6BFF", expected: 34000, genre: "EDM" },
];

const BASE_ASSETS: Asset[] = [
  { id: "st-prom-n", name: "Stand P1 · Promenada North", kind: "stand", zoneId: "promenade", detail: "8 × 5 m, corner, next to Center Stage", rate: 70000, measuredBy: "camera" },
  { id: "st-prom-s", name: "Stand P2 · Promenada South", kind: "stand", zoneId: "promenade", detail: "6 × 4 m, on the main walkway", rate: 45000, measuredBy: "camera" },
  { id: "st-arena", name: "Stand A1 · Arena Plaza", kind: "stand", zoneId: "arena", detail: "6 × 4 m, Arena entrance queue", rate: 50000, measuredBy: "camera" },
  { id: "st-food", name: "Stand F1 · Food Field", kind: "stand", zoneId: "food", detail: "10 × 6 m bar with seating", rate: 65000, measuredBy: "camera" },
  { id: "st-ent", name: "Stand E1 · Entrance Plaza", kind: "stand", zoneId: "entrance", detail: "6 × 4 m, first stand after the gates", rate: 55000, measuredBy: "camera" },
  { id: "st-beach", name: "Stand B1 · Beach Club deck", kind: "stand", zoneId: "beach", detail: "5 × 5 m, on the sand", rate: 35000, measuredBy: "camera" },
  { id: "st-main", name: "Stand M1 · Main Stage left", kind: "stand", zoneId: "main", detail: "8 × 4 m, festival days only", rate: 40000, measuredBy: "camera" },
  { id: "led-main", name: "Main Stage LED wings", kind: "led_screen", zoneId: "main", detail: "2 × 40 m², 30 s rotation", rate: 60000, measuredBy: "livestream" },
  { id: "led-arena", name: "Arena LED ring", kind: "led_screen", zoneId: "arena", detail: "360° ribbon, 20 s rotation", rate: 55000, measuredBy: "camera" },
  { id: "led-prom", name: "Promenade LED wall", kind: "led_screen", zoneId: "promenade", detail: "60 m², faces the walkway", rate: 45000, measuredBy: "camera" },
  { id: "ban-foh", name: "Main Stage front-of-house banner", kind: "banner", zoneId: "main", detail: "In every crowd shot of the livestream", rate: 35000, measuredBy: "livestream" },
  { id: "ban-arch", name: "Arena entrance arch", kind: "banner", zoneId: "arena", detail: "Wrap, 14 m wide", rate: 30000, measuredBy: "camera" },
  { id: "ban-flags", name: "Promenade flag line", kind: "banner", zoneId: "promenade", detail: "40 flags along 600 m", rate: 25000, measuredBy: "camera" },
  { id: "nm-arena", name: "NIBIRU Arena naming rights", kind: "naming", zoneId: "arena", detail: "“NIBIRU Arena presented by …” on all tickets and signs", rate: 150000, measuredBy: "manual" },
  { id: "nm-center", name: "Center Stage naming rights", kind: "naming", zoneId: "promenade", detail: "Daily free shows, “Center Stage by …”", rate: 90000, measuredBy: "manual" },
  { id: "mc-main", name: "MC mentions · Main Stage", kind: "mc_slot", zoneId: "main", detail: "Between sets, festival days", rate: 20000, measuredBy: "audio" },
  { id: "mc-arena", name: "MC mentions · Arena", kind: "mc_slot", zoneId: "arena", detail: "Before headliners", rate: 15000, measuredBy: "audio" },
  { id: "mc-prom", name: "MC mentions · Center Stage", kind: "mc_slot", zoneId: "promenade", detail: "Daily free shows", rate: 12000, measuredBy: "audio" },
  { id: "soc-nibiru", name: "NIBIRU Instagram & TikTok", kind: "social", zoneId: "promenade", detail: "Tagged posts and stories", rate: 30000, measuredBy: "social_scan" },
  { id: "soc-bp", name: "Beach, Please! social accounts", kind: "social", zoneId: "main", detail: "Tagged posts during the festival", rate: 25000, measuredBy: "social_scan" },
  { id: "hosp-vip", name: "VIP terrace tables", kind: "hospitality", zoneId: "arena", detail: "Table for 8, any night", rate: 2500, measuredBy: "manual" },
  { id: "pour-beer", name: "Beer pouring rights", kind: "pouring", zoneId: "food", detail: "Only brand served at all bars", rate: 120000, measuredBy: "manual" },
  { id: "pour-soft", name: "Water & soft drinks pouring rights", kind: "pouring", zoneId: "food", detail: "All bars and water points", rate: 60000, measuredBy: "manual" },
  { id: "pour-energy", name: "Energy drink pouring rights", kind: "pouring", zoneId: "food", detail: "All bars", rate: 50000, measuredBy: "manual" },
];

// Brand pitches on the Promenade: one per pink letter of the official map 2026.
const PITCHES: Asset[] = ACTIVATIONS.map((a) => ({
  id: a.id,
  name: `Pitch ${a.code} · ${a.name}`,
  kind: "stand",
  zoneId: "promenade",
  detail: "Brand activation on the Promenade (official map 2026)",
  rate: 30000,
  measuredBy: "camera",
}));

export const ASSETS: Asset[] = [
  ...BASE_ASSETS,
  ...PITCHES,
  { id: "nm-zip", name: "Zipline naming rights (Tiroliana)", kind: "naming", zoneId: "promenade", detail: "“Tiroliana by …” over the planet garden", rate: 60000, measuredBy: "manual" },
  { id: "nm-padel", name: "Padel courts naming rights", kind: "naming", zoneId: "promenade", detail: "Two courts, “Terenuri de padel by …”", rate: 40000, measuredBy: "manual" },
  { id: "nm-basket", name: "Basketball court naming rights", kind: "naming", zoneId: "promenade", detail: "Outdoor court, “Teren de basket by …”", rate: 40000, measuredBy: "manual" },
];

export const PARTNERS: Partner[] = [
  // The brands listed under "Parteneri" on the official NIBIRU map 2026.
  // Contact people and email addresses are made up (.example domains).
  { id: "p-redbull", name: "Red Bull", category: "Energy drinks", color: "#DB0A40", initials: "RB", contact: { name: "Ioana Marin", role: "Brand manager", email: "ioana.marin@redbull.example" }, since: 2026 },
  { id: "p-bt", name: "BT", category: "Banking & payments", color: "#0047BB", initials: "BT", contact: { name: "Radu Petrescu", role: "Head of sponsorship", email: "radu.p@bt.example" }, since: 2026 },
  { id: "p-ursus", name: "Ursus", category: "Beer", color: "#B5121B", initials: "UR", contact: { name: "Andrei Stan", role: "Trade marketing", email: "andrei@ursus.example" }, since: 2026 },
  { id: "p-oppo", name: "OPPO", category: "Smartphones", color: "#1F8A4C", initials: "OP", contact: { name: "Elena Dobre", role: "Events lead", email: "elena.d@oppo.example" }, since: 2026 },
  { id: "p-cocacola", name: "Coca-Cola", category: "Soft drinks", color: "#E41E2B", initials: "CC", contact: { name: "Mihai Toma", role: "Marketing manager", email: "mihai@cocacola.example" }, since: 2026 },
  { id: "p-emag", name: "eMAG", category: "E-commerce", color: "#1867D6", initials: "eM", contact: { name: "Sara Ilie", role: "Partnerships", email: "sara@emag.example" }, since: 2026 },
  { id: "p-essence", name: "essence", category: "Cosmetics", color: "#E5007D", initials: "es", contact: { name: "Diana Lupu", role: "Brand lead", email: "diana@essence.example" }, since: 2026 },
  { id: "p-hs", name: "Head & Shoulders + Old Spice", category: "Personal care", color: "#23407A", initials: "HS", contact: { name: "Vlad Neagu", role: "Marketing", email: "vlad@pg.example" }, since: 2026 },
  { id: "p-lidl", name: "Lidl", category: "Retail", color: "#0050AA", initials: "Li", contact: { name: "Cristina Pop", role: "Sponsorship manager", email: "cristina@lidl.example" }, since: 2026 },
  { id: "p-glo", name: "glo hilo", category: "Heated tobacco (18+)", color: "#F26B21", initials: "glo", contact: { name: "Bogdan Iliescu", role: "Trade marketing", email: "bogdan@glo.example" }, since: 2026 },
  { id: "p-sprite", name: "Sprite", category: "Soft drinks", color: "#00A651", initials: "Sp", contact: { name: "Mihai Toma", role: "Marketing manager", email: "mihai@cocacola.example" }, since: 2026 },
  { id: "p-takis", name: "Takis", category: "Snacks", color: "#6A2C91", initials: "Tk", contact: { name: "Ana Rusu", role: "Brand manager", email: "ana@takis.example" }, since: 2026 },
  { id: "p-jager", name: "Jägermeister", category: "Spirits (18+)", color: "#E86A10", initials: "Jä", contact: { name: "Paul Cristea", role: "Brand partnerships", email: "paul@jager.example" }, since: 2026 },
  { id: "p-bump", name: "Bump App", category: "Mobile app", color: "#111827", initials: "Bu", contact: { name: "Tudor Ene", role: "Community", email: "tudor@bump.example" }, since: 2026 },
  { id: "p-bumbu", name: "Bumbu", category: "Rum (18+)", color: "#8A5A2B", initials: "Bb", contact: { name: "Irina Vlad", role: "Brand ambassador", email: "irina@bumbu.example" }, since: 2026 },
  { id: "p-velo", name: "VELO", category: "Nicotine pouches (18+)", color: "#0097D7", initials: "VE", contact: { name: "Bogdan Iliescu", role: "Trade marketing", email: "bogdan@velo.example" }, since: 2026 },
  { id: "p-kent", name: "Kent", category: "Tobacco (18+)", color: "#1E2B4A", initials: "Ke", contact: { name: "Bogdan Iliescu", role: "Trade marketing", email: "bogdan@kent.example" }, since: 2026 },
  { id: "p-stayfit", name: "Stay Fit", category: "Health & fitness", color: "#14B8A6", initials: "SF", contact: { name: "Larisa Moga", role: "Marketing", email: "larisa@stayfit.example" }, since: 2026 },
  { id: "p-promotors", name: "Promotors", category: "Promotions", color: "#7C3AED", initials: "Pr", contact: { name: "Dan Sima", role: "Account lead", email: "dan@promotors.example" }, since: 2026 },
];

const pay = (fee: number, year: number, paidCount: number) => [
  { id: "pay1", label: "On signing (30%)", due: `${year}-04-15`, amount: Math.round(fee * 0.3), paid: paidCount > 0 },
  { id: "pay2", label: "Before season (40%)", due: `${year}-06-30`, amount: Math.round(fee * 0.4), paid: paidCount > 1 },
  { id: "pay3", label: "After final report (30%)", due: `${year}-09-30`, amount: fee - Math.round(fee * 0.3) - Math.round(fee * 0.4), paid: paidCount > 2 },
];

const docs = (n: string) => [
  { name: `${n} - signed agreement.pdf`, size: "1.2 MB", at: "2026-04-11" },
  { name: `${n} - brand guidelines.pdf`, size: "8.4 MB", at: "2026-05-02" },
];

// A season-long brand pitch on the Promenade (most of the map's partners).
function activation(partnerId: string, title: string, fee: number, pitchId: string, target: number, current: number, owner: string): Deal {
  const name = PARTNERS.find((p) => p.id === partnerId)?.name ?? partnerId;
  return {
    id: `d-${partnerId.slice(2)}-26`, partnerId, season: 2026, title, tier: fee >= 60000 ? "silver" : "bronze", status: "active",
    fee, inKind: 0, exclusivity: null, events: "season", owner, makeGood: "Extra pitch days in September.",
    deliverables: [
      { id: `${partnerId}-1`, kind: "stand_visitors", label: "Pitch visitors", assetId: pitchId, scope: "season", target, current, unit: "people", measuredBy: "camera" },
      { id: `${partnerId}-2`, kind: "social_mentions", label: "Tagged posts on NIBIRU social", assetId: "soc-nibiru", scope: "season", target: 10, current: Math.round((10 * current) / target), unit: "posts", measuredBy: "social_scan" },
    ],
    payments: pay(fee, 2026, 2), documents: docs(name),
    activity: [{ at: "2026-06-20", who: owner, text: "Contract signed." }],
  };
}

export const DEALS: Deal[] = [
  {
    id: "d-redbull-26", partnerId: "p-redbull", season: 2026, title: "Presenting partner 2026", tier: "platinum", status: "active",
    fee: 420000, inKind: 0, exclusivity: "Energy drinks", events: "season", owner: "Alexandra B.", makeGood: "Extra LED rotation at the next festival, then 10% credit on the final invoice.",
    deliverables: [
      { id: "v1", kind: "stand_visitors", label: "Stand visitors", assetId: "st-prom-n", scope: "season", target: 60000, current: 34100, unit: "people", measuredBy: "camera" },
      { id: "v2", kind: "logo_screentime", label: "Logo screentime on Arena LED ring", assetId: "led-arena", scope: "season", target: 36000, current: 15800, unit: "s", measuredBy: "camera" },
      { id: "v3", kind: "naming_rights", label: "NIBIRU Arena presented by Red Bull", assetId: "nm-arena", scope: "season", target: 1, current: 1, unit: "in place", measuredBy: "manual" },
      { id: "v4", kind: "shoutouts", label: "MC mentions in the Arena", assetId: "mc-arena", scope: "season", target: 220, current: 96, unit: "mentions", measuredBy: "audio" },
      { id: "v5", kind: "social_mentions", label: "Tagged posts on NIBIRU social", assetId: "soc-nibiru", scope: "season", target: 60, current: 41, unit: "posts", measuredBy: "social_scan" },
      { id: "v6", kind: "pouring_rights", label: "Energy drink pouring rights", assetId: "pour-energy", scope: "season", target: 1, current: 1, unit: "in place", measuredBy: "manual" },
      { id: "v7", kind: "stand_visitors", label: "Festival stand visitors", assetId: "st-main", scope: "bp", target: 25000, current: 27400, unit: "people", measuredBy: "camera" },
      { id: "v8", kind: "shoutouts", label: "MC mentions on Main Stage", assetId: "mc-main", scope: "bp", target: 40, current: 44, unit: "mentions", measuredBy: "audio" },
    ],
    payments: pay(420000, 2026, 2), documents: docs("Red Bull"),
    activity: [
      { at: "2026-08-05", who: "SponSURF", text: "Logo screentime slipped below pace (80%). Alert sent." },
      { at: "2026-07-13", who: "Alexandra B.", text: "Sent Beach, Please! report to Ioana Marin." },
      { at: "2026-06-30", who: "Finance", text: "Payment 2 of 3 received (€168,000)." },
      { at: "2026-04-11", who: "Alexandra B.", text: "Contract signed." },
    ],
  },
  {
    id: "d-bt-26", partnerId: "p-bt", season: 2026, title: "Official banking partner 2026", tier: "gold", status: "active",
    fee: 260000, inKind: 0, exclusivity: "Banking & payments", events: "season", owner: "Alexandra B.", makeGood: "Extra MC mentions until the target is met.",
    deliverables: [
      { id: "b1", kind: "stand_visitors", label: "Stand visitors", assetId: "st-ent", scope: "season", target: 40000, current: 18200, unit: "people", measuredBy: "camera" },
      { id: "b2", kind: "logo_screentime", label: "Logo screentime on Arena arch", assetId: "ban-arch", scope: "season", target: 30000, current: 17900, unit: "s", measuredBy: "camera" },
      { id: "b3", kind: "shoutouts", label: "MC mentions on Center Stage", assetId: "mc-prom", scope: "season", target: 150, current: 51, unit: "mentions", measuredBy: "audio" },
      { id: "b4", kind: "social_mentions", label: "Tagged posts on NIBIRU social", assetId: "soc-nibiru", scope: "season", target: 40, current: 9, unit: "posts", measuredBy: "social_scan" },
      { id: "b5", kind: "hospitality", label: "VIP terrace tables", assetId: "hosp-vip", scope: "season", target: 20, current: 11, unit: "tables", measuredBy: "manual" },
    ],
    payments: pay(260000, 2026, 2), documents: docs("BT"),
    activity: [
      { at: "2026-08-04", who: "SponSURF", text: "Social posts behind pace (41%). Alert sent." },
      { at: "2026-04-20", who: "Alexandra B.", text: "Contract signed." },
    ],
  },
  {
    id: "d-ursus-26", partnerId: "p-ursus", season: 2026, title: "Official beer partner 2026", tier: "gold", status: "active",
    fee: 310000, inKind: 40000, exclusivity: "Beer", events: "season", owner: "Matei C.", makeGood: "Free bar space at Stardust.",
    deliverables: [
      { id: "m1", kind: "pouring_rights", label: "Beer pouring rights", assetId: "pour-beer", scope: "season", target: 1, current: 1, unit: "in place", measuredBy: "manual" },
      { id: "m2", kind: "stand_visitors", label: "Bar visitors", assetId: "st-food", scope: "season", target: 55000, current: 33900, unit: "people", measuredBy: "camera" },
      { id: "m3", kind: "logo_screentime", label: "Logo screentime on Promenade flags", assetId: "ban-flags", scope: "season", target: 40000, current: 26100, unit: "s", measuredBy: "camera" },
      { id: "m4", kind: "logo_screentime", label: "Main Stage LED wings", assetId: "led-main", scope: "bp", target: 1800, current: 2140, unit: "s", measuredBy: "livestream" },
      { id: "m5", kind: "shoutouts", label: "MC mentions on Center Stage", assetId: "mc-prom", scope: "season", target: 120, current: 70, unit: "mentions", measuredBy: "audio" },
    ],
    payments: pay(310000, 2026, 2), documents: docs("Ursus"),
    activity: [{ at: "2026-04-02", who: "Matei C.", text: "Contract signed." }],
  },
  {
    id: "d-oppo-26", partnerId: "p-oppo", season: 2026, title: "Festival partner: Beach, Please!, Galaxia, Nebula X", tier: "silver", status: "active",
    fee: 140000, inKind: 0, exclusivity: null, events: ["bp", "galaxia", "nebula"], owner: "Matei C.", makeGood: "Extra stand day at Nebula X.",
    deliverables: [
      { id: "x1", kind: "stand_visitors", label: "Stand visitors", assetId: "st-arena", scope: "bp", target: 12000, current: 13950, unit: "people", measuredBy: "camera" },
      { id: "x2", kind: "stand_visitors", label: "Stand visitors", assetId: "st-arena", scope: "galaxia", target: 8000, current: 6100, unit: "people", measuredBy: "camera" },
      { id: "x3", kind: "stand_visitors", label: "Stand visitors", assetId: "st-arena", scope: "nebula", target: 9000, current: 0, unit: "people", measuredBy: "camera" },
      { id: "x4", kind: "logo_screentime", label: "Main Stage LED wings", assetId: "led-main", scope: "bp", target: 1200, current: 1310, unit: "s", measuredBy: "livestream" },
      { id: "x5", kind: "social_mentions", label: "Tagged Beach, Please! posts", assetId: "soc-bp", scope: "bp", target: 20, current: 23, unit: "posts", measuredBy: "social_scan" },
    ],
    payments: pay(140000, 2026, 2), documents: docs("OPPO"),
    activity: [
      { at: "2026-07-20", who: "SponSURF", text: "Galaxia stand visitors ended at 76% of target. Make-good owed." },
      { at: "2026-05-14", who: "Matei C.", text: "Contract signed." },
    ],
  },
  {
    id: "d-cocacola-26", partnerId: "p-cocacola", season: 2026, title: "Official soft drinks supplier 2026", tier: "bronze", status: "active",
    fee: 60000, inKind: 45000, exclusivity: "Soft drinks", events: "season", owner: "Matei C.", makeGood: "Extend sampling into September events.",
    deliverables: [
      { id: "l1", kind: "sampling", label: "Free Coca-Cola handed out", assetId: "pour-soft", scope: "season", target: 120000, current: 71000, unit: "cans", measuredBy: "manual" },
      { id: "l2", kind: "stand_visitors", label: "Stand visitors", assetId: "st-beach", scope: "season", target: 20000, current: 7900, unit: "people", measuredBy: "camera" },
      { id: "l3", kind: "social_mentions", label: "Tagged posts on NIBIRU social", assetId: "soc-nibiru", scope: "season", target: 12, current: 3, unit: "posts", measuredBy: "social_scan" },
    ],
    payments: pay(60000, 2026, 2), documents: docs("Coca-Cola"),
    activity: [{ at: "2026-05-30", who: "Matei C.", text: "Contract signed." }],
  },
  {
    id: "d-emag-26", partnerId: "p-emag", season: 2026, title: "Festival partner: Beach, Please!, Retrograde", tier: "silver", status: "active",
    fee: 85000, inKind: 0, exclusivity: "E-commerce", events: ["bp", "retro"], owner: "Alexandra B.", makeGood: "Extra MC mentions at Retrograde.",
    deliverables: [
      { id: "r1", kind: "stand_visitors", label: "Stand visitors", assetId: "st-prom-s", scope: "bp", target: 9000, current: 8100, unit: "people", measuredBy: "camera" },
      { id: "r2", kind: "stand_visitors", label: "Stand visitors", assetId: "st-prom-s", scope: "retro", target: 7000, current: 0, unit: "people", measuredBy: "camera" },
      { id: "r3", kind: "shoutouts", label: "MC mentions on Main Stage", assetId: "mc-main", scope: "bp", target: 20, current: 9, unit: "mentions", measuredBy: "audio" },
      { id: "r4", kind: "social_mentions", label: "Tagged Beach, Please! posts", assetId: "soc-bp", scope: "bp", target: 10, current: 12, unit: "posts", measuredBy: "social_scan" },
    ],
    payments: pay(85000, 2026, 1), documents: docs("eMAG"),
    activity: [{ at: "2026-07-13", who: "SponSURF", text: "Beach, Please! MC mentions ended at 45%. Make-good owed at Retrograde." }],
  },
  {
    id: "d-essence-26", partnerId: "p-essence", season: 2026, title: "Festival partner: K-Pop Days", tier: "silver", status: "completed",
    fee: 48000, inKind: 0, exclusivity: "Cosmetics", events: ["kpop"], owner: "Alexandra B.", makeGood: "None needed.",
    deliverables: [
      { id: "k1", kind: "stand_visitors", label: "Stand visitors", assetId: "st-arena", scope: "kpop", target: 6000, current: 7420, unit: "people", measuredBy: "camera" },
      { id: "k2", kind: "logo_screentime", label: "Arena LED ring", assetId: "led-arena", scope: "kpop", target: 1500, current: 1720, unit: "s", measuredBy: "camera" },
      { id: "k3", kind: "social_mentions", label: "Tagged posts on NIBIRU social", assetId: "soc-nibiru", scope: "kpop", target: 15, current: 19, unit: "posts", measuredBy: "social_scan" },
    ],
    payments: pay(48000, 2026, 2), documents: docs("essence"),
    activity: [{ at: "2026-08-03", who: "SponSURF", text: "All goals met. Final report ready to send." }],
  },
  {
    id: "d-hs-26", partnerId: "p-hs", season: 2026, title: "Festival partner: Rock Days, Stardust", tier: "silver", status: "active",
    fee: 72000, inKind: 15000, exclusivity: null, events: ["rock", "stardust"], owner: "Matei C.", makeGood: "Extra LED rotation at Stardust.",
    deliverables: [
      { id: "g1", kind: "stand_visitors", label: "Stand visitors", assetId: "st-prom-s", scope: "rock", target: 5000, current: 3900, unit: "people", measuredBy: "camera" },
      { id: "g2", kind: "stand_visitors", label: "Stand visitors", assetId: "st-prom-s", scope: "stardust", target: 4000, current: 0, unit: "people", measuredBy: "camera" },
      { id: "g3", kind: "logo_screentime", label: "Promenade LED wall", assetId: "led-prom", scope: "rock", target: 900, current: 1020, unit: "s", measuredBy: "camera" },
    ],
    payments: pay(72000, 2026, 2), documents: docs("Head & Shoulders + Old Spice"),
    activity: [{ at: "2026-06-12", who: "Matei C.", text: "Contract signed." }],
  },
  {
    id: "d-lidl-26", partnerId: "p-lidl", season: 2026, title: "Official retail partner 2026", tier: "gold", status: "active",
    fee: 240000, inKind: 30000, exclusivity: "Retail", events: "season", owner: "Alexandra B.", makeGood: "Extra social posts and a bigger store sign.",
    deliverables: [
      { id: "li1", kind: "naming_rights", label: "Tiroliana Lidl (zipline)", assetId: "nm-zip", scope: "season", target: 1, current: 1, unit: "in place", measuredBy: "manual" },
      { id: "li2", kind: "naming_rights", label: "Terenuri de padel by Lidl", assetId: "nm-padel", scope: "season", target: 1, current: 1, unit: "in place", measuredBy: "manual" },
      { id: "li3", kind: "stand_visitors", label: "Magazin Lidl visitors", assetId: "pz-e", scope: "season", target: 45000, current: 26800, unit: "people", measuredBy: "camera" },
      { id: "li4", kind: "stand_visitors", label: "Lidl pitch visitors", assetId: "pz-d", scope: "season", target: 20000, current: 9100, unit: "people", measuredBy: "camera" },
      { id: "li5", kind: "social_mentions", label: "Tagged posts on NIBIRU social", assetId: "soc-nibiru", scope: "season", target: 30, current: 17, unit: "posts", measuredBy: "social_scan" },
    ],
    payments: pay(240000, 2026, 2), documents: docs("Lidl"),
    activity: [{ at: "2026-04-28", who: "Alexandra B.", text: "Contract signed." }],
  },
  activation("p-glo", "glo hilo · Join the Circle lounge 2026", 90000, "pz-g", 22000, 13400, "Matei C."),
  activation("p-sprite", "Sprite pitch 2026", 35000, "pz-l", 9000, 6300, "Matei C."),
  activation("p-takis", "Takis pitch 2026", 30000, "pz-n", 8000, 4100, "Matei C."),
  activation("p-jager", "Jägermeister bar 2026", 70000, "pz-s", 16000, 10900, "Alexandra B."),
  activation("p-bump", "Bump App pitch 2026", 25000, "pz-m", 7000, 2600, "Matei C."),
  activation("p-bumbu", "Bumbu bar 2026", 40000, "pz-o", 10000, 6800, "Matei C."),
  activation("p-velo", "VELO pitch 2026", 45000, "pz-q", 9000, 5200, "Matei C."),
  activation("p-kent", "Kent lounge 2026", 50000, "pz-v", 11000, 7900, "Alexandra B."),
  activation("p-stayfit", "Stay Fit pitch 2026", 25000, "pz-t", 6000, 2100, "Matei C."),
  activation("p-promotors", "Promotors pitch 2026", 20000, "pz-y", 5000, 3300, "Matei C."),
  // 2027 pipeline
  {
    id: "d-redbull-27", partnerId: "p-redbull", season: 2027, title: "Presenting partner 2027 (renewal)", tier: "platinum", status: "negotiation",
    fee: 480000, inKind: 0, exclusivity: "Energy drinks", events: "season", owner: "Alexandra B.", makeGood: "", probability: 70,
    deliverables: [], payments: [], documents: [], activity: [{ at: "2026-11-28", who: "Alexandra B.", text: "Sent 2026 season report and renewal offer." }],
  },
  {
    id: "d-bt-27", partnerId: "p-bt", season: 2027, title: "Official banking partner 2027 (renewal)", tier: "gold", status: "proposal",
    fee: 280000, inKind: 0, exclusivity: "Banking & payments", events: "season", owner: "Alexandra B.", makeGood: "", probability: 60,
    deliverables: [], payments: [], documents: [], activity: [{ at: "2026-12-02", who: "Alexandra B.", text: "Proposal sent." }],
  },
  {
    id: "d-takis-27", partnerId: "p-takis", season: 2027, title: "Official snacks partner 2027 (upgrade)", tier: "gold", status: "proposal",
    fee: 95000, inKind: 20000, exclusivity: "Snacks", events: "season", owner: "Matei C.", makeGood: "", probability: 40,
    deliverables: [], payments: [], documents: [], activity: [{ at: "2026-12-09", who: "Matei C.", text: "First call, proposal sent." }],
  },
  {
    id: "d-jager-27", partnerId: "p-jager", season: 2027, title: "Spirits partner 2027 (upgrade)", tier: "gold", status: "lead",
    fee: 200000, inKind: 0, exclusivity: "Spirits", events: "season", owner: "Alexandra B.", makeGood: "", probability: 15,
    deliverables: [], payments: [], documents: [], activity: [{ at: "2026-12-11", who: "Alexandra B.", text: "Upgrade call booked for January." }],
  },
  {
    id: "d-bump-27", partnerId: "p-bump", season: 2027, title: "Festival partner: Galaxia 2027", tier: "silver", status: "lead",
    fee: 60000, inKind: 0, exclusivity: null, events: ["galaxia"], owner: "Matei C.", makeGood: "", probability: 20,
    deliverables: [], payments: [], documents: [], activity: [],
  },
];

export const CAMERAS: Camera[] = [
  { id: "cam-p1", name: "Stand P1 camera", zoneId: "promenade", assetId: "st-prom-n", live: true, kind: "cctv" },
  { id: "cam-p2", name: "Stand P2 camera", zoneId: "promenade", assetId: "st-prom-s", live: true, kind: "cctv" },
  { id: "cam-a1", name: "Arena Plaza stand camera", zoneId: "arena", assetId: "st-arena", live: true, kind: "cctv" },
  { id: "cam-f1", name: "Food Field bar camera", zoneId: "food", assetId: "st-food", live: true, kind: "cctv" },
  { id: "cam-e1", name: "Entrance Plaza stand camera", zoneId: "entrance", assetId: "st-ent", live: false, kind: "cctv" },
  { id: "cam-b1", name: "Beach Club deck camera", zoneId: "beach", assetId: "st-beach", live: true, kind: "cctv" },
  { id: "cam-m1", name: "Main Stage left stand camera", zoneId: "main", assetId: "st-main", live: false, kind: "cctv" },
  { id: "cam-ring", name: "Arena LED ring camera", zoneId: "arena", assetId: "led-arena", live: true, kind: "cctv" },
  { id: "cam-arch", name: "Arena arch camera", zoneId: "arena", assetId: "ban-arch", live: true, kind: "cctv" },
  { id: "cam-flags", name: "Promenade flags camera", zoneId: "promenade", assetId: "ban-flags", live: true, kind: "webcam" },
  { id: "cam-wall", name: "Promenade LED wall camera", zoneId: "promenade", assetId: "led-prom", live: false, kind: "cctv" },
  { id: "ls-main", name: "Main Stage livestream", zoneId: "main", assetId: "led-main", live: false, kind: "livestream" },
];

const guess = ["p-redbull", "p-bt", "p-ursus", "p-cocacola", "p-redbull", "p-ursus", "p-bt", "p-redbull", "p-cocacola", "p-ursus", "p-redbull", "p-bt", "p-ursus", "p-redbull"];
const cams = ["cam-p1", "cam-ring", "cam-f1", "cam-b1", "cam-arch", "cam-flags", "cam-e1", "cam-p1", "cam-b1", "cam-f1", "cam-ring", "cam-arch", "cam-flags", "cam-a1"];
export const REVIEW_ITEMS: ReviewItem[] = guess.map((g, i) => ({
  id: `rv${i + 1}`,
  cameraId: cams[i],
  guessPartnerId: g,
  confidence: [0.62, 0.55, 0.71, 0.48, 0.66, 0.58, 0.52, 0.69, 0.61, 0.57, 0.64, 0.5, 0.6, 0.67][i],
  kind: i % 3 === 0 ? "stand_visitors" : "logo_screentime",
  at: `21:${String(38 - i * 2).padStart(2, "0")}`,
  hue: (i * 47) % 360,
}));

export const PACKAGES: PackageTemplate[] = [
  {
    id: "pk-platinum", name: "Platinum", tier: "platinum", fromPrice: 350000,
    description: "One per season. Name on the venue, a prime stand all summer and the most stage time.",
    items: [
      { kind: "naming_rights", label: "Naming rights", assetId: "nm-arena", target: 1, unit: "in place", measuredBy: "manual" },
      { kind: "stand_visitors", label: "Stand visitors", assetId: "st-prom-n", target: 60000, unit: "people", measuredBy: "camera" },
      { kind: "logo_screentime", label: "Logo screentime", assetId: "led-arena", target: 36000, unit: "s", measuredBy: "camera" },
      { kind: "shoutouts", label: "MC mentions", assetId: "mc-arena", target: 200, unit: "mentions", measuredBy: "audio" },
      { kind: "social_mentions", label: "Tagged posts", assetId: "soc-nibiru", target: 50, unit: "posts", measuredBy: "social_scan" },
    ],
  },
  {
    id: "pk-gold", name: "Gold", tier: "gold", fromPrice: 200000,
    description: "Category exclusivity for the season, a stand and steady visibility on the promenade.",
    items: [
      { kind: "stand_visitors", label: "Stand visitors", assetId: "st-ent", target: 40000, unit: "people", measuredBy: "camera" },
      { kind: "logo_screentime", label: "Logo screentime", assetId: "ban-flags", target: 30000, unit: "s", measuredBy: "camera" },
      { kind: "shoutouts", label: "MC mentions", assetId: "mc-prom", target: 120, unit: "mentions", measuredBy: "audio" },
      { kind: "social_mentions", label: "Tagged posts", assetId: "soc-nibiru", target: 30, unit: "posts", measuredBy: "social_scan" },
    ],
  },
  {
    id: "pk-silver", name: "Silver", tier: "silver", fromPrice: 40000,
    description: "Price per festival. A stand and stage visibility at the festivals the brand picks.",
    items: [
      { kind: "stand_visitors", label: "Stand visitors", assetId: "st-arena", target: 8000, unit: "people", measuredBy: "camera" },
      { kind: "logo_screentime", label: "Main Stage LED wings", assetId: "led-main", target: 1200, unit: "s", measuredBy: "livestream" },
      { kind: "shoutouts", label: "MC mentions", assetId: "mc-main", target: 20, unit: "mentions", measuredBy: "audio" },
      { kind: "social_mentions", label: "Tagged posts", assetId: "soc-bp", target: 10, unit: "posts", measuredBy: "social_scan" },
    ],
  },
  {
    id: "pk-bronze", name: "Bronze", tier: "bronze", fromPrice: 30000,
    description: "Product supplied to the venue, part of the fee paid in kind.",
    items: [
      { kind: "sampling", label: "Product sampling", assetId: "pour-soft", target: 50000, unit: "units", measuredBy: "manual" },
      { kind: "stand_visitors", label: "Stand visitors", assetId: "st-beach", target: 15000, unit: "people", measuredBy: "camera" },
      { kind: "social_mentions", label: "Tagged posts", assetId: "soc-nibiru", target: 10, unit: "posts", measuredBy: "social_scan" },
    ],
  },
];

export const TEAM = [
  { name: "Alexandra B.", role: "Head of partnerships", access: "Admin" },
  { name: "Matei C.", role: "Partnership manager", access: "Editor" },
  { name: "Finance", role: "Invoices and payments", access: "Payments only" },
  { name: "Ops desk", role: "Cameras and on-site fixes", access: "Live and Review" },
];

export const CHANNELS = [
  { id: "ch1", platform: "Instagram", handle: "@nibiru.ro", watching: "Tagged posts, stories, #nibiru", status: "Scanning" },
  { id: "ch2", platform: "TikTok", handle: "@nibiru", watching: "Tagged posts, #nibiru", status: "Scanning" },
  { id: "ch3", platform: "Instagram", handle: "@beachplease.festival", watching: "Tagged posts during Beach, Please!", status: "Paused (festival over)" },
  { id: "ch4", platform: "YouTube", handle: "NIBIRU Live", watching: "Main Stage livestream, logo on screen", status: "Waiting for next festival" },
];

// Visitors per hour at all stands today (for charts). Index 0 = 14:00.
export const TODAY_HOURLY = [820, 1150, 1690, 2240, 2810, 3620, 4480, 5210, 5390, 0, 0, 0, 0];
export const HOURS = ["14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "00", "01", "02"];
