// The NIBIRU Promenade (Costinești), modelled from the official 2026 map
// ("Harta oficială 2026", nibiru.net/harta/harta-oficiala-2026-v2.webp) and the
// Promenade page (nibiru.net/promenada).
//
// Every position is given in pixels of a 1920 × 1008 copy of the official map
// (`px: [x, y]`). `toWorld()` turns that into metres for the 3D scene:
// 1 map pixel ≈ 0.25 m, so the park comes out at roughly 260 × 190 m, which
// matches the "over 50,000 m²" on the Promenade page. North is up on the map
// and −Z in 3D; the Black Sea is to the east (+X).
//
// Letters are the map's own codes. The map uses two sets of letters: purple
// circles (NIBIRU locations, experiences, sport and music spots) and pink
// circles (the brands listed under "Parteneri"). Both are kept as printed.

export type PoiKind = "location" | "experience" | "sport" | "music" | "partner";

export interface Poi {
  id: string;
  code: string; // letter printed on the official map
  name: string; // as printed on the map legend, in normal case
  kind: PoiKind;
  px: [number, number];
  partnerId?: string; // for brand activations: the partner in mock.ts
  blurb?: string;
}

export const MAP_SCALE = 0.25; // metres per map pixel
export const MAP_ORIGIN: [number, number] = [1290, 565];

export function toWorld([x, y]: [number, number]): { x: number; z: number } {
  return { x: (x - MAP_ORIGIN[0]) * MAP_SCALE, z: (y - MAP_ORIGIN[1]) * MAP_SCALE };
}

export const KIND_LABEL: Record<PoiKind, string> = {
  location: "NIBIRU locations",
  experience: "Experiences",
  sport: "Sport",
  music: "Music spots",
  partner: "Partner activations",
};

// Purple letters ("Locații NIBIRU", "Experiențe", "Sport", "Music spot").
export const PLACES: Poi[] = [
  { id: "loc-a", code: "A", name: "NIBIRU Arena", kind: "location", px: [1292, 812], blurb: "Ticketed concert hall on the south side, behind the palm plaza." },
  { id: "loc-b", code: "B", name: "NIBIRU Central Stage", kind: "location", px: [1605, 340], blurb: "Daily free concerts at 17:00+, included in the Promenade ticket." },
  { id: "loc-c", code: "C", name: "Berăria NIBIRU by Ursus", kind: "location", px: [885, 365], blurb: "Beer hall by the west gate (ticketed separately)." },
  { id: "loc-d", code: "D", name: "The Fool Stand-up Comedy", kind: "location", px: [1470, 650] },
  { id: "exp-e", code: "E", name: "Hype Play", kind: "experience", px: [1517, 703], blurb: "Interactive kids' universe: slides, domes and play decks." },
  { id: "exp-f", code: "F", name: "Parc de distracții", kind: "experience", px: [1035, 275], blurb: "Amusement park: carousels, Fly Tour, pendulum, bumper cars." },
  { id: "exp-g", code: "G", name: "Muzeul Planetelor", kind: "experience", px: [1120, 675], blurb: "Planet Museum: giant planets spread over the west garden." },
  { id: "exp-h", code: "H", name: "Roata panoramică", kind: "experience", px: [1005, 445], blurb: "40 m panoramic wheel." },
  { id: "exp-i", code: "I", name: "NIBIRU Space Theatre", kind: "experience", px: [1435, 537] },
  { id: "exp-j", code: "J", name: "Tiroliana Lidl", kind: "experience", px: [1183, 584], blurb: "Zipline over the planet garden, branded by Lidl." },
  { id: "exp-k", code: "K", name: "Internet café: Aryo Gaming / No Name Lounge", kind: "experience", px: [1516, 523] },
  { id: "exp-l", code: "L", name: "Expo Reptile", kind: "experience", px: [989, 551] },
  { id: "exp-m", code: "M", name: "Soundwaves Tattoo", kind: "experience", px: [1550, 541] },
  { id: "exp-n", code: "N", name: "Codițe Afro by Nazra", kind: "experience", px: [1393, 486] },
  { id: "spt-o", code: "O", name: "Teren de basket by BT", kind: "sport", px: [1156, 413], blurb: "Outdoor basketball court, branded by BT." },
  { id: "spt-p", code: "P", name: "Terenuri de padel by Lidl", kind: "sport", px: [1206, 415], blurb: "Two padel courts, branded by Lidl." },
  { id: "spt-q", code: "Q", name: "Roller Rink by Energy Games", kind: "sport", px: [874, 507] },
  { id: "mus-r", code: "R", name: "Eclipse Music Spot", kind: "music", px: [1321, 452] },
  { id: "mus-s", code: "S", name: "Domeniile Mitroi", kind: "music", px: [1124, 309] },
  { id: "mus-t", code: "T", name: "The Bus", kind: "music", px: [1050, 505] },
  { id: "mus-v", code: "V", name: "Piața NIBIRU", kind: "music", px: [1400, 563] },
];

// Pink letters: the "Parteneri" list of the official map. Several brands have
// more than one spot (Red Bull three, Ursus three, Lidl two).
export const ACTIVATIONS: Poi[] = [
  { id: "pz-a", code: "A", name: "Ursus Cooler", kind: "partner", px: [1115, 380], partnerId: "p-ursus" },
  { id: "pz-b", code: "B", name: "Ursus Sports Bar", kind: "partner", px: [1173, 382], partnerId: "p-ursus" },
  { id: "pz-c", code: "C", name: "Ursus Remix", kind: "partner", px: [1635, 522], partnerId: "p-ursus" },
  { id: "pz-d", code: "D", name: "Lidl", kind: "partner", px: [1058, 484], partnerId: "p-lidl" },
  { id: "pz-e", code: "E", name: "Magazin Lidl", kind: "partner", px: [1702, 418], partnerId: "p-lidl" },
  { id: "pz-f", code: "F", name: "Coca-Cola", kind: "partner", px: [923, 489], partnerId: "p-cocacola" },
  { id: "pz-g", code: "G", name: "glo hilo · Join the Circle", kind: "partner", px: [1200, 752], partnerId: "p-glo" },
  { id: "pz-h", code: "H", name: "BT", kind: "partner", px: [996, 501], partnerId: "p-bt" },
  { id: "pz-j", code: "J", name: "eMAG", kind: "partner", px: [1003, 397], partnerId: "p-emag" },
  { id: "pz-k", code: "K", name: "essence", kind: "partner", px: [993, 418], partnerId: "p-essence" },
  { id: "pz-l", code: "L", name: "Sprite", kind: "partner", px: [1020, 415], partnerId: "p-sprite" },
  { id: "pz-m", code: "M", name: "Bump App", kind: "partner", px: [1055, 429], partnerId: "p-bump" },
  { id: "pz-n", code: "N", name: "Takis", kind: "partner", px: [1040, 446], partnerId: "p-takis" },
  { id: "pz-o", code: "O", name: "Bumbu", kind: "partner", px: [1077, 451], partnerId: "p-bumbu" },
  { id: "pz-p", code: "P", name: "OPPO", kind: "partner", px: [1103, 455], partnerId: "p-oppo" },
  { id: "pz-q", code: "Q", name: "VELO", kind: "partner", px: [1084, 396], partnerId: "p-velo" },
  { id: "pz-r", code: "R", name: "Head & Shoulders + Old Spice", kind: "partner", px: [1108, 409], partnerId: "p-hs" },
  { id: "pz-s", code: "S", name: "Jägermeister", kind: "partner", px: [1206, 567], partnerId: "p-jager" },
  { id: "pz-t", code: "T", name: "Stay Fit", kind: "partner", px: [1212, 590], partnerId: "p-stayfit" },
  { id: "pz-u1", code: "U", name: "Red Bull · Promenada", kind: "partner", px: [1034, 387], partnerId: "p-redbull" },
  { id: "pz-u2", code: "U", name: "Red Bull · Planet garden", kind: "partner", px: [1209, 640], partnerId: "p-redbull" },
  { id: "pz-u3", code: "U", name: "Red Bull · East gate", kind: "partner", px: [1635, 570], partnerId: "p-redbull" },
  { id: "pz-v", code: "V", name: "Kent", kind: "partner", px: [1423, 595], partnerId: "p-kent" },
  { id: "pz-y", code: "Y", name: "Promotors", kind: "partner", px: [1461, 441], partnerId: "p-promotors" },
];

export const ALL_POIS: Poi[] = [...PLACES, ...ACTIVATIONS];

// Facts from nibiru.net/promenada, shown next to the 3D view.
export const PROMENADE_FACTS = [
  { label: "Area", value: "50,000+ m²", note: "on the Black Sea shore" },
  { label: "Opens", value: "17:00", note: "every day" },
  { label: "Trees & plants", value: "5,000+" },
  { label: "Food concepts", value: "30+", note: "restaurants and cafés" },
  { label: "Panoramic wheel", value: "40 m" },
  { label: "Ticket", value: "from 10 lei", note: "per day, online" },
];

// Food Corner (1–48), Cafenea/Bar (49–56) and Fashion Street (1–27) on the map legend.
export const FOOD_CORNER = [
  "American Ice Cream", "Eat Here Donuts", "Famous Waffles", "Pizza Vibe", "Nikos Greek Taverna", "Burgr Factory", "August Rumenit",
  "Splendid Chicken", "Cartofisserie", "La Mici", "Treevi & Bao House", "The Food Story", "Sea You Noodles", "Domino's", "Trenta Pizza",
  "Shaormeria Băneasa", "Pizza Mafia", "Burgerini", "Dabo", "KFC", "Taco Bell", "Cannoleria", "Macaroni", "Reina", "Bulevard Doner",
  "Texas BBQ", "Meat Inc", "Panadrino", "Vafe Obraznice", "Pure Vibe", "Pokka Churros", "Buzz Over", "Ruby", "Kranz", "Lotto", "Dooz",
  "Vitium Burgers", "Boutique Sweet", "La Balci", "Galactic Popcorn", "Japanos", "Gold Baklava", "Sombrero", "Ikaria", "Le Jambon",
  "Transalpina", "Krust", "Plescavița",
];
export const CAFES = ["5 To Go", "Pick Up Coffee", "Tanz", "KAF", "Daiana Dines", "Book Zone + Cafenea", "Domeniile Ostrov", "Altos Bar"];
export const FASHION_STREET = [
  "PORC", "Bogas", "Neovista", "Made by Society", "Noriel", "Young Rich White", "Ice Concept", "Eau Dubai", "Flash Art",
  "Secret Fashion Society", "Signature by G", "Modish", "Lainer", "FDA", "Party Shop", "Urban Brands", "Maws Shop", "Waves",
  "Girl Code", "Hamza", "Minigo", "Dahlia", "Art Area", "Southside", "Barner", "Grim", "Minigo",
];

// One CCTV camera per partner pitch (shown when a stand is clicked in the 3D view).
export interface StandCamera {
  id: string;
  poiId: string;
  name: string; // as burned into the picture, e.g. "CAM-04 · LIDL"
  live: boolean;
}
export const STAND_CAMERAS: StandCamera[] = ACTIVATIONS.map((a, i) => ({
  id: `cam-${a.id}`,
  poiId: a.id,
  name: `CAM-${String(i + 1).padStart(2, "0")} · ${a.name.toUpperCase()}`,
  live: a.id !== "pz-y", // one camera is offline in the demo
}));
export const cameraForPoi = (poiId: string) => STAND_CAMERAS.find((c) => c.poiId === poiId);

/** Stages that have a CCTV camera on their screen (map ids). */
export const STAGE_POIS = ["loc-a", "loc-b", "mus-r", "mus-v"];

/** A CCTV camera on the 3D Promenade. Cameras can be moved, added and pointed at another stand or stage. */
export interface PromCam {
  id: string;
  name: string;
  target: string; // POI id of the stand or stage it watches
  x: number; // world position (metres)
  z: number;
  h: number; // height of the camera head
}

// Recorded demo clips from the SponSURF CCTV renderer (public/media/demo_cctv in
// the main app), for the partners that have one.
export const DEMO_CLIPS: Record<string, string> = {
  "p-bt": "banca_transilvania_stand_cctv.mp4",
  "p-cocacola": "coca_cola_stand_cctv.mp4",
  "p-emag": "emag_stand_cctv.mp4",
  "p-lidl": "lidl_stand_cctv.mp4",
  "p-ursus": "ursus_stand_cctv.mp4",
};
