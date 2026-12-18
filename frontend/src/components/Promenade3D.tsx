// Navigable 3D view of the NIBIRU Promenade.
// Drag to turn, right-drag (or two fingers) to pan, wheel to zoom.
import { useEffect, useRef } from "react";
import { Maximize2, Minimize2, VideoOff, X } from "lucide-react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { CSS2DObject, CSS2DRenderer } from "three/examples/jsm/renderers/CSS2DRenderer.js";
import { ACTIVATIONS, ALL_POIS, STAGE_POIS, STAND_CAMERAS, toWorld, type PoiKind, type PromCam } from "../data/promenade";
import type { Partner } from "../data/types";
import { LOGOS } from "../data/logos";
import { buildPromenade, type Look } from "../lib/promenadeScene";

interface Props {
  partners: Partner[];
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  // CCTV cameras: shown as icons when showCameras is on; drag to move, click to pick.
  cams: PromCam[] | null; // null: use the default cameras (one per stand and stage)
  onCamsChange: (c: PromCam[]) => void;
  showCameras: boolean;
  placing: boolean; // the next click on the map adds a camera there
  selectedCam: string | null;
  onSelectCam: (id: string | null) => void;
  visible: Record<PoiKind, boolean>;
  focus: { id: string; n: number } | null; // fly to this POI when n changes
  resetN: number;
  // CCTV picture-in-picture: the stand camera of this partner pitch.
  camera: { poiId: string; name: string; live: boolean; camId?: string } | null;
  cameraExpanded: boolean;
  onCameraClose: () => void;
  onCameraToggleSize: () => void;
  className?: string;
  look?: Look; // "night" in the dark theme
}

const HOME_POS = new THREE.Vector3(-20, 190, 175);
const HOME_TARGET = new THREE.Vector3(0, 0, 8);

export function Promenade3D({
  partners, selectedId, onSelect, cams, onCamsChange, showCameras, placing, selectedCam, onSelectCam, visible, focus, resetN, camera, cameraExpanded, onCameraClose, onCameraToggleSize, className, look = "day",
}: Props) {
  const overlayRef = useRef<HTMLDivElement>(null);
  const boxesRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const countRef = useRef<HTMLSpanElement>(null);
  const camRef = useRef({ camera, expanded: cameraExpanded });
  camRef.current = { camera, expanded: cameraExpanded };
  const hostRef = useRef<HTMLDivElement>(null);
  // The scene is still, so it is only drawn again when something changes (props, input, resize).
  const needsRender = useRef(true);
  needsRender.current = true;
  const api = useRef<{
    flyTo: (id: string) => void;
    reset: () => void;
    select: (id: string | null) => void;
    syncCams: (list: PromCam[]) => void;
    setCamView: (show: boolean, sel: string | null) => void;
    labels: Map<string, { obj: CSS2DObject; el: HTMLElement; kind: PoiKind }>;
  } | null>(null);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const partnersRef = useRef(partners);
  partnersRef.current = partners;
  const camsRef = useRef(cams);
  camsRef.current = cams;
  const onCamsChangeRef = useRef(onCamsChange);
  onCamsChangeRef.current = onCamsChange;
  const onSelectCamRef = useRef(onSelectCam);
  onSelectCamRef.current = onSelectCam;
  const placingRef = useRef(placing);
  placingRef.current = placing;
  const camViewRef = useRef({ showCameras, selectedCam });
  camViewRef.current = { showCameras, selectedCam };

  useEffect(() => {
    const host = hostRef.current!;
    const width = () => host.clientWidth || 800;
    const height = () => host.clientHeight || 600;

    const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width(), height(), false);
    Object.assign(renderer.domElement.style, { width: "100%", height: "100%" });
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.style.display = "block";
    renderer.domElement.style.touchAction = "none";
    host.appendChild(renderer.domElement);

    const labelRenderer = new CSS2DRenderer();
    labelRenderer.setSize(width(), height());
    Object.assign(labelRenderer.domElement.style, { position: "absolute", inset: "0", pointerEvents: "none" });
    host.appendChild(labelRenderer.domElement);

    const brand = (id: string) => partnersRef.current.find((p) => p.id === id);
    const built = buildPromenade((id) => {
      const p = brand(id);
      return p ? { name: p.name, color: p.color } : undefined;
    }, look, { cameraMeshes: false });
    renderer.toneMappingExposure = look === "night" ? 1.25 : 1.0;
    const { scene, pickables, anchors, standCams, visitors } = built;
    const cctv = new THREE.PerspectiveCamera(64, 16 / 9, 0.3, 600);
    const boxPool: HTMLDivElement[] = [];
    for (let i = 0; i < 16; i++) {
      const b = document.createElement("div");
      b.className = "pm-cctv-box";
      b.innerHTML = "<span>person</span>";
      boxesRef.current?.appendChild(b);
      boxPool.push(b);
    }

    const camera = new THREE.PerspectiveCamera(45, width() / height(), 0.3, 2000);
    camera.position.copy(HOME_POS);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(HOME_TARGET);
    controls.enableDamping = false; // no glide after a drag: the view stays still
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.47;
    controls.minDistance = 8;
    controls.maxDistance = 420;
    controls.screenSpacePanning = false;
    controls.update();

    // Selection ring.
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(3.2, 4.2, 48),
      new THREE.MeshBasicMaterial({ color: look === "night" ? "#ffffff" : "#171717", transparent: true, opacity: 0.7, side: THREE.DoubleSide, depthWrite: false }),
    );
    ring.rotation.x = -Math.PI / 2;
    ring.visible = false;
    scene.add(ring);

    // Labels: the map's letters (purple for places, pink for partners).
    const labels = new Map<string, { obj: CSS2DObject; el: HTMLElement; kind: PoiKind }>();
    for (const poi of ALL_POIS) {
      const el = document.createElement("button");
      el.type = "button";
      el.className = `pm-label pm-${poi.kind === "partner" ? "partner" : "place"}`;
      const p = poi.partnerId ? brand(poi.partnerId) : undefined;
      const dot = document.createElement("span");
      dot.className = "pm-dot";
      dot.textContent = poi.code;
      const name = document.createElement("span");
      name.className = "pm-name";
      name.textContent = poi.kind === "partner" ? p?.name ?? poi.name : poi.name;
      if (p) name.style.setProperty("--pm-brand", "#e5007d");
      const logo = poi.kind === "partner" && poi.partnerId ? LOGOS[poi.partnerId] : undefined;
      if (logo) {
        const img = document.createElement("img");
        img.src = logo.src;
        img.alt = "";
        img.draggable = false;
        if (logo.onDark && p) { img.style.background = p.color; img.style.borderRadius = "4px"; img.style.padding = "1px 4px"; }
        name.prepend(img);
      }
      el.append(dot, name);
      el.setAttribute("aria-label", `${poi.code}: ${poi.name}`);
      el.addEventListener("pointerdown", (e) => e.stopPropagation());
      el.addEventListener("click", (e) => {
        e.stopPropagation();
        onSelectRef.current(poi.id);
      });
      const obj = new CSS2DObject(el);
      obj.position.copy(anchors.get(poi.id) ?? new THREE.Vector3());
      scene.add(obj);
      labels.set(poi.id, { obj, el, kind: poi.kind });
    }

    // ------------------------------------------------------------ CCTV cameras
    // Drawn here (not in the scene builder) so they can be moved, added and re-pointed.
    const camGroup = new THREE.Group();
    scene.add(camGroup);
    const poleGeo = new THREE.CylinderGeometry(0.09, 0.12, 1, 6);
    const headGeo = new THREE.BoxGeometry(0.35, 0.3, 0.6);
    const poleMat = new THREE.MeshStandardMaterial({ color: look === "night" ? "#4a4a52" : "#8c877f", roughness: 0.6, metalness: 0.3 });
    const headMat = new THREE.MeshStandardMaterial({ color: look === "night" ? "#d8d6d2" : "#1f1f22", roughness: 0.5 });
    const lineMat = new THREE.LineDashedMaterial({ color: "#e5007d", dashSize: 0.9, gapSize: 0.6, transparent: true, opacity: 0.85, depthWrite: false });
    const CAM_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16.75 12h3.63a1 1 0 0 1 .7 1.7l-2.13 2.13"/><path d="M3 4h12.5a1 1 0 0 1 .93 1.37l-1.86 4.66A1.5 1.5 0 0 1 13.17 11H4a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1z"/><path d="M7 11v3a2 2 0 0 1-2 2H3"/><path d="M3 21v-9"/></svg>';
    type CamObj = { pole: THREE.Mesh; head: THREE.Mesh; line: THREE.Line; obj: CSS2DObject; el: HTMLButtonElement };
    const camObjs = new Map<string, CamObj>();
    const isStage = (id: string) => STAGE_POIS.includes(id);
    const lookOf = (c: PromCam) => {
      if (!isStage(c.target)) {
        const def = standCams.get(c.target);
        if (def) return def.look.clone();
      }
      const a = anchors.get(c.target);
      if (!a) return new THREE.Vector3(c.x, 0, c.z);
      return new THREE.Vector3(a.x, isStage(c.target) ? 4 : 0.9, a.z);
    };
    let showCams = camViewRef.current.showCameras;
    let selCam = camViewRef.current.selectedCam;
    let drag: { id: string; moved: boolean; sx: number; sy: number } | null = null;
    const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const groundAt = (cx: number, cy: number) => {
      const r = renderer.domElement.getBoundingClientRect();
      const ndc = new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1);
      camRay.setFromCamera(ndc, camera);
      const p = new THREE.Vector3();
      return camRay.ray.intersectPlane(groundPlane, p) ? p : null;
    };
    const camRay = new THREE.Raycaster();
    const onDragMove = (e: PointerEvent) => {
      if (!drag) return;
      if (Math.hypot(e.clientX - drag.sx, e.clientY - drag.sy) > 4) drag.moved = true;
      if (!drag.moved) return;
      const p = groundAt(e.clientX, e.clientY);
      if (!p) return;
      const id = drag.id;
      const list = (camsRef.current ?? []).map((c) => (c.id === id ? { ...c, x: p.x, z: p.z } : c));
      camsRef.current = list;
      const c = list.find((x) => x.id === id);
      if (c) placeCam(c);
      needsRender.current = true;
    };
    const onDragUp = () => {
      window.removeEventListener("pointermove", onDragMove);
      window.removeEventListener("pointerup", onDragUp);
      controls.enabled = true;
      if (!drag) return;
      if (drag.moved) onCamsChangeRef.current(camsRef.current ?? []);
      else onSelectCamRef.current(drag.id);
      drag = null;
    };
    const placeCam = (c: PromCam) => {
      let o = camObjs.get(c.id);
      if (!o) {
        const pole = new THREE.Mesh(poleGeo, poleMat);
        const head = new THREE.Mesh(headGeo, headMat);
        pole.castShadow = head.castShadow = true;
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]), lineMat);
        line.renderOrder = 3;
        const el = document.createElement("button");
        el.type = "button";
        el.className = "pm-cam";
        el.innerHTML = CAM_SVG;
        const id = c.id;
        el.addEventListener("pointerdown", (e) => {
          e.stopPropagation();
          e.preventDefault();
          drag = { id, moved: false, sx: e.clientX, sy: e.clientY };
          controls.enabled = false;
          window.addEventListener("pointermove", onDragMove);
          window.addEventListener("pointerup", onDragUp);
        });
        el.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onSelectCamRef.current(id); } });
        const obj = new CSS2DObject(el);
        camGroup.add(pole, head, line, obj);
        o = { pole, head, line, obj, el };
        camObjs.set(c.id, o);
      }
      const lk = lookOf(c);
      o.pole.scale.y = c.h;
      o.pole.position.set(c.x, c.h / 2, c.z);
      o.head.position.set(c.x, c.h + 0.1, c.z);
      o.head.lookAt(lk);
      const pos = o.line.geometry.getAttribute("position") as THREE.BufferAttribute;
      pos.setXYZ(0, c.x, c.h, c.z);
      pos.setXYZ(1, lk.x, lk.y, lk.z);
      pos.needsUpdate = true;
      o.line.geometry.computeBoundingSphere();
      o.line.computeLineDistances();
      o.obj.position.set(c.x, c.h + 1.3, c.z);
      o.obj.visible = showCams;
      o.line.visible = showCams;
      o.el.classList.toggle("is-selected", selCam === c.id);
      o.el.setAttribute("aria-label", `${c.name}. Drag to move it.`);
      o.el.title = c.name;
    };
    const syncCams = (list: PromCam[]) => {
      const ids = new Set(list.map((c) => c.id));
      for (const [id, o] of camObjs) {
        if (ids.has(id)) continue;
        camGroup.remove(o.pole, o.head, o.line, o.obj);
        o.line.geometry.dispose();
        o.el.remove();
        camObjs.delete(id);
      }
      list.forEach(placeCam);
    };
    const setCamView = (show: boolean, sel: string | null) => {
      showCams = show;
      selCam = sel;
      syncCams(camsRef.current ?? []);
    };
    // Default cameras: one per partner stand (where the scene put it) and one per stage screen.
    if (!camsRef.current) {
      const defaults: PromCam[] = [];
      for (const a of ACTIVATIONS) {
        const s = standCams.get(a.id);
        if (!s) continue;
        const name = STAND_CAMERAS.find((c) => c.poiId === a.id)?.name ?? a.name;
        defaults.push({ id: `cam-${a.id}`, name, target: a.id, x: s.pos.x, z: s.pos.z, h: s.pos.y });
      }
      const centre = new THREE.Vector3(toWorld([1280, 560]).x, 0, toWorld([1280, 560]).z);
      STAGE_POIS.forEach((id, i) => {
        const a = anchors.get(id);
        const poi = ALL_POIS.find((p) => p.id === id);
        if (!a || !poi) return;
        const dir = centre.clone().sub(new THREE.Vector3(a.x, 0, a.z));
        if (dir.length() < 5) dir.set(0, 0, 1);
        dir.normalize();
        const d = id.startsWith("loc") ? 34 : 16;
        defaults.push({ id: `cam-stage-${id}`, name: `STAGE-${String(i + 1).padStart(2, "0")} · ${poi.name.toUpperCase()}`, target: id, x: a.x + dir.x * d, z: a.z + dir.z * d, h: 7 });
      });
      camsRef.current = defaults;
      queueMicrotask(() => onCamsChangeRef.current(defaults));
    }
    syncCams(camsRef.current ?? []);

    // ------------------------------------------------------------ camera moves
    let tween: { p0: THREE.Vector3; p1: THREE.Vector3; t0: THREE.Vector3; t1: THREE.Vector3; start: number; dur: number } | null = null;
    // No animations: camera moves (focus, reset) jump straight to the new view.
    const startTween = (p1: THREE.Vector3, t1: THREE.Vector3, dur = 0) => {
      tween = { p0: camera.position.clone(), p1, t0: controls.target.clone(), t1, start: performance.now(), dur };
    };


    const flyTo = (id: string) => {
      const a = anchors.get(id);
      if (!a) return;
      const ground = new THREE.Vector3(a.x, Math.min(a.y * 0.4, 8), a.z);
      // Look at the spot from the middle of the park, so edge spots are not hidden by the trees.
      const centre = new THREE.Vector3(toWorld([1280, 560]).x, 0, toWorld([1280, 560]).z);
      const dir = centre.sub(new THREE.Vector3(a.x, 0, a.z));
      if (dir.length() < 20) dir.set(0.5, 0, 1);
      dir.normalize();
      const far = a.y > 15 ? 2.2 : 1;
      const d = 34 * far;
      startTween(new THREE.Vector3(a.x + dir.x * d, 20 * far + a.y * 0.4, a.z + dir.z * d), ground);
    };
    const reset = () => {
      startTween(HOME_POS.clone(), HOME_TARGET.clone());
    };
    const select = (id: string | null) => {
      const a = id ? anchors.get(id) : null;
      ring.visible = !!a;
      if (a) ring.position.set(a.x, 0.25, a.z);
      labels.forEach((l, key) => l.el.classList.toggle("is-selected", key === id));
    };
    api.current = { flyTo, reset, select, syncCams, setCamView, labels };

    // ------------------------------------------------------------- input
    const ray = new THREE.Raycaster();
    let down: { x: number; y: number; btn: number } | null = null;
    let dragging = false;
    const onDown = (e: PointerEvent) => {
      host.focus({ preventScroll: true });
      down = { x: e.clientX, y: e.clientY, btn: e.button };
      dragging = false;
    };
    const onMove = (e: PointerEvent) => {
      if (!down) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 5) dragging = true;
    };
    const onUp = (e: PointerEvent) => {
      if (down && !dragging && down.btn === 0 && placingRef.current) {
        // Add a camera where the map was clicked, watching the nearest stand or stage.
        const p = groundAt(e.clientX, e.clientY);
        down = null;
        if (!p) return;
        let best = "", bd = Infinity;
        for (const id of [...ACTIVATIONS.map((a) => a.id), ...STAGE_POIS]) {
          const a = anchors.get(id);
          if (!a) continue;
          const d = Math.hypot(a.x - p.x, a.z - p.z);
          if (d < bd) { bd = d; best = id; }
        }
        const list = camsRef.current ?? [];
        let n = list.length + 1;
        while (list.some((c) => c.name.startsWith(`CAM-${String(n).padStart(2, "0")} `))) n++;
        const c: PromCam = { id: `cam-new-${Date.now()}`, name: `CAM-${String(n).padStart(2, "0")} · NEW`, target: best, x: p.x, z: p.z, h: 5.2 };
        camsRef.current = [...list, c];
        placeCam(c);
        onCamsChangeRef.current(camsRef.current);
        onSelectCamRef.current(c.id);
        return;
      }
      if (down && !dragging && down.btn === 0) {
        const r = renderer.domElement.getBoundingClientRect();
        const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
        ray.setFromCamera(ndc, camera);
        const hit = ray.intersectObjects(pickables, false)[0];
        onSelectRef.current((hit?.object.userData.poiId as string) ?? null);
      }
      down = null;
    };
    renderer.domElement.addEventListener("pointerdown", onDown);
    renderer.domElement.addEventListener("pointermove", onMove);
    renderer.domElement.addEventListener("pointerup", onUp);

    // ------------------------------------------------------------- loop
    const clock = new THREE.Timer();
    let raf = 0;
    // The model is shown still: rides, sea, flags and people are placed once and never move.
    built.update(0);
    const invalidate = () => { needsRender.current = true; };
    controls.addEventListener("change", invalidate);
    for (const ev of ["pointerdown", "pointermove", "pointerup", "wheel"]) host.addEventListener(ev, invalidate, { passive: true });
    let lastSec = -1;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = clock.update().getElapsed();
      // The CCTV clock ticks once a second without redrawing the scene.
      if (Math.floor(t) !== lastSec) {
        lastSec = Math.floor(t);
        if (clockRef.current) clockRef.current.textContent = `06.08.2026 21:${String(40 + Math.floor(t / 60) % 20).padStart(2, "0")}:${String(lastSec % 60).padStart(2, "0")}`;
      }
      if (!tween && !needsRender.current) return;
      needsRender.current = false;
      if (tween) {
        const k = tween.dur > 0 ? Math.min(1, (performance.now() - tween.start) / tween.dur) : 1;
        const e = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
        camera.position.lerpVectors(tween.p0, tween.p1, e);
        controls.target.lerpVectors(tween.t0, tween.t1, e);
        if (k >= 1) tween = null;
      }
      controls.update();
      renderer.render(scene, camera);
      labelRenderer.render(scene, camera);
      drawCctv();
    };

    // Picture-in-picture: render the selected stand's CCTV camera into the
    // bottom-right corner of the same canvas, and draw person boxes over it.
    const tmp = new THREE.Vector3();
    const drawCctv = () => {
      const ov = overlayRef.current;
      if (!ov) return;
      const { camera: cam, expanded } = camRef.current;
      const list = camsRef.current ?? [];
      const pc = cam ? (cam.camId ? list.find((c) => c.id === cam.camId) : undefined) ?? list.find((c) => c.target === cam.poiId) : undefined;
      const spot = pc ? { pos: new THREE.Vector3(pc.x, pc.h, pc.z), look: lookOf(pc) } : undefined;
      if (!cam || !spot || !pc) {
        ov.style.display = "none";
        return;
      }
      const sz = renderer.getSize(new THREE.Vector2());
      const W = sz.x, H = sz.y;
      const iw = Math.round(Math.min(W - 24, Math.max(300, W * (expanded ? 0.66 : 0.42))));
      const ih = Math.round((iw * 9) / 16);
      const ix = W - iw - 12;
      Object.assign(ov.style, { display: "block", left: `${ix}px`, top: `${H - ih - 12}px`, width: `${iw}px`, height: `${ih}px` });
      if (!cam.live) {
        boxPool.forEach((b) => (b.style.display = "none"));
        return;
      }
      cctv.position.copy(spot.pos);
      cctv.lookAt(spot.look);
      cctv.aspect = iw / ih;
      cctv.updateProjectionMatrix();
      const ringWas = ring.visible;
      ring.visible = false;
      const camsWere = camGroup.visible;
      camGroup.visible = false;
      renderer.setScissorTest(true);
      renderer.setViewport(ix, 12, iw, ih);
      renderer.setScissor(ix, 12, iw, ih);
      renderer.render(scene, cctv);
      renderer.setScissorTest(false);
      renderer.setViewport(0, 0, W, H);
      ring.visible = ringWas;
      camGroup.visible = camsWere;

      // Person boxes for the visitors at this stand.
      const people = visitors.get(pc.target) ?? [];
      let n = 0;
      for (const p of people) {
        if (n >= boxPool.length) break;
        const foot = tmp.set(p.x, 0, p.z).project(cctv);
        if (foot.z > 1 || Math.abs(foot.x) > 1.05 || Math.abs(foot.y) > 1.05) continue;
        const fx = ((foot.x + 1) / 2) * iw, fy = ((1 - foot.y) / 2) * ih;
        const head = tmp.set(p.x, 1.75, p.z).project(cctv);
        const hy = ((1 - head.y) / 2) * ih;
        const h = Math.max(8, fy - hy);
        const wBox = h * 0.45;
        const b = boxPool[n++];
        Object.assign(b.style, { display: "block", left: `${fx - wBox / 2}px`, top: `${hy}px`, width: `${wBox}px`, height: `${h}px` });
      }
      for (let i = n; i < boxPool.length; i++) boxPool[i].style.display = "none";
      if (countRef.current) countRef.current.textContent = isStage(pc.target) ? "Watching the stage screen" : `${n} ${n === 1 ? "person" : "people"} at the stand`;
    };
    loop();

    // While the box is changing size (e.g. the sidebar sliding), the picture is just stretched;
    // the real resize happens once it settles, so the GPU buffers aren't rebuilt every frame.
    let roTimer = 0;
    const ro = new ResizeObserver(() => {
      window.clearTimeout(roTimer);
      roTimer = window.setTimeout(resize, 140);
    });
    const resize = () => {
      needsRender.current = true;
      camera.aspect = width() / height();
      camera.updateProjectionMatrix();
      renderer.setSize(width(), height(), false);
      labelRenderer.setSize(width(), height());
    };
    ro.observe(host);

    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(roTimer);
      ro.disconnect();
      controls.removeEventListener("change", invalidate);
      for (const ev of ["pointerdown", "pointermove", "pointerup", "wheel"]) host.removeEventListener(ev, invalidate);
      renderer.domElement.removeEventListener("pointerdown", onDown);
      renderer.domElement.removeEventListener("pointermove", onMove);
      renderer.domElement.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointermove", onDragMove);
      window.removeEventListener("pointerup", onDragUp);
      camObjs.forEach((o) => { o.line.geometry.dispose(); o.el.remove(); });
      poleGeo.dispose(); headGeo.dispose(); poleMat.dispose(); headMat.dispose(); lineMat.dispose();
      controls.dispose();
      built.dispose();
      ring.geometry.dispose();
      (ring.material as THREE.Material).dispose();
      renderer.dispose();
      host.removeChild(renderer.domElement);
      host.removeChild(labelRenderer.domElement);
      api.current = null;
    };
  }, []);

  useEffect(() => { api.current?.select(selectedId); }, [selectedId]);
  useEffect(() => { if (focus) api.current?.flyTo(focus.id); }, [focus]);
  useEffect(() => { if (resetN) api.current?.reset(); }, [resetN]);
  useEffect(() => {
    api.current?.labels.forEach((l) => {
      l.obj.visible = visible[l.kind];
    });
  }, [visible]);
  useEffect(() => { if (cams) api.current?.syncCams(cams); }, [cams]);
  useEffect(() => { api.current?.setCamView(showCameras, selectedCam); }, [showCameras, selectedCam]);

  return (
    <div className={className} style={{ position: "relative", overflow: "hidden" }}>
      <div
        ref={hostRef}
        tabIndex={0}
        role="application"
        aria-label="3D map of the NIBIRU Promenade"
        style={{ position: "absolute", inset: 0, outline: "none", zIndex: 0 }}
      />
      <div ref={overlayRef} className="pm-cctv" style={{ display: "none" }} role="region" aria-label={camera ? `Camera feed: ${camera.name}` : "Camera feed"}>
        <div ref={boxesRef} className="pm-cctv-boxes" aria-hidden="true" />
        {camera && !camera.live && (
          <div className="pm-cctv-off">
            <VideoOff className="h-6 w-6" />
            <span>No signal. Camera offline.</span>
          </div>
        )}
        <div className="pm-cctv-top">
          <span className="pm-cctv-name">{camera?.name}</span>
          <span className="pm-cctv-rec">
            {camera?.live ? <><i /> REC</> : "OFFLINE"} <span ref={clockRef} />
          </span>
        </div>
        <div className="pm-cctv-bottom">
          {camera?.live && <span ref={countRef} />}
        </div>
        <div className="pm-cctv-actions">
          <button type="button" onClick={onCameraToggleSize} aria-label={cameraExpanded ? "Make the camera view smaller" : "Make the camera view bigger"}>
            {cameraExpanded ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
          <button type="button" onClick={onCameraClose} aria-label="Close the camera view">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
