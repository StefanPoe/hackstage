// Demo numbers for the "Compare" page: each festival in 2025 and 2026.
// 2026 festivals after the demo date have no numbers yet.
import { DEMO_TODAY, EVENTS } from "./mock";

export type Year = 2025 | 2026;

export interface FestivalYear {
  eventId: string;
  year: Year;
  days: number;
  done: boolean;
  visitors: number; // total over the festival
  standVisitors: number;
  screentime: number; // seconds of partner logos on screen
  mentions: number; // MC mentions
  posts: number; // tagged posts with a partner
  partners: number;
  revenue: number; // EUR, sponsorship
  goalsOnPace: number; // %
}

export const METRICS: { key: keyof FestivalYear; label: string; unit: "people" | "s" | "count" | "eur" | "%"; perDay: boolean }[] = [
  { key: "visitors", label: "Festival visitors", unit: "people", perDay: true },
  { key: "standVisitors", label: "Stand visitors", unit: "people", perDay: true },
  { key: "screentime", label: "Logo screentime", unit: "s", perDay: true },
  { key: "mentions", label: "MC mentions", unit: "count", perDay: true },
  { key: "posts", label: "Tagged posts", unit: "count", perDay: true },
  { key: "partners", label: "Partners on site", unit: "count", perDay: false },
  { key: "revenue", label: "Sponsorship revenue", unit: "eur", perDay: false },
  { key: "goalsOnPace", label: "Goals met or on pace", unit: "%", perDay: false },
];

const seed = (t: string) => [...t].reduce((a, c) => (a * 31 + c.charCodeAt(0)) >>> 0, 7);
const days = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1;

function make(eventId: string, year: Year): FestivalYear {
  const e = EVENTS.find((x) => x.id === eventId)!;
  const s = seed(eventId + year);
  const d = days(e.start, e.end);
  // 2025 ran a little smaller and with fewer partners; the factor varies per festival.
  const f = year === 2026 ? 1 : 0.74 + (seed(eventId) % 24) / 100;
  const visitors = Math.round(e.expected * d * f * (0.94 + (s % 10) / 100));
  const partners = Math.max(3, Math.round((5 + (seed(eventId) % 7)) * (year === 2026 ? 1 : 0.8)));
  return {
    eventId,
    year,
    days: d,
    done: year === 2025 || e.end < DEMO_TODAY,
    visitors,
    standVisitors: Math.round(visitors * (0.21 + (s % 9) / 100)),
    screentime: Math.round(d * (2400 + (s % 1400)) * f),
    mentions: Math.round(d * (14 + (s % 9)) * f),
    posts: Math.round(d * (9 + (s % 12)) * (year === 2026 ? 1.25 : 1)),
    partners,
    revenue: Math.round((partners * (38000 + (s % 30) * 1000) * (year === 2026 ? 1 : 0.86)) / 1000) * 1000,
    goalsOnPace: year === 2026 ? 78 + (s % 18) : 64 + (s % 20),
  };
}

export const FESTIVAL_YEARS: FestivalYear[] = EVENTS.flatMap((e) => [make(e.id, 2025), make(e.id, 2026)]);
export const fy = (eventId: string, year: Year) => FESTIVAL_YEARS.find((x) => x.eventId === eventId && x.year === year)!;
