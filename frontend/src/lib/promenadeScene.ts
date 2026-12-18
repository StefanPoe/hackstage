// Builds the 3D model of the NIBIRU Promenade with three.js.
// Layout comes from the official map 2026 (see data/promenade.ts for the
// coordinate system). Everything is procedural: no textures are downloaded.
import * as THREE from "three";
import { ACTIVATIONS, PLACES, toWorld, type Poi } from "../data/promenade";

type P = [number, number]; // map pixels

const C = {
  outside: "#b9e59a",
  paving: "#f1e8d8",
  pavingDark: "#e6d8bf",
  lawn: "#93cf78",
  lawnDark: "#7fbf66",
  path: "#efe2c9",
  pink: "#ec6fb5",
  pinkLight: "#f6a9d2",
  pinkDeep: "#c93d8f",
  purple: "#6e1f73",
  beige: "#efd9b9",
  sand: "#f2e1b6",
  sea: "#3aa3d4",
  asphalt: "#c9c5bd",
  white: "#fbf7f2",
};

const M = (px: number) => px * 0.25; // map pixels → metres

/** NIBIRU pink: the only colour left in the model, for partner points that are set up. */
export const NIBIRU_PINK = "#e5007d";

/**
 * Art direction. The model is drawn like an architect's study model that matches
 * the console UI: warm paper and stone, sage lawns, a misty sea, charcoal details,
 * and NIBIRU pink kept only for the partner points that are set up.
 * "day" is the light theme; "night" is the dark theme (the same venue after dark,
 * with the partner points glowing).
 */
export type Look = "day" | "night";

const LOOK = {
  day: {
    bg: "#f1eee9",
    grid: 0x1c1a17, gridOpacity: 0.06,
    light: [0.40, 0.97] as const, // lightness range everything is mapped into
    hemi: ["#f7f4ef", "#d8cfc2", 1.35] as const,
    sun: ["#fff1df", 2.3] as const,
    tex: ["0.40, 0.385, 0.37", "0.975, 0.96, 0.935"] as const, // dark and light ends for textured surfaces
  },
  night: {
    bg: "#0d0d0f",
    grid: 0xffffff, gridOpacity: 0.06,
    light: [0.09, 0.44] as const,
    hemi: ["#56607a", "#141210", 1.25] as const,
    sun: ["#b9cbe6", 1.1] as const,
    tex: ["0.07, 0.07, 0.08", "0.40, 0.39, 0.38"] as const,
  },
};

/** Maps any authored colour onto the restrained palette, keeping its family (lawn, sea, sand) as a soft tint. */
function toneColor(c: THREE.Color, look: Look) {
  const hsl = { h: 0, s: 0, l: 0 };
  c.getHSL(hsl);
  const deg = hsl.h * 360;
  const [lo, hi] = LOOK[look].light;
  let h = 32 / 360, sat = 0.06; // warm grey by default
  if (hsl.s > 0.18 && deg >= 65 && deg < 170) { h = (look === "day" ? 92 : 120) / 360; sat = look === "day" ? 0.16 : 0.07; } // lawns: sage
  else if (hsl.s > 0.18 && deg >= 170 && deg < 255) { h = 206 / 360; sat = look === "day" ? 0.26 : 0.22; } // sea, glass: mist blue
  else if (hsl.s > 0.12 && deg >= 25 && deg < 65 && hsl.l > 0.55) { h = 36 / 360; sat = look === "day" ? 0.22 : 0.08; } // sand, paving: warm stone
  const l = lo + (hi - lo) * Math.min(1, Math.max(0, hsl.l * 1.04));
  c.setHSL(h, sat, l);
}

/** Restyles one material for the look: solid colours are re-toned, textured ones are tinted in the shader. */
function styleMaterial(m: THREE.Material, look: Look) {
  if (m.userData.styled) return;
  m.userData.styled = true;
  const any = m as THREE.Material & { color?: THREE.Color; emissive?: THREE.Color; map?: THREE.Texture | null; emissiveIntensity?: number };
  if (any.map) {
    any.color?.set("#ffffff");
    const [dark, light] = LOOK[look].tex;
    const tint = `\n  { float l = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114)); gl_FragColor.rgb = mix(vec3(${dark}), vec3(${light}), l); }\n`;
    m.onBeforeCompile = (shader) => {
      const hook = shader.fragmentShader.includes("#include <dithering_fragment>") ? "#include <dithering_fragment>" : "#include <fog_fragment>";
      shader.fragmentShader = shader.fragmentShader.replace(hook, hook + tint);
    };
    m.needsUpdate = true;
    return;
  }
  if (any.color) toneColor(any.color, look);
  if (any.emissive && any.emissive.getHex() !== 0) {
    // Fairy lights and lamps: warm at night, quiet by day.
    if (look === "night") { any.emissive.set("#ffc98a"); any.emissiveIntensity = 1.6; }
    else { any.emissive.set("#000000"); }
  }
  const std = m as THREE.MeshStandardMaterial;
  if ("roughness" in std && std.roughness !== undefined && std.roughness > 0.5) std.roughness = 0.92; // matte, like card and plaster
}

function w(p: P) {
  const { x, z } = toWorld(p);
  return new THREE.Vector3(x, 0, z);
}

// Small deterministic random, so trees and crowds land in the same place every load.
function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inPoly(x: number, z: number, poly: THREE.Vector3[]) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x, zi = poly[i].z, xj = poly[j].x, zj = poly[j].z;
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function distToSeg(x: number, z: number, a: THREE.Vector3, b: THREE.Vector3) {
  const dx = b.x - a.x, dz = b.z - a.z;
  const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz || 1)));
  return Math.hypot(x - (a.x + t * dx), z - (a.z + t * dz));
}

function signTexture(text: string, bg: string, fg = "#ffffff", w = 512, h = 128) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d")!;
  g.fillStyle = bg;
  g.fillRect(0, 0, w, h);
  g.fillStyle = fg;
  let size = h * 0.56;
  g.font = `800 ${size}px "Bricolage Grotesque", "Geist", system-ui, sans-serif`;
  while (g.measureText(text).width > w * 0.9 && size > 10) {
    size -= 2;
    g.font = `800 ${size}px "Bricolage Grotesque", "Geist", system-ui, sans-serif`;
  }
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, w / 2, h / 2 + 2);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function stripeTexture(a: string, b: string, n = 12) {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 8;
  const g = c.getContext("2d")!;
  for (let i = 0; i < n; i++) {
    g.fillStyle = i % 2 ? a : b;
    g.fillRect((i * 256) / n, 0, 256 / n + 1, 8);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export interface PromenadeScene {
  scene: THREE.Scene;
  pickables: THREE.Object3D[]; // meshes with userData.poiId
  anchors: Map<string, THREE.Vector3>; // label position per POI id
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  standCams: Map<string, { pos: THREE.Vector3; look: THREE.Vector3 }>; // CCTV camera per partner pitch
  visitors: Map<string, THREE.Vector3[]>; // people at each pitch right now (updated by update())
  update: (t: number) => void; // animation (wheel, rides, sea)
  dispose: () => void;
}

export function buildPromenade(
  brand: (partnerId: string) => { name: string; color: string } | undefined,
  look: Look = "day",
  opts: { cameraMeshes?: boolean } = {}, // false: the caller draws its own (movable) cameras
): PromenadeScene {
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(LOOK[look].bg);
  scene.fog = new THREE.Fog(LOOK[look].bg, look === "day" ? 300 : 220, look === "day" ? 680 : 560);

  const disposables: { dispose: () => void }[] = [];
  const mats = new Map<string, THREE.MeshStandardMaterial>();
  const mat = (color: string, opts: THREE.MeshStandardMaterialParameters = {}) => {
    const key = color + JSON.stringify(opts);
    let m = mats.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, ...opts });
      mats.set(key, m);
      disposables.push(m);
    }
    return m;
  };
  const track = <T extends { dispose: () => void }>(x: T) => {
    disposables.push(x);
    return x;
  };
  // Meshes that keep their own colour (set-up partner points, in NIBIRU pink).
  const keep = new Set<THREE.Object3D>();
  const glow = look === "night" ? { emissive: new THREE.Color(NIBIRU_PINK), emissiveIntensity: 0.85 } : {};
  const pinkMat = track(new THREE.MeshStandardMaterial({ color: NIBIRU_PINK, roughness: 0.55, ...glow }));
  const pinkFlag = track(new THREE.MeshStandardMaterial({ color: NIBIRU_PINK, roughness: 0.55, side: THREE.DoubleSide, ...glow }));
  // A soft pink pool on the ground under every set-up partner point.
  const poolTex = track(new THREE.CanvasTexture((() => {
    const c = document.createElement("canvas");
    c.width = c.height = 128;
    const g = c.getContext("2d")!;
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, "rgba(229,0,125,0.9)");
    r.addColorStop(0.45, "rgba(229,0,125,0.35)");
    r.addColorStop(1, "rgba(229,0,125,0)");
    g.fillStyle = r;
    g.fillRect(0, 0, 128, 128);
    return c;
  })()));
  const poolMat = track(new THREE.MeshBasicMaterial({ map: poolTex, transparent: true, depthWrite: false, opacity: look === "night" ? 0.9 : 0.32, blending: look === "night" ? THREE.AdditiveBlending : THREE.NormalBlending }));
  const poolGeo = track(new THREE.PlaneGeometry(1, 1));
  const pool = (at: THREE.Vector3, size: number) => {
    const m = new THREE.Mesh(poolGeo, poolMat);
    m.rotation.x = -Math.PI / 2;
    m.scale.setScalar(size);
    m.position.set(at.x, 0.09, at.z);
    m.renderOrder = 2;
    keep.add(m);
    scene.add(m);
  };
  const pickables: THREE.Object3D[] = [];
  const anchors = new Map<string, THREE.Vector3>();
  const blockers: { x: number; z: number; r: number }[] = [];
  const animators: ((t: number) => void)[] = [];

  const add = (o: THREE.Object3D, cast = true) => {
    o.traverse((c) => {
      if ((c as THREE.Mesh).isMesh) {
        c.castShadow = cast;
        c.receiveShadow = true;
      }
    });
    scene.add(o);
    return o;
  };

  const box = (p: P, wPx: number, dPx: number, h: number, color: string, rotY = 0, y = 0) => {
    const m = new THREE.Mesh(track(new THREE.BoxGeometry(M(wPx), h, M(dPx))), mat(color));
    const v = w(p);
    m.position.set(v.x, y + h / 2, v.z);
    m.rotation.y = rotY;
    blockers.push({ x: v.x, z: v.z, r: Math.max(M(wPx), M(dPx)) / 2 + 1.5 });
    return add(m);
  };

  const flat = (pts: P[], color: string, y: number) => {
    const shape = new THREE.Shape(pts.map((p) => {
      const v = w(p);
      return new THREE.Vector2(v.x, -v.z);
    }));
    const m = new THREE.Mesh(track(new THREE.ShapeGeometry(shape)), mat(color));
    m.rotation.x = -Math.PI / 2;
    m.position.y = y;
    m.receiveShadow = true;
    scene.add(m);
    return pts.map(w);
  };

  const disc = (p: P, rPx: number, color: string, y: number, inner = 0) => {
    const g = inner > 0 ? new THREE.RingGeometry(M(inner), M(rPx), 48) : new THREE.CircleGeometry(M(rPx), 48);
    const m = new THREE.Mesh(track(g), mat(color));
    const v = w(p);
    m.rotation.x = -Math.PI / 2;
    m.position.set(v.x, y, v.z);
    m.receiveShadow = true;
    scene.add(m);
    return m;
  };

  const ribbon = (pts: P[], widthM: number, color: string, y: number) => {
    const v = pts.map(w);
    const pos: number[] = [];
    const idx: number[] = [];
    for (let i = 0; i < v.length; i++) {
      const a = v[Math.max(0, i - 1)], b = v[Math.min(v.length - 1, i + 1)];
      const dir = new THREE.Vector3().subVectors(b, a).normalize();
      const n = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(widthM / 2);
      pos.push(v[i].x + n.x, y, v[i].z + n.z, v[i].x - n.x, y, v[i].z - n.z);
      if (i > 0) {
        const k = i * 2;
        idx.push(k - 2, k - 1, k, k - 1, k + 1, k);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeVertexNormals();
    const m = new THREE.Mesh(track(g), mat(color, { side: THREE.DoubleSide }));
    m.receiveShadow = true;
    scene.add(m);
    return v;
  };

  // ---------------------------------------------------------------- ground
  const ground = new THREE.Mesh(track(new THREE.PlaneGeometry(900, 1000)), mat(C.outside));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(toWorld([1860, 0]).x - 450, -0.05, -20);
  ground.receiveShadow = true;
  scene.add(ground);

  // Paved promenade (the beige area inside the fence on the map).
  const site = flat(
    [[760, 198], [880, 188], [1220, 180], [1520, 172], [1600, 190], [1700, 240], [1785, 315], [1792, 600], [1770, 860], [1720, 935], [1500, 944], [800, 944], [762, 905]],
    C.paving, 0,
  );

  // Lawns.
  const lawns = [
    flat([[784, 468], [960, 466], [1170, 470], [1176, 745], [1150, 800], [1120, 905], [990, 932], [820, 935], [786, 900]], C.lawn, 0.02),
    flat([[945, 352], [1145, 350], [1150, 468], [945, 468]], C.lawnDark, 0.02),
    flat([[1240, 516], [1330, 516], [1340, 600], [1300, 720], [1240, 720]], C.lawn, 0.02),
    flat([[1340, 600], [1395, 620], [1395, 720], [1310, 720]], C.lawn, 0.02),
    flat([[1730, 250], [1785, 318], [1790, 600], [1770, 860], [1730, 910], [1700, 870], [1722, 600], [1712, 300]], C.lawn, 0.02),
    flat([[790, 200], [870, 196], [870, 300], [800, 300]], C.lawnDark, 0.02),
  ];

  // Walkways over the lawns (from the cream paths on the map).
  const paths = [
    ribbon([[955, 462], [970, 540], [984, 640]], 5, C.path, 0.05),
    ribbon([[984, 640], [1030, 690], [1110, 725], [1176, 742]], 5, C.path, 0.05),
    ribbon([[984, 640], [900, 610], [800, 600]], 4, C.path, 0.05),
    ribbon([[955, 462], [1060, 466], [1176, 470]], 4, C.path, 0.05),
    ribbon([[1240, 620], [1395, 620]], 4, C.path, 0.05),
    ribbon([[1290, 516], [1290, 720]], 4, C.path, 0.05),
    ribbon([[1712, 300], [1722, 600], [1700, 870]], 3, C.path, 0.05),
  ];
  disc([954, 460], 22, C.path, 0.06);
  disc([954, 460], 11, C.lawnDark, 0.07);
  disc([984, 640], 26, C.path, 0.06);
  disc([984, 640], 13, C.lawnDark, 0.07);

  // Arena plaza (big round paved plaza with palms, south).
  disc([1290, 765], 62, C.pavingDark, 0.04);
  disc([1290, 765], 40, C.paving, 0.05, 30);
  const fountain = new THREE.Mesh(track(new THREE.CylinderGeometry(3, 3.4, 0.8, 32)), mat(C.pinkLight));
  fountain.position.copy(w([1290, 765])).setY(0.4);
  add(fountain);
  const water = new THREE.Mesh(track(new THREE.CylinderGeometry(2.6, 2.6, 0.1, 32)), mat("#7fd0f0", { roughness: 0.2 }));
  water.position.copy(w([1290, 765])).setY(0.82);
  scene.add(water);
  blockers.push({ x: water.position.x, z: water.position.z, r: 6 });

  // Plaza in front of the Central Stage and the space theatre square.
  disc([1500, 420], 70, C.pavingDark, 0.03);
  disc([1430, 560], 42, C.pavingDark, 0.04);

  // ----------------------------------------------------------- surroundings
  // Beach and the Black Sea to the east.
  flat([[1792, -200], [1860, -200], [1860, 1200], [1770, 1200], [1770, 860], [1792, 600]], C.sand, 0.01);
  const seaGeo = track(new THREE.PlaneGeometry(900, 1400, 90, 120));
  const sea = new THREE.Mesh(seaGeo, mat(C.sea, { roughness: 0.25, metalness: 0.1, flatShading: true }));
  sea.rotation.x = -Math.PI / 2;
  sea.position.set(toWorld([1850, 0]).x + 450, -0.2, 40);
  scene.add(sea);
  const seaPos = seaGeo.getAttribute("position") as THREE.BufferAttribute;
  const seaBase = Float32Array.from(seaPos.array as Float32Array);
  animators.push((t) => {
    for (let i = 0; i < seaPos.count; i++) {
      const x = seaBase[i * 3], y = seaBase[i * 3 + 1];
      seaPos.setZ(i, Math.sin(x * 0.08 + t * 0.9) * 0.18 + Math.cos(y * 0.06 + t * 0.6) * 0.14);
    }
    seaPos.needsUpdate = true;
  });
  // Two boats, like on the map.
  for (const [p, r] of [[[1880, 860], 0.6], [[1900, 900], 0.9]] as [P, number][]) {
    const hull = new THREE.Mesh(track(new THREE.CapsuleGeometry(1.4, 7, 4, 8)), mat("#5b2a6e"));
    hull.rotation.z = Math.PI / 2;
    const g = new THREE.Group();
    g.add(hull);
    g.position.copy(w(p)).setY(0.4);
    g.rotation.y = r;
    scene.add(g);
    animators.push((t) => { g.position.y = 0.3 + Math.sin(t * 1.3 + r * 4) * 0.25; });
  }

  // Street along the east fence (Str. Emil Costinescu) and the south road.
  ribbon([[1800, 150], [1800, 960]], 7, C.asphalt, 0.03);
  ribbon([[700, 960], [1790, 960]], 8, C.asphalt, 0.03);

  // Railway (Calea ferată Costinești–Constanța) to the west.
  ribbon([[722, -80], [722, 1100]], 6, "#cdbfa8", 0.03);
  for (const off of [-0.75, 0.75]) {
    const rail = new THREE.Mesh(track(new THREE.BoxGeometry(0.12, 0.15, 300)), mat("#8b8a88", { metalness: 0.6, roughness: 0.4 }));
    rail.position.set(toWorld([722, 0]).x + off, 0.12, toWorld([0, 510]).z);
    scene.add(rail);
  }
  // Parking and bus station beyond the railway.
  flat([[80, 10], [690, 10], [690, 280], [80, 280]], C.asphalt, 0.02);
  {
    const r = rng(7);
    const carGeo = track(new THREE.BoxGeometry(2, 1.4, 4.2));
    const cars = new THREE.InstancedMesh(carGeo, mat("#ffffff"), 160);
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    let n = 0;
    for (let row = 0; row < 8 && n < 160; row++) {
      for (let i = 0; i < 26 && n < 160; i++) {
        if (r() < 0.35) continue;
        const v = w([200 + i * 18, 30 + row * 30]);
        m4.makeTranslation(v.x, 0.7, v.z);
        cars.setMatrixAt(n, m4);
        cars.setColorAt(n, col.set(["#f2f2f2", "#f5b8d6", "#e2e2e2", "#c6c6c6", "#ef80b9"][Math.floor(r() * 5)]));
        n++;
      }
    }
    cars.count = n;
    cars.castShadow = true;
    scene.add(cars);
  }
  // Camping to the north: rows of tents.
  {
    const r = rng(11);
    const tentGeo = track(new THREE.ConeGeometry(1.6, 2, 4));
    const tents = new THREE.InstancedMesh(tentGeo, mat("#ffffff"), 420);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.PI / 4, 0));
    const col = new THREE.Color();
    let n = 0;
    for (let row = 0; row < 9; row++) {
      for (let i = 0; i < 48 && n < 420; i++) {
        const v = w([830 + i * 9, 30 + row * 15]);
        m4.compose(new THREE.Vector3(v.x, 1, v.z), q, new THREE.Vector3(1, 1, 1));
        tents.setMatrixAt(n, m4);
        tents.setColorAt(n, col.set(r() < 0.5 ? "#f39ac9" : r() < 0.5 ? "#fbe3ef" : "#d95fa3"));
        n++;
      }
    }
    tents.count = n;
    tents.castShadow = true;
    scene.add(tents);
  }

  // ------------------------------------------------------------- buildings
  // A · NIBIRU Arena: long pink hall on the south edge, with purple canopies.
  {
    const g = new THREE.Group();
    const hall = new THREE.Mesh(track(new THREE.BoxGeometry(M(230), 13, M(52))), mat(C.pink));
    hall.position.y = 6.5;
    const roof = new THREE.Mesh(track(new THREE.BoxGeometry(M(236), 1.2, M(58))), mat(C.pinkDeep));
    roof.position.y = 13.6;
    const front = new THREE.Mesh(track(new THREE.BoxGeometry(M(120), 9, 3)), mat(C.pinkLight));
    front.position.set(0, 4.5, -M(26) - 1.5);
    const canopyL = new THREE.Mesh(track(new THREE.BoxGeometry(M(110), 0.8, 7)), mat(C.purple));
    canopyL.position.set(-M(110), 5, -M(26) - 2);
    canopyL.rotation.y = -0.18;
    const canopyR = canopyL.clone();
    canopyR.position.x = M(110);
    canopyR.rotation.y = 0.18;
    const sign = new THREE.Mesh(track(new THREE.PlaneGeometry(26, 4)), new THREE.MeshBasicMaterial({ map: track(signTexture("NIBIRU ARENA", C.purple)) }));
    sign.position.set(0, 10.5, -M(26) - 3.05);
    sign.rotation.y = Math.PI;
    g.add(hall, roof, front, canopyL, canopyR, sign);
    g.position.copy(w([1290, 858]));
    add(g);
    for (const o of [hall, front]) { o.userData.poiId = "loc-a"; pickables.push(o); }
    blockers.push({ x: g.position.x, z: g.position.z, r: 32 });
    anchors.set("loc-a", g.position.clone().setY(17));
  }

  // B · Central Stage: diagonal stage in the north-east corner, facing the plaza.
  {
    const g = new THREE.Group();
    const deck = new THREE.Mesh(track(new THREE.BoxGeometry(34, 1.6, 14)), mat("#3a2340"));
    deck.position.y = 0.8;
    const back = new THREE.Mesh(track(new THREE.BoxGeometry(34, 14, 1)), mat(C.pinkDeep));
    back.position.set(0, 8.5, -6.5);
    const roof = new THREE.Mesh(track(new THREE.BoxGeometry(38, 1.2, 16)), mat(C.pinkLight));
    roof.position.set(0, 16, 0);
    roof.rotation.x = -0.05;
    const screen = new THREE.Mesh(track(new THREE.PlaneGeometry(20, 8)), new THREE.MeshBasicMaterial({ map: track(signTexture("NIBIRU CENTER STAGE", "#1d1030", C.pinkLight, 1024, 400)) }));
    screen.position.set(0, 8, -5.95);
    g.add(deck, back, roof, screen);
    for (const sx of [-18, 18]) {
      const tower = new THREE.Mesh(track(new THREE.BoxGeometry(1.4, 17, 1.4)), mat("#5d3a66", { metalness: 0.4 }));
      tower.position.set(sx, 8.5, 6.5);
      const wing = new THREE.Mesh(track(new THREE.BoxGeometry(6, 9, 0.6)), mat("#22142c"));
      wing.position.set(sx * 1.25, 7, 2);
      wing.rotation.y = -Math.sign(sx) * 0.35;
      g.add(tower, wing);
    }
    for (let i = 0; i < 6; i++) {
      const light = new THREE.Mesh(track(new THREE.SphereGeometry(0.45, 8, 8)), mat("#ffffff", { emissive: new THREE.Color(i % 2 ? "#ff7ac6" : "#9b7bff"), emissiveIntensity: 1.5 }));
      light.position.set(-15 + i * 6, 15.2, 6.5);
      g.add(light);
    }
    const v = w([1630, 315]);
    g.position.copy(v);
    g.rotation.y = -Math.atan2(85, 140);
    add(g);
    for (const o of [deck, back, roof]) { o.userData.poiId = "loc-b"; pickables.push(o); }
    blockers.push({ x: v.x, z: v.z, r: 22 });
    anchors.set("loc-b", v.clone().setY(20));
  }

  // C · Berăria NIBIRU by Ursus.
  {
    const hall = box([888, 365], 86, 112, 7, C.beige);
    const roof = new THREE.Mesh(track(new THREE.BoxGeometry(M(92), 1.4, M(118))), mat("#c98f62"));
    roof.position.copy(hall.position).setY(7.7);
    add(roof);
    const s = new THREE.Mesh(track(new THREE.PlaneGeometry(14, 2.6)), new THREE.MeshBasicMaterial({ map: track(signTexture("BERĂRIA NIBIRU · URSUS", "#7a1418")) }));
    s.position.copy(hall.position).add(new THREE.Vector3(0, 1.8, M(56) + 0.05));
    scene.add(s);
    for (const o of [hall, roof]) { o.userData.poiId = "loc-c"; pickables.push(o); }
    anchors.set("loc-c", hall.position.clone().setY(12));
  }

  // Entrances (pink "Acces rapid" pins) and the entrance pavilions.
  for (const [p, rot] of [[[788, 222], 0.6], [[1690, 900], -0.7]] as [P, number][]) {
    const g = new THREE.Group();
    for (const sx of [-4, 4]) {
      const post = new THREE.Mesh(track(new THREE.BoxGeometry(0.8, 6, 0.8)), mat(C.pinkDeep));
      post.position.set(sx, 3, 0);
      g.add(post);
    }
    const top = new THREE.Mesh(track(new THREE.BoxGeometry(9.6, 1.6, 1)), mat(C.pinkDeep));
    top.position.y = 6.4;
    const s = new THREE.Mesh(track(new THREE.PlaneGeometry(8, 1.3)), new THREE.MeshBasicMaterial({ map: track(signTexture("ACCES RAPID", C.purple)), side: THREE.DoubleSide }));
    s.position.set(0, 6.4, 0.52);
    g.add(top, s);
    g.position.copy(w(p));
    g.rotation.y = rot;
    add(g);
  }
  box([872, 266], 30, 68, 5, "#f4b48a");
  box([1585, 815], 70, 38, 4.5, "#f6c2a0");

  // First aid / hospital block on the west edge.
  {
    const b = box([815, 482], 62, 76, 4, "#7d5487");
    const s = new THREE.Mesh(track(new THREE.PlaneGeometry(3, 3)), new THREE.MeshBasicMaterial({ map: track(signTexture("+", "#5a2f66", "#ffffff", 128, 128)) }));
    s.position.copy(b.position).setY(4.05);
    s.rotation.x = -Math.PI / 2;
    scene.add(s);
  }

  // E · Magazin Lidl (pink store with the Lidl sign) on the east side.
  {
    const b = box([1702, 418], 74, 52, 7, C.pink);
    (b as THREE.Mesh).material = pinkMat;
    keep.add(b);
    pool(b.position, 34);
    const s = new THREE.Mesh(track(new THREE.PlaneGeometry(6, 6)), new THREE.MeshBasicMaterial({ map: track(signTexture("Lidl", NIBIRU_PINK, "#ffffff", 256, 256)) }));
    keep.add(s);
    s.position.copy(b.position).add(new THREE.Vector3(-M(37) - 0.06, 1, 0));
    s.rotation.y = -Math.PI / 2;
    const s2 = s.clone();
    s2.position.copy(b.position).add(new THREE.Vector3(0, 1, M(26) + 0.06));
    s2.rotation.y = 0;
    keep.add(s2);
    scene.add(s, s2);
    b.userData.poiId = "pz-e";
    pickables.push(b);
    anchors.set("pz-e", b.position.clone().setY(9.5));
  }

  // O · basketball court (BT) and P · padel courts (Lidl).
  {
    const court = box([1156, 413], 48, 30, 0.12, "#e7955e");
    court.userData.poiId = "spt-o";
    pickables.push(court);
    const lines = disc([1156, 413], 5, "#ffffff", 0.14, 4);
    lines.scale.set(1, 1, 1);
    for (const sx of [-1, 1]) {
      const hoop = new THREE.Mesh(track(new THREE.BoxGeometry(0.2, 3.2, 0.2)), mat("#444"));
      hoop.position.copy(court.position).add(new THREE.Vector3(sx * M(22), 1.6, 0));
      const board = new THREE.Mesh(track(new THREE.BoxGeometry(0.1, 1.1, 1.8)), mat("#ffffff"));
      board.position.copy(hoop.position).setY(3.1);
      add(hoop); add(board);
    }
    anchors.set("spt-o", court.position.clone().setY(5));
    const padel = box([1206, 415], 50, 32, 0.12, "#2f5fb5");
    padel.userData.poiId = "spt-p";
    pickables.push(padel);
    for (const sx of [-1, 1]) {
      const glass = new THREE.Mesh(track(new THREE.BoxGeometry(M(22), 3, M(30))), mat("#bfe4ff", { transparent: true, opacity: 0.25, roughness: 0.1 }));
      glass.position.copy(padel.position).add(new THREE.Vector3(sx * M(12.5), 1.5, 0));
      scene.add(glass);
      const net = new THREE.Mesh(track(new THREE.BoxGeometry(0.05, 0.9, M(30))), mat("#ffffff"));
      net.position.copy(padel.position).add(new THREE.Vector3(sx * M(12.5), 0.45, 0));
      scene.add(net);
    }
    anchors.set("spt-p", padel.position.clone().setY(5));
  }

  // Q · Roller rink (orange disc), west.
  {
    const rink = disc([874, 507], 22, "#ef8a3c", 0.1);
    const rail = new THREE.Mesh(track(new THREE.TorusGeometry(M(22), 0.12, 6, 48)), mat("#ffffff"));
    rail.rotation.x = Math.PI / 2;
    rail.position.copy(rink.position).setY(1);
    scene.add(rail);
    rink.userData.poiId = "spt-q";
    pickables.push(rink);
    anchors.set("spt-q", rink.position.clone().setY(4));
    blockers.push({ x: rink.position.x, z: rink.position.z, r: 7 });
  }

  // H · Roata panoramică (40 m wheel). On the map its cabins run east–west.
  {
    const g = new THREE.Group();
    const R = 18.5;
    const wheel = new THREE.Group();
    const rimMat = mat("#f7f2f8", { metalness: 0.3, roughness: 0.4 });
    for (const zOff of [-1, 1]) {
      const rim = new THREE.Mesh(track(new THREE.TorusGeometry(R, 0.28, 8, 72)), rimMat);
      rim.position.z = zOff;
      wheel.add(rim);
    }
    const spokeGeo = track(new THREE.CylinderGeometry(0.08, 0.08, R, 4));
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2;
      for (const zOff of [-1, 1]) {
        const s = new THREE.Mesh(spokeGeo, rimMat);
        s.position.set(Math.cos(a) * R / 2, Math.sin(a) * R / 2, zOff);
        s.rotation.z = a - Math.PI / 2;
        wheel.add(s);
      }
    }
    const hub = new THREE.Mesh(track(new THREE.CylinderGeometry(1, 1, 3, 16)), mat(C.pinkDeep));
    hub.rotation.x = Math.PI / 2;
    wheel.add(hub);
    const cabins: THREE.Mesh[] = [];
    const cabGeo = track(new THREE.CylinderGeometry(1.1, 1.1, 1.8, 10));
    for (let i = 0; i < 20; i++) {
      const c = new THREE.Mesh(cabGeo, mat(i % 2 ? C.pink : C.pinkLight));
      const a = (i / 20) * Math.PI * 2;
      c.position.set(Math.cos(a) * R, Math.sin(a) * R - 1.3, 0);
      c.userData.a = a;
      wheel.add(c);
      cabins.push(c);
    }
    wheel.position.y = R + 3;
    g.add(wheel);
    for (const zOff of [-3.5, 3.5]) {
      for (const sx of [-1, 1]) {
        const leg = new THREE.Mesh(track(new THREE.CylinderGeometry(0.35, 0.5, R + 5, 8)), mat("#e9e2ec", { metalness: 0.3 }));
        leg.position.set(sx * 5, (R + 3) / 2, zOff * 0.9);
        leg.rotation.z = sx * 0.27;
        leg.rotation.x = -Math.sign(zOff) * 0.06;
        g.add(leg);
      }
    }
    const base = new THREE.Mesh(track(new THREE.BoxGeometry(14, 0.6, 9)), mat(C.pinkLight));
    base.position.y = 0.3;
    g.add(base);
    const v = w([1005, 445]);
    g.position.copy(v);
    add(g);
    g.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.userData.poiId = "exp-h"; pickables.push(o); } });
    blockers.push({ x: v.x, z: v.z, r: 10 });
    anchors.set("exp-h", v.clone().setY(R * 2 + 5));
    animators.push((t) => {
      wheel.rotation.z = t * 0.05;
      for (const c of cabins) c.rotation.z = -wheel.rotation.z;
    });
  }

  // F · Parc de distracții: carousel, swing ride, bumper cars, Fly Tour track.
  {
    const carousel = new THREE.Group();
    const plat = new THREE.Mesh(track(new THREE.CylinderGeometry(5, 5, 0.6, 24)), mat(C.pinkLight));
    plat.position.y = 0.3;
    const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.4, 0.4, 5, 8)), mat("#ffffff"));
    pole.position.y = 2.8;
    const top = new THREE.Mesh(track(new THREE.ConeGeometry(5.6, 2.4, 24)), new THREE.MeshStandardMaterial({ map: track(stripeTexture("#e14b9b", "#ffffff", 16)) }));
    top.position.y = 6.3;
    carousel.add(plat, pole, top);
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2;
      const horse = new THREE.Mesh(track(new THREE.BoxGeometry(0.5, 0.9, 1.4)), mat(i % 2 ? "#ffd166" : "#7bdff2"));
      horse.position.set(Math.cos(a) * 3.8, 1.6, Math.sin(a) * 3.8);
      horse.rotation.y = -a;
      carousel.add(horse);
    }
    carousel.position.copy(w([1060, 245]));
    add(carousel);
    animators.push((t) => { carousel.rotation.y = t * 0.6; });

    const swing = new THREE.Group();
    const mast = new THREE.Mesh(track(new THREE.CylinderGeometry(0.6, 0.9, 12, 10)), mat("#ffffff"));
    mast.position.y = 6;
    const crown = new THREE.Group();
    const crownTop = new THREE.Mesh(track(new THREE.ConeGeometry(4, 1.6, 16)), mat(C.pinkDeep));
    crown.add(crownTop);
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const seat = new THREE.Mesh(track(new THREE.BoxGeometry(0.7, 0.5, 0.7)), mat(i % 3 ? C.pink : "#ffd166"));
      seat.position.set(Math.cos(a) * 6.5, -5.5, Math.sin(a) * 6.5);
      crown.add(seat);
    }
    crown.position.y = 12.5;
    swing.add(mast, crown);
    swing.position.copy(w([1005, 272]));
    add(swing);
    animators.push((t) => { crown.rotation.y = t * 1.2; crown.rotation.z = Math.sin(t * 0.8) * 0.12; });

    const rinkB = box([1000, 236], 52, 26, 0.3, "#d9cfe4");
    const r = rng(5);
    for (let i = 0; i < 8; i++) {
      const car = new THREE.Mesh(track(new THREE.BoxGeometry(1.1, 0.6, 1.6)), mat(["#ff5aa5", "#6c5ce7", "#ffd166", "#00b894"][i % 4]));
      car.position.copy(rinkB.position).add(new THREE.Vector3((r() - 0.5) * 10, 0.6, (r() - 0.5) * 4));
      car.rotation.y = r() * Math.PI * 2;
      add(car);
    }
    const fly = new THREE.Mesh(track(new THREE.CylinderGeometry(1.6, 1.6, 22, 16, 1, true)), new THREE.MeshStandardMaterial({ map: track(stripeTexture("#d4207f", "#ffffff", 20)), side: THREE.DoubleSide }));
    fly.scale.set(1, 0.6, 1);
    fly.position.copy(w([962, 292])).setY(2);
    fly.rotation.z = Math.PI / 2;
    fly.rotation.y = 0.55;
    add(fly);
    const fBall = new THREE.Mesh(track(new THREE.SphereGeometry(2.4, 16, 12)), mat("#7b3f98"));
    fBall.position.copy(w([940, 255])).setY(9);
    const pend = new THREE.Mesh(track(new THREE.CylinderGeometry(0.25, 0.25, 9, 6)), mat("#ffffff"));
    pend.position.copy(fBall.position).setY(4.5);
    add(fBall); add(pend);
    animators.push((t) => { fBall.position.y = 9 + Math.sin(t * 1.4) * 1.5; });
    for (const o of [plat, top, mast, crownTop, rinkB, fly]) { o.userData.poiId = "exp-f"; pickables.push(o); }
    anchors.set("exp-f", w([1035, 255]).setY(16));
    blockers.push({ x: carousel.position.x, z: carousel.position.z, r: 7 }, { x: swing.position.x, z: swing.position.z, r: 8 });
  }

  // G · Muzeul Planetelor: giant planets in the west garden.
  {
    const planets: { p: P; r: number; c: string; band?: string; ring?: boolean }[] = [
      { p: [905, 620], r: 30, c: "#f08a24", band: "#ffd166" },
      { p: [1015, 545], r: 22, c: "#8b5a4a", band: "#c48a70" },
      { p: [1105, 535], r: 16, c: "#f2d77a" },
      { p: [1076, 590], r: 30, c: "#e8559a", band: "#f6a9d2" },
      { p: [1012, 592], r: 15, c: "#c9e3dd" },
      { p: [1140, 612], r: 25, c: "#b9874a", band: "#7a5230" },
      { p: [1068, 660], r: 18, c: "#a9a6dc", band: "#ffffff" },
      { p: [1133, 690], r: 17, c: "#3b48b0" },
      { p: [880, 712], r: 19, c: "#dad1c3", ring: true },
      { p: [990, 735], r: 26, c: "#8e3530", band: "#b8675f" },
      { p: [1005, 540], r: 10, c: "#f3c6c0" },
    ];
    for (const pl of planets) {
      const R = M(pl.r);
      const matP = pl.band
        ? new THREE.MeshStandardMaterial({ map: track(stripeTexture(pl.c, pl.band, 7)), roughness: 0.7 })
        : mat(pl.c, { roughness: 0.7 });
      if (pl.band) {
        (matP.map as THREE.Texture).rotation = Math.PI / 2;
        (matP.map as THREE.Texture).center.set(0.5, 0.5);
        disposables.push(matP);
      }
      const s = new THREE.Mesh(track(new THREE.SphereGeometry(R, 32, 24)), matP);
      const v = w(pl.p);
      s.position.set(v.x, R + 0.4, v.z);
      s.rotation.z = 0.3;
      add(s);
      animators.push((t) => { s.rotation.y = t * 0.08; });
      if (pl.ring) {
        const ring = new THREE.Mesh(track(new THREE.RingGeometry(R * 1.35, R * 1.9, 48)), mat("#b9b2a4", { side: THREE.DoubleSide }));
        ring.position.copy(s.position);
        ring.rotation.x = -Math.PI / 2 + 0.35;
        add(ring);
      }
      s.userData.poiId = "exp-g";
      pickables.push(s);
      blockers.push({ x: v.x, z: v.z, r: R + 2 });
    }
    anchors.set("exp-g", w([1120, 675]).setY(10));
  }

  // Big top (pink striped tent) in the south of the garden.
  {
    const g = new THREE.Group();
    const wall = new THREE.Mesh(track(new THREE.CylinderGeometry(10, 10, 4, 24, 1, true)), new THREE.MeshStandardMaterial({ map: track(stripeTexture("#f39ac9", "#ffffff", 24)), side: THREE.DoubleSide }));
    wall.position.y = 2;
    const roof = new THREE.Mesh(track(new THREE.ConeGeometry(11, 7, 24)), new THREE.MeshStandardMaterial({ map: track(stripeTexture("#e86aa9", "#fde3ef", 24)) }));
    roof.position.y = 7.5;
    const flag = new THREE.Mesh(track(new THREE.CylinderGeometry(0.12, 0.12, 4, 6)), mat("#ffffff"));
    flag.position.y = 12.5;
    g.add(wall, roof, flag);
    const v = w([890, 845]);
    g.position.copy(v);
    add(g);
    blockers.push({ x: v.x, z: v.z, r: 13 });
  }

  // E · Hype Play (kids' area, south-east): play decks, slides, geodesic domes.
  {
    flat([[1418, 690], [1560, 690], [1560, 880], [1418, 880]], "#e8e3e6", 0.04);
    const slides: [P, number, number, string][] = [
      [[1480, 735], 60, 8, "#f3a6cf"], [[1480, 760], 70, 7, "#e7c5de"], [[1490, 790], 64, 12, "#f6b6d7"], [[1490, 830], 64, 9, "#2a1e35"],
    ];
    for (const [p, wPx, dPx, c] of slides) box(p, wPx, dPx, 1.4, c);
    box([1595, 760], 22, 80, 2.2, "#f7c3a3");
    const sign = new THREE.Mesh(track(new THREE.PlaneGeometry(9, 3)), new THREE.MeshBasicMaterial({ map: track(signTexture("hype play", "#1d1428", "#ffffff")), side: THREE.DoubleSide }));
    sign.position.copy(w([1515, 790])).setY(4);
    sign.rotation.y = 0;
    const post = new THREE.Mesh(track(new THREE.BoxGeometry(0.4, 2.5, 0.4)), mat("#1d1428"));
    post.position.copy(sign.position).setY(1.25);
    add(sign); add(post);
    for (const [p, r] of [[[1432, 702], 15], [[1470, 690], 10], [[1612, 855], 22]] as [P, number][]) {
      const d = new THREE.Mesh(track(new THREE.IcosahedronGeometry(M(r), 1)), mat("#e27bb4", { flatShading: true, transparent: true, opacity: 0.92 }));
      const v = w(p);
      d.position.set(v.x, M(r) * 0.5, v.z);
      add(d);
      d.userData.poiId = "exp-e";
      pickables.push(d);
      blockers.push({ x: v.x, z: v.z, r: M(r) + 1 });
    }
    sign.userData.poiId = "exp-e";
    pickables.push(sign);
    anchors.set("exp-e", w([1517, 703]).setY(7));
  }

  // I/V · Space theatre dome on Piața NIBIRU; D · The Fool comedy shell.
  {
    const dome = new THREE.Mesh(track(new THREE.SphereGeometry(M(30), 24, 12, 0, Math.PI * 2, 0, Math.PI / 2)), mat("#d65ca4", { flatShading: true, transparent: true, opacity: 0.85 }));
    dome.position.copy(w([1410, 560]));
    add(dome);
    dome.userData.poiId = "exp-i";
    pickables.push(dome);
    blockers.push({ x: dome.position.x, z: dome.position.z, r: 9 });
    anchors.set("exp-i", w([1435, 537]).setY(10));
    anchors.set("mus-v", w([1400, 563]).setY(4));
    const shell = new THREE.Mesh(track(new THREE.SphereGeometry(M(28), 24, 12, 0, Math.PI, 0, Math.PI / 2)), mat(C.pink, { side: THREE.DoubleSide }));
    shell.position.copy(w([1462, 650]));
    shell.rotation.y = Math.PI * 0.85;
    add(shell);
    shell.userData.poiId = "loc-d";
    pickables.push(shell);
    blockers.push({ x: shell.position.x, z: shell.position.z, r: 8 });
    anchors.set("loc-d", w([1470, 650]).setY(9));
  }

  // Ziplines: Tiroliana Lidl over the garden, and a second line by the Central Stage.
  for (const [a, b, h, id] of [[[1080, 483], [1178, 580], 14, "exp-j"], [[1530, 318], [1674, 492], 18, null]] as [P, P, number, string | null][]) {
    const va = w(a), vb = w(b);
    const tower = new THREE.Group();
    for (const [dx, dz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      const leg = new THREE.Mesh(track(new THREE.BoxGeometry(0.25, h, 0.25)), mat("#f2b8d4"));
      leg.position.set(dx * 1.4, h / 2, dz * 1.4);
      tower.add(leg);
    }
    const deck = new THREE.Mesh(track(new THREE.BoxGeometry(3.6, 0.4, 3.6)), mat(C.pinkDeep));
    deck.position.y = h;
    tower.add(deck);
    tower.position.copy(va);
    add(tower);
    const end = new THREE.Mesh(track(new THREE.BoxGeometry(1.5, 3, 1.5)), mat(C.pinkDeep));
    end.position.copy(vb).setY(1.5);
    add(end);
    const cable = new THREE.Line(
      track(new THREE.BufferGeometry().setFromPoints([va.clone().setY(h + 0.6), vb.clone().setY(3)])),
      track(new THREE.LineBasicMaterial({ color: "#4a1d52" })),
    );
    scene.add(cable);
    const rider = new THREE.Mesh(track(new THREE.SphereGeometry(0.5, 8, 8)), mat("#ffd166"));
    scene.add(rider);
    const from = va.clone().setY(h - 0.6), to = vb.clone().setY(2);
    animators.push((t) => { rider.position.lerpVectors(from, to, (t * 0.12) % 1); });
    blockers.push({ x: va.x, z: va.z, r: 3 });
    if (id) {
      deck.userData.poiId = id;
      pickables.push(deck);
      anchors.set(id, vb.clone().setY(6));
    }
  }

  // ---------------------------------------------------------- kiosks & shops
  // Food Corner (1–48), cafés (49–56) and Fashion Street (1–27), as small
  // kiosks with coloured awnings, placed along the rows printed on the map.
  {
    const spots: { v: THREE.Vector3; rot: number }[] = [];
    const row = (a: P, b: P, n: number) => {
      const va = w(a), vb = w(b);
      const rot = -Math.atan2(vb.z - va.z, vb.x - va.x);
      for (let i = 0; i < n; i++) spots.push({ v: va.clone().lerp(vb, (i + 0.5) / n), rot });
    };
    row([1170, 300], [1235, 300], 4);
    row([1265, 300], [1440, 300], 9);
    row([1255, 340], [1330, 340], 3);
    row([1258, 422], [1440, 418], 10);
    row([1250, 452], [1440, 455], 11);
    row([1250, 484], [1420, 484], 9);
    row([830, 228], [870, 222], 3);
    row([1460, 445], [1490, 470], 3);
    for (let i = 0; i <= 16; i++) {
      const a = (-95 + i * 8) * (Math.PI / 180);
      const v = w([1430 + 128 * Math.cos(a), 560 + 128 * Math.sin(a)]);
      spots.push({ v, rot: -a - Math.PI / 2 });
    }
    for (let i = 0; i < 6; i++) spots.push({ v: w([1592, 525 + i * 22]), rot: Math.PI / 2 });
    const body = new THREE.InstancedMesh(track(new THREE.BoxGeometry(3.2, 2.6, 2.6)), mat("#ffffff"), spots.length);
    const awn = new THREE.InstancedMesh(track(new THREE.BoxGeometry(3.6, 0.25, 3.4)), mat("#ffffff"), spots.length);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const col = new THREE.Color();
    const one = new THREE.Vector3(1, 1, 1);
    const palette = ["#f6a9d2", "#ec6fb5", "#fbd3e6", "#c93d8f", "#ffd6a5", "#f7c3a3"];
    spots.forEach((s, i) => {
      q.setFromEuler(new THREE.Euler(0, s.rot, 0));
      m4.compose(new THREE.Vector3(s.v.x, 1.3, s.v.z), q, one);
      body.setMatrixAt(i, m4);
      body.setColorAt(i, col.set(i % 4 === 0 ? "#fdf4f8" : "#f8eef2"));
      m4.compose(new THREE.Vector3(s.v.x, 2.75, s.v.z), q, one);
      awn.setMatrixAt(i, m4);
      awn.setColorAt(i, col.set(palette[i % palette.length]));
      blockers.push({ x: s.v.x, z: s.v.z, r: 2.6 });
    });
    for (const im of [body, awn]) { im.castShadow = true; im.receiveShadow = true; scene.add(im); }
  }

  // Toilets and bars (pink blocks on the map).
  for (const p of [[808, 345], [1465, 228], [1395, 770], [1588, 742]] as P[]) box(p, 26, 18, 3, C.pinkDeep);
  for (const p of [[840, 372], [918, 372], [1124, 309], [1108, 296], [1160, 343], [1507, 352], [1595, 440], [1550, 640], [1612, 645], [1180, 650], [1210, 715], [1205, 800], [1380, 798]] as P[]) {
    const b = new THREE.Mesh(track(new THREE.CylinderGeometry(2.4, 2.4, 2.4, 12)), mat("#8a2c8f"));
    const v = w(p);
    b.position.set(v.x, 1.2, v.z);
    add(b);
    const top = new THREE.Mesh(track(new THREE.CylinderGeometry(3.2, 3.2, 0.3, 12)), mat("#fbd3e6"));
    top.position.set(v.x, 2.6, v.z);
    add(top);
    blockers.push({ x: v.x, z: v.z, r: 4 });
  }

  // Music spot stages (R, S, T): small stages with a truss.
  for (const [id, p, rot] of [["mus-r", [1321, 452], 0], ["mus-s", [1124, 320], Math.PI], ["mus-t", [1050, 505], 0.3]] as [string, P, number][]) {
    const g = new THREE.Group();
    const deck = new THREE.Mesh(track(new THREE.BoxGeometry(7, 0.8, 4)), mat("#3a2340"));
    deck.position.y = 0.4;
    const truss = new THREE.Mesh(track(new THREE.BoxGeometry(7.4, 0.4, 0.4)), mat("#cfc6d6", { metalness: 0.5 }));
    truss.position.set(0, 4.4, -1.6);
    g.add(deck, truss);
    for (const sx of [-3.5, 3.5]) {
      const leg = new THREE.Mesh(track(new THREE.BoxGeometry(0.3, 4.4, 0.3)), mat("#cfc6d6", { metalness: 0.5 }));
      leg.position.set(sx, 2.2, -1.6);
      g.add(leg);
    }
    if (id === "mus-t") {
      const bus = new THREE.Mesh(track(new THREE.BoxGeometry(10, 3.2, 2.6)), mat("#f05aa6"));
      bus.position.set(0, 1.9, -4.5);
      g.add(bus);
      bus.userData.poiId = id;
      pickables.push(bus);
    }
    g.position.copy(w(p));
    g.rotation.y = rot;
    add(g);
    deck.userData.poiId = id;
    pickables.push(deck);
    anchors.set(id, w(p).setY(6.5));
    blockers.push({ x: g.position.x, z: g.position.z, r: 6 });
  }

  // Remaining places get a small branded booth.
  for (const poi of PLACES) {
    if (anchors.has(poi.id)) continue;
    const g = booth(poi, "#7d3a86", poi.name);
    add(g);
  }

  // ------------------------------------------------------- partner pitches
  function booth(poi: Poi, color: string, label: string, setUp = false) {
    const g = new THREE.Group();
    const v = w(poi.px);
    if (setUp) color = NIBIRU_PINK;
    const base = new THREE.Mesh(track(new THREE.BoxGeometry(3.2, 2.6, 3.2)), setUp ? pinkMat : mat(color));
    base.position.y = 1.3;
    const roof = new THREE.Mesh(track(new THREE.ConeGeometry(2.7, 1.4, 4)), mat(C.white));
    roof.position.y = 3.3;
    roof.rotation.y = Math.PI / 4;
    const tex = track(signTexture(label, color));
    const signMat = track(new THREE.MeshBasicMaterial({ map: tex }));
    const front = new THREE.Mesh(track(new THREE.PlaneGeometry(3, 0.75)), signMat);
    front.position.set(0, 2.1, 1.61);
    const back = front.clone();
    back.position.z = -1.61;
    back.rotation.y = Math.PI;
    // Feather flag in brand colour.
    const pole = new THREE.Mesh(track(new THREE.CylinderGeometry(0.05, 0.05, 5, 6)), mat("#ffffff"));
    pole.position.set(2.1, 2.5, 1.2);
    const flag = new THREE.Mesh(track(new THREE.PlaneGeometry(0.8, 3)), setUp ? pinkFlag : track(new THREE.MeshStandardMaterial({ color, side: THREE.DoubleSide })));
    flag.position.set(2.5, 3.4, 1.2);
    g.add(base, roof, front, back, pole, flag);
    if (setUp) { [base, front, back, flag].forEach((o) => keep.add(o)); pool(v, 11); }
    g.position.copy(v);
    g.rotation.y = (poi.code.charCodeAt(0) % 4) * 0.25 - 0.3;
    for (const o of [base, roof, front, back, flag]) { o.userData.poiId = poi.id; pickables.push(o); }
    anchors.set(poi.id, v.clone().setY(5.2));
    blockers.push({ x: v.x, z: v.z, r: 3.5 });
    const phase = poi.px[0] * 0.01;
    animators.push((t) => { flag.rotation.y = Math.sin(t * 2 + phase) * 0.25; });
    return g;
  }

  for (const poi of ACTIVATIONS) {
    if (anchors.has(poi.id)) continue; // Magazin Lidl is the store above
    const b = poi.partnerId ? brand(poi.partnerId) : undefined;
    add(booth(poi, b?.color ?? C.pinkDeep, b?.name ?? poi.name, !!b));
  }

  // ------------------------------------------ stand cameras and stand visitors
  // Every partner pitch gets a CCTV camera on a pole, a few metres in front of
  // the stand and off to one side, looking at the counter (like the cameras
  // SponSURF counts visitors with). A handful of visitors walk around each stand.
  const standCams = new Map<string, { pos: THREE.Vector3; look: THREE.Vector3 }>();
  const visitors = new Map<string, THREE.Vector3[]>();
  {
    const centre = w([1280, 560]);
    const r = rng(23);
    const poleGeo = track(new THREE.CylinderGeometry(0.09, 0.12, 1, 6));
    const headGeo = track(new THREE.BoxGeometry(0.35, 0.3, 0.6));
    type Walker = { list: THREE.Vector3[]; k: number; c: THREE.Vector3; front: THREE.Vector3; side: THREE.Vector3; rx: number; rz: number; sp: number; ph: number };
    const walkers: Walker[] = [];
    for (const poi of ACTIVATIONS) {
      const a = w(poi.px);
      const isStore = poi.id === "pz-e";
      const front = centre.clone().sub(a).setY(0);
      if (front.length() < 5) front.set(0, 0, 1);
      front.normalize();
      const side = new THREE.Vector3(-front.z, 0, front.x);
      const dist = isStore ? 15 : 8;
      const pos = a.clone().addScaledVector(front, dist).addScaledVector(side, (r() < 0.5 ? -1 : 1) * dist * 0.45).setY(isStore ? 7.5 : 5.2);
      const look = a.clone().addScaledVector(front, isStore ? 4.5 : 2.4).setY(isStore ? 2.2 : 0.9);
      standCams.set(poi.id, { pos, look });
      if (opts.cameraMeshes !== false) {
      const pole = new THREE.Mesh(poleGeo, mat("#5f5a66", { metalness: 0.4 }));
      pole.scale.y = pos.y;
      pole.position.set(pos.x, pos.y / 2, pos.z);
      const head = new THREE.Mesh(headGeo, mat("#2b2731"));
      head.position.copy(pos).setY(pos.y + 0.1);
      head.lookAt(look);
      add(pole);
      add(head);
      pole.userData.poiId = poi.id;
      head.userData.poiId = poi.id;
      pickables.push(pole, head);
      }
      blockers.push({ x: pos.x, z: pos.z, r: 1 });
      // Keep the camera's line of sight free of trees.
      for (const k of [0.2, 0.4, 0.6, 0.8]) {
        const m = pos.clone().lerp(look, k);
        blockers.push({ x: m.x, z: m.z, r: 2.6 });
      }

      const n = (isStore ? 7 : 3) + Math.floor(r() * 5);
      const c = a.clone().addScaledVector(front, isStore ? 6.5 : 3.6);
      const list = Array.from({ length: n }, () => new THREE.Vector3());
      for (let k = 0; k < n; k++) {
        walkers.push({
          list, k, c, front, side,
          rx: 0.5 + r() * (isStore ? 6 : 2.4),
          rz: 0.3 + r() * (isStore ? 2.5 : 1.1),
          sp: (0.12 + r() * 0.3) * (r() < 0.5 ? -1 : 1),
          ph: r() * Math.PI * 2,
        });
      }
      visitors.set(poi.id, list);
    }
    const im = new THREE.InstancedMesh(track(new THREE.CapsuleGeometry(0.22, 1.1, 2, 6)), mat("#ffffff"), walkers.length);
    const shirts = ["#ffffff", "#2b2b2b", "#f39ac9", "#5b8def", "#ffd166", "#e86a6a", "#7bc4a0", "#b48ae0", "#f4a261"];
    const col = new THREE.Color();
    walkers.forEach((_, i) => im.setColorAt(i, col.set(shirts[Math.floor(r() * shirts.length)])));
    im.castShadow = true;
    scene.add(im);
    const m4 = new THREE.Matrix4();
    animators.push((t) => {
      walkers.forEach((wk, i) => {
        // Walk a loose loop in front of the counter, slowing down now and then.
        const a = wk.ph + t * wk.sp + 0.7 * Math.sin(t * 0.35 + wk.ph * 3);
        const p = wk.list[wk.k];
        p.copy(wk.c).addScaledVector(wk.side, Math.cos(a) * wk.rx).addScaledVector(wk.front, Math.sin(a) * wk.rz);
        p.y = 0;
        m4.makeTranslation(p.x, 0.78, p.z);
        im.setMatrixAt(i, m4);
      });
      im.instanceMatrix.needsUpdate = true;
    });
  }

  // ------------------------------------------------------------------ trees
  {
    const r = rng(42);
    const spots: { x: number; z: number; s: number }[] = [];
    const free = (x: number, z: number, pad = 0) =>
      !blockers.some((b) => Math.hypot(b.x - x, b.z - z) < b.r + pad) &&
      !paths.some((p) => p.some((_, i) => i > 0 && distToSeg(x, z, p[i - 1], p[i]) < 4));
    // Along the fence, inside the paved area.
    for (let i = 0; i < site.length; i++) {
      const a = site[i], b = site[(i + 1) % site.length];
      const len = a.distanceTo(b);
      for (let d = 0; d < len; d += 4.5) {
        const p = a.clone().lerp(b, d / len);
        const centre = new THREE.Vector3(toWorld([1270, 560]).x, 0, toWorld([1270, 560]).z);
        const inward = centre.sub(p).normalize().multiplyScalar(3 + r() * 6);
        const x = p.x + inward.x, z = p.z + inward.z;
        if (free(x, z)) spots.push({ x, z, s: 0.8 + r() * 0.7 });
      }
    }
    // Scattered over the lawns (the map's 5,000+ trees and plants).
    for (const poly of lawns) {
      const xs = poly.map((p) => p.x), zs = poly.map((p) => p.z);
      const [x0, x1, z0, z1] = [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs)];
      const n = Math.round(((x1 - x0) * (z1 - z0)) / 90);
      for (let i = 0; i < n; i++) {
        const x = x0 + r() * (x1 - x0), z = z0 + r() * (z1 - z0);
        if (inPoly(x, z, poly) && free(x, z, 1)) spots.push({ x, z, s: 0.6 + r() * 0.8 });
      }
    }
    // Rows of trees between the food rows and on the east promenade.
    for (const [a, b] of [[[1170, 320], [1440, 320]], [[1250, 500], [1430, 500]], [[1650, 300], [1660, 880]]] as [P, P][]) {
      const va = w(a), vb = w(b);
      const len = va.distanceTo(vb);
      for (let d = 0; d < len; d += 7) {
        const p = va.clone().lerp(vb, d / len);
        if (free(p.x, p.z)) spots.push({ x: p.x, z: p.z, s: 0.7 + r() * 0.4 });
      }
    }
    const trunk = new THREE.InstancedMesh(track(new THREE.CylinderGeometry(0.22, 0.3, 2.4, 6)), mat("#8a6a4f"), spots.length);
    const crown = new THREE.InstancedMesh(track(new THREE.IcosahedronGeometry(2, 0)), mat("#ffffff", { flatShading: true }), spots.length);
    const m4 = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const col = new THREE.Color();
    const greens = ["#7fae4f", "#95bf5c", "#6c9b45", "#a9c46a", "#86b35a", "#c7d27a"];
    spots.forEach((s, i) => {
      m4.compose(new THREE.Vector3(s.x, 1.2 * s.s, s.z), q.identity(), new THREE.Vector3(s.s, s.s, s.s));
      trunk.setMatrixAt(i, m4);
      q.setFromEuler(new THREE.Euler(r(), r(), r()));
      m4.compose(new THREE.Vector3(s.x, 3.4 * s.s, s.z), q, new THREE.Vector3(s.s * 1.1, s.s * 1.1, s.s * 1.1));
      crown.setMatrixAt(i, m4);
      crown.setColorAt(i, col.set(greens[Math.floor(r() * greens.length)]));
    });
    for (const im of [trunk, crown]) { im.castShadow = true; im.receiveShadow = true; scene.add(im); }

    // Palms around the Arena plaza and the VIP terraces.
    const palms: THREE.Vector3[] = [];
    for (let i = 0; i < 22; i++) {
      const a = (i / 22) * Math.PI * 2;
      if (Math.sin(a) > 0.55) continue; // keep the Arena front open
      palms.push(w([1290 + Math.cos(a) * 70, 765 + Math.sin(a) * 58]));
    }
    for (const p of [[1185, 700], [1230, 690], [1360, 700], [1410, 720], [1180, 820], [1400, 840], [1200, 860], [1380, 870]] as P[]) palms.push(w(p));
    const pTrunk = new THREE.InstancedMesh(track(new THREE.CylinderGeometry(0.18, 0.28, 6, 6)), mat("#a1825f"), palms.length);
    const pLeaf = new THREE.InstancedMesh(track(new THREE.ConeGeometry(2.6, 1.2, 7)), mat("#5fa84a", { flatShading: true }), palms.length);
    palms.forEach((p, i) => {
      m4.compose(new THREE.Vector3(p.x, 3, p.z), q.identity(), new THREE.Vector3(1, 1, 1));
      pTrunk.setMatrixAt(i, m4);
      q.setFromEuler(new THREE.Euler(Math.PI, i, 0));
      m4.compose(new THREE.Vector3(p.x, 6.2, p.z), q, new THREE.Vector3(1, 1, 1));
      pLeaf.setMatrixAt(i, m4);
    });
    for (const im of [pTrunk, pLeaf]) { im.castShadow = true; scene.add(im); }
  }

  // ------------------------------------------------------------------ crowd
  // Visitors on the paved areas, denser in front of the Central Stage.
  {
    const r = rng(99);
    const people: THREE.Vector3[] = [];
    const ok = (x: number, z: number) =>
      inPoly(x, z, site) && !lawns.some((l) => inPoly(x, z, l)) && !blockers.some((b) => Math.hypot(b.x - x, b.z - z) < b.r * 0.8);
    const xs = site.map((p) => p.x), zs = site.map((p) => p.z);
    let guard = 0;
    while (people.length < 900 && guard++ < 20000) {
      const x = Math.min(...xs) + r() * (Math.max(...xs) - Math.min(...xs));
      const z = Math.min(...zs) + r() * (Math.max(...zs) - Math.min(...zs));
      if (ok(x, z)) people.push(new THREE.Vector3(x, 0, z));
    }
    const stage = w([1545, 395]);
    for (let i = 0; i < 420; i++) {
      const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 20;
      const x = stage.x + Math.cos(a) * d * 1.3, z = stage.z + Math.sin(a) * d;
      if (ok(x, z)) people.push(new THREE.Vector3(x, 0, z));
    }
    const geo = track(new THREE.CapsuleGeometry(0.22, 1.1, 2, 6));
    const crowd = new THREE.InstancedMesh(geo, mat("#ffffff"), people.length);
    const m4 = new THREE.Matrix4();
    const col = new THREE.Color();
    const shirts = ["#ffffff", "#2b2b2b", "#f39ac9", "#5b8def", "#ffd166", "#e86a6a", "#7bc4a0", "#b48ae0", "#f4a261"];
    people.forEach((p, i) => {
      m4.makeTranslation(p.x, 0.78, p.z);
      crowd.setMatrixAt(i, m4);
      crowd.setColorAt(i, col.set(shirts[Math.floor(r() * shirts.length)]));
    });
    crowd.castShadow = true;
    scene.add(crowd);
  }

  // Anchors for places without a model of their own.
  for (const poi of [...PLACES, ...ACTIVATIONS]) if (!anchors.has(poi.id)) anchors.set(poi.id, w(poi.px).setY(5));

  // ----------------------------------------------------------------- lights
  const hemi = new THREE.HemisphereLight(LOOK[look].hemi[0], LOOK[look].hemi[1], LOOK[look].hemi[2]);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(LOOK[look].sun[0], LOOK[look].sun[1]);
  sun.position.set(-160, 150, 70);
  sun.castShadow = true;
  sun.shadow.mapSize.set(4096, 4096);
  const sc = sun.shadow.camera;
  sc.left = -190; sc.right = 190; sc.top = 150; sc.bottom = -150; sc.near = 10; sc.far = 600;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  sun.target.position.set(0, 0, 0);
  scene.add(sun, sun.target);

  // A fine 10 m grid over the site, like a drafting sheet (and the console's hairlines).
  {
    const grid = new THREE.GridHelper(1200, 120, LOOK[look].grid, LOOK[look].grid);
    const gm = grid.material as THREE.LineBasicMaterial;
    gm.transparent = true;
    gm.opacity = LOOK[look].gridOpacity;
    gm.depthWrite = false;
    grid.position.y = 0.08;
    grid.renderOrder = 1;
    keep.add(grid);
    track(grid.geometry);
    track(gm);
    scene.add(grid);
  }

  // Everything except the set-up partner points is re-toned to the look's palette.
  scene.traverse((o) => {
    if (keep.has(o)) return;
    const mesh = o as THREE.Mesh;
    const m = mesh.material;
    if (m) (Array.isArray(m) ? m : [m]).forEach((x) => styleMaterial(x, look));
    const inst = o as THREE.InstancedMesh;
    if (inst.isInstancedMesh && inst.instanceColor) {
      const c = new THREE.Color();
      for (let i = 0; i < inst.count; i++) { inst.getColorAt(i, c); toneColor(c, look); inst.setColorAt(i, c); }
      inst.instanceColor.needsUpdate = true;
    }
  });

  const xs = site.map((p) => p.x), zs = site.map((p) => p.z);
  return {
    scene,
    pickables,
    anchors,
    bounds: { minX: Math.min(...xs) - 10, maxX: Math.max(...xs) + 30, minZ: Math.min(...zs) - 10, maxZ: Math.max(...zs) + 10 },
    standCams,
    visitors,
    update: (t) => animators.forEach((f) => f(t)),
    dispose: () => {
      disposables.forEach((d) => d.dispose());
      scene.traverse((o) => {
        const m = o as THREE.Mesh;
        if (m.isMesh) {
          m.geometry?.dispose();
          const mm = m.material as THREE.Material | THREE.Material[];
          (Array.isArray(mm) ? mm : [mm]).forEach((x) => x.dispose());
        }
      });
    },
  };
}
