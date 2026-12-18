# SponSURF front end (handoff)

The full SponSURF platform front end, set at NIBIRU (Costinești). It runs on demo data in the browser,
so there is **no backend call anywhere yet**. This package is meant for wiring it to the real backend.

- Stack: React 19, TypeScript, Vite 6, Tailwind CSS 4, three.js (3D Promenade), lucide-react icons, react-router (HashRouter).
- Designs: two Figma files go with this package (all platform screens in light and dark, and a separate Promenade 3D file).

## Run it

```
npm install
npm run dev        # http://localhost:5175
npm run typecheck  # TypeScript check
npm run build      # static build in dist/
```

## Screens (routes)

| Route | Screen |
|---|---|
| `#/` | Overview: goals on pace, partner goal table, 3D Promenade with stand cameras |
| `#/stands` | Stands right now: stand cameras, how full each brand's stands are |
| `#/stages` | Stages + livestream: screen time on LED screens and the stream |
| `#/social` | Social media: tracked accounts and posts |
| `#/review` | Review queue: swipe yes/no on uncertain detections and posts |
| `#/cameras` | Camera health: live / needs a look / offline, uptime |
| `#/compare` | Festival vs. festival, 2025 vs. 2026 |
| `#/partners`, `#/partners/:id` | Partners list, partner page (performance, cameras, contract, proof, reports) |
| `#/deals`, `#/deals/:id`, `#/deals/new` | Deal pipeline, deal page, 5-step deal builder |
| `#/reports`, `#/report/:dealId/:scope` | Reports, sponsor-facing report page |
| `#/festivals/:id` | One festival |
| `#/setup` | Venue, festivals, cameras, social accounts, packages, team, language and currency |

## Where the data comes from today (what to replace with API calls)

All demo data is in `src/data/`. The domain model is in `src/data/types.ts` (read this first):

```
Partner (a brand) ──< Deal (one per season: tier, fee, status)
Deal ──< Deliverable (stand visitors, logo screen time, MC shoutouts, social posts, naming/pouring rights…)
Deliverable.scope   = "season" or one festival id
Deliverable.assetId = the bookable thing at the venue (stand, LED screen, MC slot…)
Deliverable.current = what the measurement (cameras, livestream, audio, social scan) has counted so far
```

| File | Holds | Likely backend source |
|---|---|---|
| `data/mock.ts` | venue, season, zones, festivals (`EVENTS`), assets, partners, deals with deliverables and payments, cameras, review items, packages, team | main database |
| `data/store.tsx` | app state and every **write** (save deal, change status/tier, mark paid, resolve review, send report). Saved in localStorage today | API endpoints for these actions |
| `data/health.ts` | camera health (state, uptime, fps, last frame) | camera / CV service |
| `data/media.ts` | social accounts and posts, stage screens, ad slots, livestream hits and viewers | scrapers, livestream detection |
| `data/promenade.ts` | every spot of the official NIBIRU map 2026, stand cameras, demo CCTV clips | static config + camera list |
| `data/compare.ts` | per-festival yearly numbers (2025 vs 2026) | aggregates |
| `components/Crowding.tsx` | live people-at-stand counts (randomly drifting now) | live CV counts (WebSocket) |
| `lib/kpi.ts` | the maths: `pace()` (delivered vs. what should be done by now), alerts, booking clashes, formatting | can stay in the front end, or move server-side |

"Today" is fixed at Thu 6 Aug 2026, 21:40 (`DEMO_TODAY`, `DEMO_NOW` in `data/mock.ts`). Replace with the real clock.

The simplest path: keep the shapes in `types.ts` as the API contract, have the backend return those objects,
and replace the imports from `data/mock.ts` with fetches (for example in `StoreProvider`).

## Not real (on purpose)

- Contract upload in the deal builder is simulated (it returns a sample contract from `pages/DealStart.tsx`).
- Partner brands are the ones on the official NIBIRU map 2026; deals, contacts, fees and numbers are made up.
- Camera pictures are rendered from the 3D Promenade or are demo clips in `public/`.
- Romanian translation (`lib/i18n.ts`) swaps on-screen text from a table. It is a prototype shortcut; a real app should use `t("key")` calls.
