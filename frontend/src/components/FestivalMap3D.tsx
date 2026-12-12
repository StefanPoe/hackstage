import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

/* ────────────────────────────────────────────────────────────────────────────
 * Public types
 * ──────────────────────────────────────────────────────────────────────────── */

export type FestivalCameraStatus = "live" | "offline" | "paused" | "idle";

export interface FestivalCamera {
  id: string;
  name: string;
  status: FestivalCameraStatus;
  position: { x: number; y: number; z: number };
  lookAt?: { x: number; y: number; z: number };
  monitoredStands: string[]; // e.g. ["Main Stage", "Stand 1 (Coca Cola)"]
}

export interface FestivalZone {
  id: string;
  label: string;
  type: "stage" | "stand";
  position: { x: number; y: number; z: number };
}

export interface FestivalMap3DProps {
  cameras?: FestivalCamera[];
  selectedCameraId?: string | null;
  editMode?: boolean;
  heightClassName?: string; // default e.g. "h-[420px]"
  onSelectCamera?: (cameraId: string) => void;
  onDoubleClickCamera?: (cameraId: string) => void;
  onMoveCamera?: (cameraId: string, position: { x: number; y: number; z: number }) => void;
  onPlaceCameraAt?: (position: { x: number; y: number; z: number }) => void;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Layout constants
 * World: 40 × 30 units centred on the origin. North = −Z, east = +X.
 * ──────────────────────────────────────────────────────────────────────────── */

const PALETTE = {
  background: "#171614",
  plinth: "#141311",
  slab: "#1E1D1B",
  grid: "#2F2D2A",
  walkway: "#262522",
  indigo: "#726E97",
  plum: "#7F557D",
  charcoal: "#2A2926",
  olive: "#383632",
  deck: "#232220",
  speaker: "#121110",
  lens: "#0E0D0C",
  signText: "#BDB8AE",
  live: "#10B981",
  offline: "#EF4444",
  wedgeOffline: "#8A857C",
} as const;

const VENUE_HALF_X = 20;
const VENUE_HALF_Z = 15;
const POLE_HEIGHT = 3.4;
const LABEL_LIFT = 0.55;

const HOME_POSITION = new THREE.Vector3(26, 24, 26);
const HOME_TARGET = new THREE.Vector3(0, 0, 0);
const CAMERA_FOV = 38;
const RESET_DURATION_MS = 650;
const CLICK_TOLERANCE_PX = 6;

const MAIN_STAGE = { x: 0, z: -11.1, deckHeight: 1.2 } as const;
const SECONDARY_STAGE = { x: 14.5, z: 3, deckHeight: 0.8 } as const;

/**
 * Stands are spread evenly over the free ground: four columns (west, centre-west,
 * centre-east, east) × two bands (north of the promenade, south of it), nudged around
 * the stages. Fixed positions keep zone links stable between loads. rotY turns each
 * stand's open front (+Z) toward the nearest walkway.
 */
const STAND_LAYOUT: ReadonlyArray<{ n: number; x: number; z: number; rotY: number }> = [
  { n: 1, x: -14.5, z: -7.5, rotY: 0.3 },
  { n: 2, x: -5, z: -1, rotY: 0 },
  { n: 3, x: 6, z: -1, rotY: 0 },
  { n: 4, x: 15, z: -8, rotY: -0.53 },
  { n: 5, x: -14.5, z: 8.5, rotY: Math.PI },
  { n: 6, x: -5.5, z: 8.5, rotY: Math.PI },
  { n: 7, x: 6, z: 9, rotY: Math.PI },
  { n: 8, x: 14.5, z: 10.5, rotY: -2.61 },
];

export const FESTIVAL_ZONES: FestivalZone[] = [
  {
    id: "main-stage",
    label: "Main Stage",
    type: "stage",
    position: { x: MAIN_STAGE.x, y: MAIN_STAGE.deckHeight, z: MAIN_STAGE.z },
  },
  {
    id: "secondary-stage",
    label: "Secondary Stage",
    type: "stage",
    position: { x: SECONDARY_STAGE.x, y: SECONDARY_STAGE.deckHeight, z: SECONDARY_STAGE.z },
  },
  ...STAND_LAYOUT.map<FestivalZone>((s) => ({
    id: `stand-${s.n}`,
    label: `Stand ${s.n}`,
    type: "stand",
    position: { x: s.x, y: 0, z: s.z },
  })),
];

export const DEFAULT_MOCK_CAMERAS: FestivalCamera[] = [
  {
    id: "cam-01",
    name: "Cam 01",
    status: "live",
    position: { x: -3.2, y: 0, z: -4.4 },
    lookAt: { x: 0, y: 2.4, z: -11 },
    monitoredStands: ["Main Stage"],
  },
  {
    id: "cam-02",
    name: "Cam 02",
    status: "live",
    position: { x: 9.8, y: 0, z: 8.2 },
    lookAt: { x: 14.5, y: 1.5, z: 3 },
    monitoredStands: ["Secondary Stage"],
  },
  {
    id: "cam-03",
    name: "Cam 03",
    status: "offline",
    position: { x: -17.5, y: 0, z: -2 },
    lookAt: { x: -14.5, y: 1, z: -7.5 },
    monitoredStands: ["Stand 1"],
  },
  {
    id: "cam-04",
    name: "Cam 04",
    status: "live",
    position: { x: -9.8, y: 0, z: 4.4 },
    lookAt: { x: -5.5, y: 1, z: 8.5 },
    monitoredStands: ["Stand 6"],
  },
  {
    id: "cam-05",
    name: "Cam 05",
    status: "paused",
    position: { x: 10.3, y: 0, z: 13 },
    lookAt: { x: 6, y: 1, z: 9 },
    monitoredStands: ["Stand 7"],
  },
];

/* ────────────────────────────────────────────────────────────────────────────
 * Geometry helpers
 * ──────────────────────────────────────────────────────────────────────────── */

type Tuple3 = readonly [number, number, number];

function at(x: number, y: number, z: number, rot?: Tuple3, scale?: Tuple3): THREE.Matrix4 {
  const q = rot
    ? new THREE.Quaternion().setFromEuler(new THREE.Euler(rot[0], rot[1], rot[2]))
    : new THREE.Quaternion();
  const s = scale ? new THREE.Vector3(scale[0], scale[1], scale[2]) : new THREE.Vector3(1, 1, 1);
  return new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, s);
}

function under(parent: THREE.Matrix4, local: THREE.Matrix4): THREE.Matrix4 {
  return new THREE.Matrix4().multiplyMatrices(parent, local);
}

function std(
  color: string,
  roughness: number,
  opts: { flat?: boolean; emissive?: number; metalness?: number } = {},
): THREE.MeshStandardMaterial {
  return new THREE.MeshStandardMaterial({
    color,
    roughness,
    metalness: opts.metalness ?? 0.05,
    flatShading: opts.flat ?? false,
    emissive: opts.emissive ? new THREE.Color(color) : new THREE.Color(0x000000),
    emissiveIntensity: opts.emissive ?? 0,
  });
}

/**
 * Collects static geometry per material and merges it, so the whole venue
 * renders in roughly a dozen draw calls.
 */
class StaticBatch {
  private readonly buckets = new Map<THREE.Material, THREE.BufferGeometry[]>();

  add(geometry: THREE.BufferGeometry, material: THREE.Material, matrix: THREE.Matrix4): void {
    geometry.applyMatrix4(matrix);
    const list = this.buckets.get(material);
    if (list) list.push(geometry);
    else this.buckets.set(material, [geometry]);
  }

  box(material: THREE.Material, w: number, h: number, d: number, matrix: THREE.Matrix4): void {
    this.add(new THREE.BoxGeometry(w, h, d), material, matrix);
  }

  cylinder(
    material: THREE.Material,
    rTop: number,
    rBottom: number,
    h: number,
    matrix: THREE.Matrix4,
    segments = 8,
  ): void {
    this.add(new THREE.CylinderGeometry(rTop, rBottom, h, segments), material, matrix);
  }

  build(noShadow: ReadonlySet<THREE.Material>): THREE.Group {
    const group = new THREE.Group();
    this.buckets.forEach((geometries, material) => {
      const merged = mergeGeometries(geometries, false);
      geometries.forEach((g) => g.dispose());
      if (!merged) return;
      merged.computeBoundingSphere();
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = !noShadow.has(material);
      mesh.receiveShadow = true;
      mesh.matrixAutoUpdate = false;
      group.add(mesh);
    });
    this.buckets.clear();
    return group;
  }
}

const X_AXIS = new THREE.Vector3(1, 0, 0);

/** Square box truss between two points: four chords plus zig-zag lacing on every face. */
function addTruss(
  b: StaticBatch,
  material: THREE.Material,
  from: THREE.Vector3,
  to: THREE.Vector3,
  size = 0.42,
  chord = 0.05,
): void {
  const dir = new THREE.Vector3().subVectors(to, from);
  const length = dir.length();
  if (length < 1e-3) return;
  dir.normalize();
  const base = new THREE.Matrix4().compose(
    from,
    new THREE.Quaternion().setFromUnitVectors(X_AXIS, dir),
    new THREE.Vector3(1, 1, 1),
  );
  const h = size / 2;
  for (const sy of [-h, h]) {
    for (const sz of [-h, h]) {
      b.box(material, length, chord, chord, under(base, at(length / 2, sy, sz)));
    }
  }
  const n = Math.max(1, Math.round(length / size));
  const seg = length / n;
  const diag = Math.hypot(seg, size);
  const angle = Math.atan2(size, seg);
  const lace = chord * 0.6;
  for (let i = 0; i < n; i++) {
    const tilt = i % 2 === 0 ? angle : -angle;
    const cx = (i + 0.5) * seg;
    for (const s of [-h, h]) {
      b.box(material, diag, lace, lace, under(base, at(cx, 0, s, [0, 0, tilt])));
      b.box(material, diag, lace, lace, under(base, at(cx, s, 0, [0, tilt, 0])));
    }
  }
}

function makeSignTexture(text: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    ctx.fillStyle = "#151412";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.strokeStyle = PALETTE.grid;
    ctx.lineWidth = 4;
    ctx.strokeRect(2, 2, canvas.width - 4, canvas.height - 4);
    ctx.fillStyle = PALETTE.signText;
    ctx.font = "500 44px Inter, ui-sans-serif, system-ui, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, canvas.width / 2, canvas.height / 2 + 2);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function disposeObject(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
      geometries.add(obj.geometry);
      const m: THREE.Material | THREE.Material[] = obj.material;
      (Array.isArray(m) ? m : [m]).forEach((mat) => materials.add(mat));
    }
  });
  geometries.forEach((g) => g.dispose());
  materials.forEach((mat) => {
    if (mat instanceof THREE.MeshBasicMaterial || mat instanceof THREE.MeshStandardMaterial) {
      mat.map?.dispose();
    }
    mat.dispose();
  });
}

const noRaycast = (): void => undefined;

/* ────────────────────────────────────────────────────────────────────────────
 * Venue construction (static, procedural)
 * ──────────────────────────────────────────────────────────────────────────── */

function buildVenue(): THREE.Group {
  const m = {
    plinth: std(PALETTE.plinth, 1),
    slab: std(PALETTE.slab, 0.95),
    walkway: std(PALETTE.walkway, 0.9),
    charcoal: std(PALETTE.charcoal, 0.85),
    olive: std(PALETTE.olive, 0.9),
    oliveFlat: std(PALETTE.olive, 0.95, { flat: true }),
    deck: std(PALETTE.deck, 0.8),
    speaker: std(PALETTE.speaker, 0.7),
    indigo: std(PALETTE.indigo, 0.75, { emissive: 0.03 }),
    plum: std(PALETTE.plum, 0.7, { emissive: 0.05 }),
  };
  const b = new StaticBatch();

  // Ground: plinth, slab, walkways.
  b.box(m.plinth, VENUE_HALF_X * 2 + 1.6, 0.5, VENUE_HALF_Z * 2 + 1.6, at(0, -0.75, 0));
  b.box(m.slab, VENUE_HALF_X * 2 + 0.6, 0.5, VENUE_HALF_Z * 2 + 0.6, at(0, -0.25, 0));
  b.box(m.walkway, 29.8, 0.02, 1.8, at(-3.7, 0.01, 3)); // east–west promenade
  b.box(m.walkway, 1.6, 0.02, 18.7, at(1.2, 0.01, 5.95)); // south gate → FOH
  b.box(m.walkway, 12, 0.02, 3.2, at(0, 0.01, -6.9)); // main stage front pit

  // Main stage (north).
  {
    const { x, z, deckHeight } = MAIN_STAGE;
    b.box(m.charcoal, 13, deckHeight, 5, at(x, deckHeight / 2, z));
    b.box(m.deck, 12.8, 0.04, 4.8, at(x, deckHeight + 0.02, z));
    b.box(m.indigo, 13.02, 0.06, 0.04, at(x, deckHeight - 0.15, z + 2.52));
    b.box(m.deck, 3, 0.4, 2, at(x, deckHeight + 0.2, z - 0.9)); // riser

    const back = z - 2;
    const front = z + 2.1;
    const top = 7.6;
    for (const cx of [-6.2, 6.2]) {
      for (const cz of [back, front]) {
        addTruss(b, m.charcoal, new THREE.Vector3(cx, deckHeight, cz), new THREE.Vector3(cx, top, cz));
      }
      addTruss(b, m.charcoal, new THREE.Vector3(cx, top, back), new THREE.Vector3(cx, top, front));
    }
    for (const cz of [back, front]) {
      addTruss(b, m.charcoal, new THREE.Vector3(-6.2, top, cz), new THREE.Vector3(6.2, top, cz));
    }

    // LED backdrop.
    b.box(m.speaker, 11.4, 5.4, 0.1, at(x, 4.1, back - 0.23));
    b.box(m.indigo, 11, 5, 0.12, at(x, 4.1, back - 0.15));

    // Ground stacks and flown line arrays.
    for (const side of [-1, 1]) {
      const sx = side * 7.3;
      b.box(m.speaker, 1.2, 0.9, 1, at(sx, 0.45, z + 1.7));
      b.box(m.speaker, 1, 0.7, 0.9, at(sx, 1.25, z + 1.7));
      b.box(m.speaker, 1, 0.7, 0.9, at(sx, 1.97, z + 1.7));
      for (let i = 0; i < 4; i++) {
        b.box(m.speaker, 0.8, 0.3, 0.6, at(side * 5.2, 7.05 - i * 0.33, front, [0.05 * i, 0, 0]));
      }
    }

    // FOH control booth.
    const fz = -4.6;
    b.box(m.charcoal, 2.8, 0.25, 2, at(0, 0.125, fz));
    b.box(m.olive, 2, 0.8, 0.55, at(0, 0.65, fz - 0.55));
    b.box(m.indigo, 1.9, 0.04, 0.5, at(0, 1.07, fz - 0.55, [-0.12, 0, 0]));
    for (const px of [-1.3, 1.3]) {
      for (const pz of [fz - 0.9, fz + 0.9]) {
        b.cylinder(m.charcoal, 0.04, 0.04, 2.3, at(px, 0.25 + 1.15, pz));
      }
    }
    b.box(m.olive, 3, 0.08, 2.2, at(0, 2.6, fz));

    // Lighting towers flanking the pit.
    for (const side of [-1, 1]) {
      const tx = side * 9.5;
      const tz = -6.2;
      b.box(m.charcoal, 0.9, 0.2, 0.9, at(tx, 0.1, tz));
      addTruss(b, m.charcoal, new THREE.Vector3(tx, 0.2, tz), new THREE.Vector3(tx, 6.2, tz), 0.36);
      b.box(m.charcoal, 1.4, 0.1, 0.1, at(tx, 6.3, tz));
      for (const lx of [-0.5, 0, 0.5]) {
        b.cylinder(m.speaker, 0.11, 0.09, 0.28, at(tx + lx, 6.12, tz - 0.1, [Math.PI / 2 - 0.5, 0, 0]), 10);
      }
    }
  }

  // Secondary stage (east flank, facing west).
  {
    const { x, z, deckHeight } = SECONDARY_STAGE;
    b.box(m.charcoal, 4.5, deckHeight, 6, at(x, deckHeight / 2, z));
    b.box(m.deck, 4.4, 0.04, 5.9, at(x, deckHeight + 0.02, z));
    b.box(m.plum, 0.04, 0.06, 6.02, at(x - 2.27, deckHeight - 0.1, z));

    const xs = [x - 1.9, x + 1.9];
    const zs = [z - 2.7, z + 2.7];
    const top = 5.2;
    for (const cx of xs) {
      for (const cz of zs) {
        addTruss(b, m.plum, new THREE.Vector3(cx, deckHeight, cz), new THREE.Vector3(cx, top, cz), 0.34);
      }
      addTruss(b, m.plum, new THREE.Vector3(cx, top, zs[0] ?? z), new THREE.Vector3(cx, top, zs[1] ?? z), 0.34);
    }
    for (const cz of zs) {
      addTruss(b, m.plum, new THREE.Vector3(xs[0] ?? x, top, cz), new THREE.Vector3(xs[1] ?? x, top, cz), 0.34);
    }

    b.box(m.speaker, 0.12, 3.4, 5, at(x + 2.1, deckHeight + 1.8, z));
    b.box(m.plum, 0.14, 0.5, 5, at(x + 2.05, deckHeight + 3.2, z));

    for (const sz of [z - 3.5, z + 3.5]) {
      b.box(m.speaker, 0.9, 0.7, 0.8, at(x - 2.1, 0.35, sz));
      b.box(m.speaker, 0.8, 0.6, 0.7, at(x - 2.1, 1.0, sz));
    }
  }

  // Sponsor stands (pavilion tents with counter and number sign).
  const roofGeometry = new THREE.ConeGeometry(1, 1.1, 4);
  roofGeometry.rotateY(Math.PI / 4);
  const signGeometry = new THREE.PlaneGeometry(0.9, 0.34);
  const signs: THREE.Mesh[] = [];
  for (const s of STAND_LAYOUT) {
    const p = at(s.x, 0, s.z, [0, s.rotY, 0]);
    b.box(m.charcoal, 3, 0.1, 2.4, under(p, at(0, 0.05, 0)));
    b.box(m.olive, 3, 2, 0.08, under(p, at(0, 1.1, -1.12)));
    b.box(m.charcoal, 2.2, 0.06, 0.3, under(p, at(0, 1.5, -0.98)));
    b.box(m.olive, 2.2, 0.95, 0.5, under(p, at(0, 0.575, 0.7)));
    b.box(m.plum, 2.22, 0.1, 0.02, under(p, at(0, 0.9, 0.96)));
    for (const px of [-1.42, 1.42]) {
      for (const pz of [-1.1, 1.1]) {
        b.cylinder(m.charcoal, 0.04, 0.04, 2.13, under(p, at(px, 1.165, pz)));
      }
    }
    b.box(m.plum, 3.3, 0.26, 0.05, under(p, at(0, 2.1, 1.36)));
    b.add(roofGeometry.clone(), m.oliveFlat, under(p, at(0, 2.78, 0, undefined, [2.33, 1, 1.91])));

    const sign = new THREE.Mesh(
      signGeometry,
      new THREE.MeshBasicMaterial({ map: makeSignTexture(`Stand ${s.n}`), toneMapped: false }),
    );
    sign.applyMatrix4(under(p, at(0, 2.1, 1.39)));
    signs.push(sign);
  }
  roofGeometry.dispose();

  // Perimeter fence with a south gate.
  {
    const fx = VENUE_HALF_X - 0.3;
    const fz = VENUE_HALF_Z - 0.3;
    const gateMin = 0.1;
    const gateMax = 2.3;
    const posts = (ax: number, az: number, bx: number, bz: number): void => {
      const len = Math.hypot(bx - ax, bz - az);
      const count = Math.max(1, Math.ceil(len / 1.8));
      for (let i = 0; i <= count; i++) {
        const t = i / count;
        b.box(m.charcoal, 0.1, 1.1, 0.1, at(ax + (bx - ax) * t, 0.55, az + (bz - az) * t));
      }
      const angle = Math.atan2(-(bz - az), bx - ax);
      const cx = (ax + bx) / 2;
      const cz = (az + bz) / 2;
      for (const ry of [0.45, 0.95]) {
        b.box(m.charcoal, len, 0.05, 0.05, at(cx, ry, cz, [0, angle, 0]));
      }
    };
    posts(-fx, -fz, fx, -fz);
    posts(-fx, -fz, -fx, fz);
    posts(fx, -fz, fx, fz);
    posts(-fx, fz, gateMin, fz);
    posts(gateMax, fz, fx, fz);
    for (const gx of [gateMin, gateMax]) {
      b.box(m.charcoal, 0.18, 2.6, 0.18, at(gx, 1.3, fz));
    }
    b.box(m.olive, gateMax - gateMin + 0.5, 0.22, 0.22, at((gateMin + gateMax) / 2, 2.6, fz));
  }

  // Low-poly trees.
  const trees: ReadonlyArray<readonly [number, number]> = [
    [-18, -13], [-15.8, -13.6], [-18.2, -10.5], [-17.6, -7.4], [17.8, -13.2], [15.2, -13.8],
    [18.1, -10], [11.8, -11.5], [17.6, 10.4], [17.9, 13.2], [15, 13.6], [8.4, 13.4],
    [-5.5, 13.2], [-9, 13.6], [-12.6, 13.1], [-18, 12.8], [-18.3, 9.6],
  ];
  trees.forEach(([tx, tz], i) => {
    const s = 0.85 + ((i * 37) % 10) / 30;
    const p = at(tx, 0, tz, [0, i * 0.7, 0], [s, s, s]);
    b.cylinder(m.charcoal, 0.1, 0.14, 1, under(p, at(0, 0.5, 0)), 6);
    b.add(new THREE.ConeGeometry(1, 1.8, 7), m.oliveFlat, under(p, at(0, 1.7, 0)));
    b.add(new THREE.ConeGeometry(0.7, 1.3, 7), m.oliveFlat, under(p, at(0, 2.5, 0)));
  });

  // Benches.
  const benches: ReadonlyArray<readonly [number, number, number]> = [
    [3.1, 8.5, Math.PI / 2], [3.1, 11.5, Math.PI / 2], [-0.7, 10, Math.PI / 2],
    [9.5, -2.5, 0], [-10.2, 9, 0], [-10.2, 12, 0],
  ];
  for (const [bx, bz, ry] of benches) {
    const p = at(bx, 0, bz, [0, ry, 0]);
    b.box(m.olive, 1.4, 0.07, 0.42, under(p, at(0, 0.44, 0)));
    for (const lx of [-0.6, 0.6]) b.box(m.charcoal, 0.06, 0.42, 0.38, under(p, at(lx, 0.21, 0)));
  }

  const group = b.build(new Set<THREE.Material>([m.plinth, m.slab, m.walkway]));
  signs.forEach((sign) => group.add(sign));

  // Grid hairlines on the slab (not pickable, never cast shadows).
  const gridPoints: number[] = [];
  for (let x = -VENUE_HALF_X; x <= VENUE_HALF_X; x += 2) {
    gridPoints.push(x, 0.004, -VENUE_HALF_Z, x, 0.004, VENUE_HALF_Z);
  }
  for (let z = -VENUE_HALF_Z; z <= VENUE_HALF_Z; z += 2) {
    gridPoints.push(-VENUE_HALF_X, 0.004, z, VENUE_HALF_X, 0.004, z);
  }
  const gridGeometry = new THREE.BufferGeometry();
  gridGeometry.setAttribute("position", new THREE.Float32BufferAttribute(gridPoints, 3));
  const grid = new THREE.LineSegments(
    gridGeometry,
    new THREE.LineBasicMaterial({ color: PALETTE.grid, transparent: true, opacity: 0.75 }),
  );
  grid.raycast = noRaycast;
  group.add(grid);

  return group;
}

/* ────────────────────────────────────────────────────────────────────────────
 * Camera markers
 * ──────────────────────────────────────────────────────────────────────────── */

interface MarkerHandle {
  ring: THREE.Mesh;
  wedgeMaterial: THREE.MeshBasicMaterial;
  baseOpacity: number;
}

function zoneForLabel(label: string): FestivalZone | undefined {
  return FESTIVAL_ZONES.find(
    (z) => label === z.label || label.startsWith(`${z.label} `) || label.startsWith(`${z.label}(`),
  );
}

function resolveTarget(cam: FestivalCamera): THREE.Vector3 {
  if (cam.lookAt) return new THREE.Vector3(cam.lookAt.x, cam.lookAt.y, cam.lookAt.z);
  for (const label of cam.monitoredStands) {
    const zone = zoneForLabel(label);
    if (zone) return new THREE.Vector3(zone.position.x, zone.position.y + 1, zone.position.z);
  }
  return HOME_TARGET.clone();
}

function applySelection(handles: Map<string, MarkerHandle>, selectedId: string | null | undefined): void {
  handles.forEach((h, id) => {
    const selected = id === selectedId;
    h.ring.visible = selected;
    h.wedgeMaterial.opacity = selected ? h.baseOpacity * 2.2 : h.baseOpacity;
  });
}

const isLive = (status: FestivalCameraStatus): boolean => status === "live";

const round2 = (n: number): number => Math.round(n * 100) / 100;

/* ────────────────────────────────────────────────────────────────────────────
 * Component
 * ──────────────────────────────────────────────────────────────────────────── */

interface SceneContext {
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  markers: THREE.Group;
}

interface ResetAnimation {
  start: number;
  fromPosition: THREE.Vector3;
  fromTarget: THREE.Vector3;
}

export function FestivalMap3D({
  cameras,
  selectedCameraId = null,
  editMode = false,
  heightClassName = "h-[420px]",
  onSelectCamera,
  onDoubleClickCamera,
  onMoveCamera,
  onPlaceCameraAt,
}: FestivalMap3DProps) {
  const cams = cameras ?? DEFAULT_MOCK_CAMERAS;

  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<SceneContext | null>(null);
  const labelElsRef = useRef(new Map<string, HTMLDivElement>());
  const anchorsRef = useRef(new Map<string, THREE.Vector3>());
  const handlesRef = useRef(new Map<string, MarkerHandle>());
  const resetRef = useRef<ResetAnimation | null>(null);
  const baseCursorRef = useRef("grab");
  const [webglError, setWebglError] = useState(false);

  // Latest props for long-lived listeners and the render loop.
  const latestRef = useRef({
    cams,
    editMode,
    selectedCameraId,
    onSelectCamera,
    onDoubleClickCamera,
    onMoveCamera,
    onPlaceCameraAt,
  });
  useLayoutEffect(() => {
    latestRef.current = {
      cams,
      editMode,
      selectedCameraId,
      onSelectCamera,
      onDoubleClickCamera,
      onMoveCamera,
      onPlaceCameraAt,
    };
  });

  // Rebuild markers only when camera data actually changes, not on every parent render.
  const camKey = useMemo(
    () =>
      JSON.stringify(
        cams.map((c) => [c.id, c.status, c.position, c.lookAt ?? null, c.monitoredStands]),
      ),
    [cams],
  );

  /* Scene, renderer, controls, render loop, input — created once. */
  useEffect(() => {
    const host = mountRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    } catch {
      setWebglError(true);
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setClearColor(PALETTE.background, 1);
    const canvas = renderer.domElement;
    canvas.style.display = "block";
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.touchAction = "none";
    host.appendChild(canvas);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PALETTE.background);
    scene.fog = new THREE.Fog(PALETTE.background, 70, 130);

    const camera = new THREE.PerspectiveCamera(CAMERA_FOV, 1, 0.1, 300);
    camera.position.copy(HOME_POSITION);
    camera.lookAt(HOME_TARGET);

    const controls = new OrbitControls(camera, canvas);
    controls.target.copy(HOME_TARGET);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.6;
    controls.zoomSpeed = 0.8;
    controls.panSpeed = 0.8;
    controls.screenSpacePanning = false;
    controls.minDistance = 8;
    controls.maxDistance = 85;
    controls.minPolarAngle = 0.12;
    controls.maxPolarAngle = Math.PI / 2 - 0.06;
    controls.update();

    // Lighting: soft sky fill + one shadow-casting key light.
    scene.add(new THREE.HemisphereLight(0xe8e2d6, 0x171614, 0.9));
    scene.add(new THREE.AmbientLight(0xffffff, 0.15));
    const key = new THREE.DirectionalLight(0xf2ece2, 2);
    key.position.set(-12, 28, 20);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    key.shadow.camera.left = -28;
    key.shadow.camera.right = 28;
    key.shadow.camera.top = 24;
    key.shadow.camera.bottom = -24;
    key.shadow.camera.near = 1;
    key.shadow.camera.far = 80;
    key.shadow.bias = -0.0005;
    key.shadow.normalBias = 0.02;
    scene.add(key);
    const rim = new THREE.DirectionalLight(0x9c98b8, 0.35);
    rim.position.set(20, 10, -15);
    scene.add(rim);

    const venue = buildVenue();
    scene.add(venue);
    const markers = new THREE.Group();
    scene.add(markers);
    sceneRef.current = { camera, controls, markers };

    // Resize handling.
    const size = { w: 1, h: 1 };
    const resize = (w: number, h: number): void => {
      if (w < 1 || h < 1) return;
      size.w = w;
      size.h = h;
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
      renderer.setSize(w, h, false);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    };
    resize(host.clientWidth, host.clientHeight);
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (entry) resize(entry.contentRect.width, entry.contentRect.height);
    });
    ro.observe(host);

    // Picking.
    const raycaster = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const normalMatrix = new THREE.Matrix3();
    const worldNormal = new THREE.Vector3();

    const aim = (e: MouseEvent): void => {
      const rect = canvas.getBoundingClientRect();
      ndc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
      raycaster.setFromCamera(ndc, camera);
    };

    const pickCameraId = (): string | null => {
      const hits = raycaster.intersectObjects(markers.children, true);
      for (const hit of hits) {
        let obj: THREE.Object3D | null = hit.object;
        while (obj) {
          const id: unknown = obj.userData.cameraId;
          if (typeof id === "string") return id;
          obj = obj.parent;
        }
      }
      return null;
    };

    const pickSurface = (): THREE.Vector3 | null => {
      let point: THREE.Vector3 | null = null;
      const hits = raycaster.intersectObject(venue, true);
      for (const hit of hits) {
        if (!hit.face) continue;
        normalMatrix.getNormalMatrix(hit.object.matrixWorld);
        worldNormal.copy(hit.face.normal).applyMatrix3(normalMatrix).normalize();
        // Upward-facing surfaces (ground, decks, floors) are valid; walls fall back to the ground plane.
        if (worldNormal.y > 0.6) point = hit.point.clone();
        break;
      }
      if (!point) {
        const p = new THREE.Vector3();
        point = raycaster.ray.intersectPlane(groundPlane, p);
      }
      if (!point) return null;
      if (Math.abs(point.x) > VENUE_HALF_X - 0.6 || Math.abs(point.z) > VENUE_HALF_Z - 0.6) return null;
      return point;
    };

    // Distinguish clicks from orbit drags.
    let down: { id: number; x: number; y: number } | null = null;

    const onPointerDown = (e: PointerEvent): void => {
      if (e.button !== 0) return;
      down = { id: e.pointerId, x: e.clientX, y: e.clientY };
      if (!latestRef.current.editMode) canvas.style.cursor = "grabbing";
    };

    const onPointerUp = (e: PointerEvent): void => {
      const start = down;
      down = null;
      canvas.style.cursor = baseCursorRef.current;
      if (!start || start.id !== e.pointerId || e.button !== 0) return;
      if (Math.hypot(e.clientX - start.x, e.clientY - start.y) > CLICK_TOLERANCE_PX) return;

      const latest = latestRef.current;
      aim(e);
      const hitId = pickCameraId();
      if (hitId) {
        latest.onSelectCamera?.(hitId);
        return;
      }
      if (!latest.editMode) return;
      const p = pickSurface();
      if (!p) return;
      const position = { x: round2(p.x), y: round2(Math.max(0, p.y)), z: round2(p.z) };
      const selected = latest.selectedCameraId;
      if (selected && latest.onMoveCamera && latest.cams.some((c) => c.id === selected)) {
        latest.onMoveCamera(selected, position);
      } else {
        latest.onPlaceCameraAt?.(position);
      }
    };

    const onPointerMove = (e: PointerEvent): void => {
      if (e.buttons !== 0) return;
      aim(e);
      canvas.style.cursor = pickCameraId() ? "pointer" : baseCursorRef.current;
    };

    const onPointerLeave = (): void => {
      canvas.style.cursor = baseCursorRef.current;
    };

    const onDoubleClick = (e: MouseEvent): void => {
      aim(e);
      const hitId = pickCameraId();
      if (hitId) {
        latestRef.current.onDoubleClickCamera?.(hitId);
      }
    };

    canvas.style.cursor = baseCursorRef.current;
    canvas.addEventListener("pointerdown", onPointerDown);
    canvas.addEventListener("pointerup", onPointerUp);
    canvas.addEventListener("pointermove", onPointerMove);
    canvas.addEventListener("pointerleave", onPointerLeave);
    canvas.addEventListener("dblclick", onDoubleClick);

    // Render loop.
    const projected = new THREE.Vector3();
    const clampedTarget = new THREE.Vector3();
    let raf = 0;

    const tick = (now: number): void => {
      raf = requestAnimationFrame(tick);

      const reset = resetRef.current;
      if (reset) {
        const k = Math.min(1, (now - reset.start) / RESET_DURATION_MS);
        const ease = 1 - Math.pow(1 - k, 3);
        camera.position.lerpVectors(reset.fromPosition, HOME_POSITION, ease);
        controls.target.lerpVectors(reset.fromTarget, HOME_TARGET, ease);
        if (k >= 1) {
          resetRef.current = null;
          controls.enabled = true;
        }
      }

      controls.update();

      // Keep the pan target over the venue; shift the camera with it so the view doesn't jump.
      clampedTarget.set(
        THREE.MathUtils.clamp(controls.target.x, -VENUE_HALF_X - 4, VENUE_HALF_X + 4),
        THREE.MathUtils.clamp(controls.target.y, 0, 6),
        THREE.MathUtils.clamp(controls.target.z, -VENUE_HALF_Z - 4, VENUE_HALF_Z + 4),
      );
      if (!clampedTarget.equals(controls.target)) {
        camera.position.add(clampedTarget.clone().sub(controls.target));
        controls.target.copy(clampedTarget);
      }

      renderer.render(scene, camera);

      // Sync HTML labels with projected 3D anchors.
      const selectedId = latestRef.current.selectedCameraId;
      anchorsRef.current.forEach((anchor, id) => {
        const el = labelElsRef.current.get(id);
        if (!el) return;
        projected.copy(anchor).project(camera);
        const onScreen =
          projected.z > -1 && projected.z < 1 && Math.abs(projected.x) < 1.1 && Math.abs(projected.y) < 1.15;
        if (!onScreen) {
          el.style.visibility = "hidden";
          return;
        }
        const x = (projected.x * 0.5 + 0.5) * size.w;
        const y = (-projected.y * 0.5 + 0.5) * size.h;
        el.style.visibility = "visible";
        el.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0) translate(-50%, -100%)`;
        const depth = Math.round(anchor.distanceTo(camera.position) * 10);
        el.style.zIndex = String((id === selectedId ? 20000 : 10000) - depth);
      });
    };
    raf = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointerup", onPointerUp);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerleave", onPointerLeave);
      canvas.removeEventListener("dblclick", onDoubleClick);
      controls.dispose();
      sceneRef.current = null;
      resetRef.current = null;
      disposeObject(scene);
      key.shadow.map?.dispose();
      scene.clear();
      renderer.renderLists.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    };
  }, []);

  /* Camera markers — rebuilt when camera data changes. */
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const list = latestRef.current.cams;

    const geo = {
      base: new THREE.CylinderGeometry(0.24, 0.28, 0.08, 12),
      pole: new THREE.CylinderGeometry(0.045, 0.055, POLE_HEIGHT, 8),
      arm: new THREE.BoxGeometry(0.1, 0.1, 0.32),
      housing: new THREE.BoxGeometry(0.26, 0.24, 0.56),
      hood: new THREE.BoxGeometry(0.32, 0.04, 0.66),
      lens: new THREE.CylinderGeometry(0.085, 0.085, 0.08, 12).rotateX(Math.PI / 2),
      led: new THREE.BoxGeometry(0.06, 0.06, 0.02),
      ring: new THREE.RingGeometry(0.5, 0.62, 40).rotateX(-Math.PI / 2),
      // Unit pyramid: apex at origin, opening along +Z.
      wedge: new THREE.ConeGeometry(1, 1, 4, 1, true)
        .translate(0, -0.5, 0)
        .rotateX(-Math.PI / 2)
        .rotateZ(Math.PI / 4),
      hit: new THREE.CylinderGeometry(0.5, 0.5, POLE_HEIGHT + 0.8, 8),
    };
    const mat = {
      body: std(PALETTE.olive, 0.6, { metalness: 0.15 }),
      pole: std(PALETTE.charcoal, 0.7, { metalness: 0.2 }),
      lens: std(PALETTE.lens, 0.25, { metalness: 0.3 }),
      ring: new THREE.MeshBasicMaterial({ color: PALETTE.indigo, side: THREE.DoubleSide }),
      ledLive: new THREE.MeshBasicMaterial({ color: PALETTE.live }),
      ledOff: new THREE.MeshBasicMaterial({ color: PALETTE.offline }),
      hit: new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }),
    };

    const handles = new Map<string, MarkerHandle>();
    const anchors = new Map<string, THREE.Vector3>();
    const roots: THREE.Group[] = [];
    const wedgeMaterials: THREE.MeshBasicMaterial[] = [];
    const halfAngle = THREE.MathUtils.degToRad(22);

    for (const cam of list) {
      const live = isLive(cam.status);
      const root = new THREE.Group();
      root.userData.cameraId = cam.id;
      root.position.set(cam.position.x, cam.position.y, cam.position.z);

      const shadowed = (mesh: THREE.Mesh): THREE.Mesh => {
        mesh.castShadow = true;
        return mesh;
      };

      const base = shadowed(new THREE.Mesh(geo.base, mat.pole));
      base.position.y = 0.04;
      const pole = shadowed(new THREE.Mesh(geo.pole, mat.pole));
      pole.position.y = POLE_HEIGHT / 2;
      const ring = new THREE.Mesh(geo.ring, mat.ring);
      ring.position.y = 0.035;
      ring.raycast = noRaycast;
      const hit = new THREE.Mesh(geo.hit, mat.hit);
      hit.position.y = (POLE_HEIGHT + 0.8) / 2;
      root.add(base, pole, ring, hit);

      const head = new THREE.Group();
      head.position.y = POLE_HEIGHT;
      const arm = shadowed(new THREE.Mesh(geo.arm, mat.pole));
      arm.position.set(0, 0.08, 0.02);
      const housing = shadowed(new THREE.Mesh(geo.housing, mat.body));
      housing.position.set(0, 0.2, 0.12);
      const hood = shadowed(new THREE.Mesh(geo.hood, mat.body));
      hood.position.set(0, 0.34, 0.16);
      const lens = new THREE.Mesh(geo.lens, mat.lens);
      lens.position.set(0, 0.2, 0.42);
      const led = new THREE.Mesh(geo.led, live ? mat.ledLive : mat.ledOff);
      led.position.set(0.07, 0.26, -0.17);

      const wedgeMaterial = new THREE.MeshBasicMaterial({
        color: live ? PALETTE.indigo : PALETTE.wedgeOffline,
        transparent: true,
        opacity: live ? 0.12 : 0.06,
        depthWrite: false,
        side: THREE.DoubleSide,
      });
      wedgeMaterials.push(wedgeMaterial);
      const wedge = new THREE.Mesh(geo.wedge, wedgeMaterial);
      wedge.raycast = noRaycast;
      wedge.renderOrder = 2;
      wedge.position.set(0, 0.2, 0.46);
      head.add(arm, housing, hood, lens, led, wedge);
      root.add(head);

      ctx.markers.add(root);
      root.updateMatrixWorld(true);
      const target = resolveTarget(cam);
      head.lookAt(target);

      const reach = head.getWorldPosition(new THREE.Vector3()).distanceTo(target);
      const length = THREE.MathUtils.clamp(reach * 0.85, 2.5, 9);
      const radius = length * Math.tan(halfAngle);
      wedge.scale.set(radius, radius, length);

      roots.push(root);
      handles.set(cam.id, { ring, wedgeMaterial, baseOpacity: wedgeMaterial.opacity });
      anchors.set(
        cam.id,
        new THREE.Vector3(cam.position.x, cam.position.y + POLE_HEIGHT + LABEL_LIFT, cam.position.z),
      );
    }

    handlesRef.current = handles;
    anchorsRef.current = anchors;
    applySelection(handles, latestRef.current.selectedCameraId);

    return () => {
      roots.forEach((r) => ctx.markers.remove(r));
      Object.values(geo).forEach((g) => g.dispose());
      Object.values(mat).forEach((m) => m.dispose());
      wedgeMaterials.forEach((m) => m.dispose());
      handlesRef.current = new Map();
      anchorsRef.current = new Map();
    };
  }, [camKey]);

  /* Selection highlight in 3D. */
  useEffect(() => {
    applySelection(handlesRef.current, selectedCameraId);
  }, [selectedCameraId, camKey]);

  /* Cursor for edit mode. */
  useEffect(() => {
    baseCursorRef.current = editMode ? "crosshair" : "grab";
    const canvas = mountRef.current?.querySelector("canvas");
    if (canvas) canvas.style.cursor = baseCursorRef.current;
  }, [editMode]);

  const handleResetView = (): void => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.controls.enabled = false;
    resetRef.current = {
      start: performance.now(),
      fromPosition: ctx.camera.position.clone(),
      fromTarget: ctx.controls.target.clone(),
    };
  };

  const liveCount = cams.filter((c) => isLive(c.status)).length;
  const offlineCount = cams.length - liveCount;
  const selectedCamera = cams.find((c) => c.id === selectedCameraId);

  return (
    <div
      className={`relative w-full select-none overflow-hidden rounded-none border border-[#2F2D2A] bg-[#171614] ${heightClassName}`}
    >
      <div ref={mountRef} className="absolute inset-0" />

      {webglError && (
        <div className="absolute inset-0 flex items-center justify-center text-[11px] text-[#A8A39A]">
          3D view unavailable: WebGL is not supported in this browser.
        </div>
      )}

      {/* Camera labels (projected from 3D each frame). */}
      <div className="pointer-events-none absolute inset-0">
        {cams.map((cam) => {
          const live = isLive(cam.status);
          const selected = cam.id === selectedCameraId;
          const stands = cam.monitoredStands.length > 0 ? cam.monitoredStands.join(", ") : "Unassigned";
          return (
            <div
              key={cam.id}
              ref={(el) => {
                if (el) labelElsRef.current.set(cam.id, el);
                else labelElsRef.current.delete(cam.id);
              }}
              className="absolute left-0 top-0 flex flex-col items-center will-change-transform"
              style={{ visibility: "hidden", transform: "translate3d(-9999px, -9999px, 0)" }}
            >
              <button
                type="button"
                onClick={() => onSelectCamera?.(cam.id)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  onDoubleClickCamera?.(cam.id);
                }}
                title="Double-click to open brand mini-dash"
                aria-pressed={selected}
                aria-label={`${cam.name}, ${live ? "live" : cam.status}, monitoring ${stands}`}
                className={
                  selected
                    ? "pointer-events-auto flex items-center gap-1.5 whitespace-nowrap rounded-none border border-[#726E97] bg-[#151412] px-1.5 py-1 text-[11px] leading-none text-[#E4E0D8] shadow-[0_0_0_1px_#726E97] outline-none"
                    : "pointer-events-auto flex items-center gap-1.5 whitespace-nowrap rounded-none border border-[#2F2D2A] bg-[#151412] px-1.5 py-1 text-[11px] leading-none text-[#D6D2CA] outline-none hover:border-[#726E97] focus-visible:border-[#726E97]"
                }
              >
                <span
                  aria-hidden="true"
                  className={
                    live
                      ? "h-2 w-2 shrink-0 rounded-full bg-[#10B981]"
                      : "h-2 w-2 shrink-0 rounded-full bg-[#EF4444]"
                  }
                />
                <span className="font-medium">{cam.name}</span>
                <span className="text-[#8E897F]">· {stands}</span>
              </button>
              <div className={selected ? "h-2 w-px bg-[#726E97]" : "h-2 w-px bg-[#2F2D2A]"} />
            </div>
          );
        })}
      </div>

      {/* Status legend. */}
      <div className="pointer-events-none absolute left-3 top-3 flex items-center gap-3 rounded-none border border-[#2F2D2A] bg-[#151412] px-2 py-1.5 text-[11px] leading-none text-[#A8A39A]">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#10B981]" />
          {liveCount} live
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#EF4444]" />
          {offlineCount} offline
        </span>
      </div>

      <button
        type="button"
        onClick={handleResetView}
        className="absolute right-3 top-3 rounded-none border border-[#2F2D2A] bg-[#151412] px-2 py-1.5 text-[11px] leading-none text-[#D6D2CA] outline-none hover:border-[#726E97] focus-visible:border-[#726E97]"
      >
        Reset view
      </button>

      {editMode && (
        <div className="pointer-events-none absolute bottom-3 left-3 rounded-none border border-[#2F2D2A] bg-[#151412] px-2 py-1.5 text-[11px] leading-none text-[#A8A39A]">
          <span className="text-[#726E97]">Edit mode</span>
          {" · "}
          {selectedCamera && onMoveCamera
            ? `Click the map to move ${selectedCamera.name}`
            : "Click the map to place a new camera"}
        </div>
      )}
    </div>
  );
}

export default FestivalMap3D;
