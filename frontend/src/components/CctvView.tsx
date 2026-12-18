// Live picture of one stand camera on the NIBIRU Promenade, rendered from the
// 3D model (same scene as the Promenada 3D page), with a CCTV look, a REC clock
// and a box around each person at the stand.
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { VideoOff } from "lucide-react";
import type { Partner } from "../data/types";
import { buildPromenade } from "../lib/promenadeScene";

interface Props {
  partners: Partner[];
  camera: { poiId: string; name: string; live: boolean };
  className?: string;
  /** Lighter rendering for a grid of feeds: fewer pixels and frames, no shadows, paused when off screen. */
  lite?: boolean;
}

export function CctvView({ partners, camera, className, lite }: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const boxesRef = useRef<HTMLDivElement>(null);
  const clockRef = useRef<HTMLSpanElement>(null);
  const countRef = useRef<HTMLSpanElement>(null);
  const camRef = useRef(camera);
  camRef.current = camera;
  const partnersRef = useRef(partners);
  partnersRef.current = partners;

  useEffect(() => {
    const host = hostRef.current!;
    const W = () => host.clientWidth || 640;
    const H = () => host.clientHeight || 360;
    const renderer = new THREE.WebGLRenderer({ antialias: !lite, powerPreference: "low-power" });
    renderer.setPixelRatio(lite ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(W(), H());
    renderer.shadowMap.enabled = !lite;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.domElement.style.display = "block";
    // Out of the layout flow, so the picture never pushes its box bigger (which would resize it again).
    Object.assign(renderer.domElement.style, { position: "absolute", top: "0", left: "0" });
    host.prepend(renderer.domElement);

    const built = buildPromenade((id) => {
      const p = partnersRef.current.find((x) => x.id === id);
      return p ? { name: p.name, color: p.color } : undefined;
    });
    const cam = new THREE.PerspectiveCamera(64, W() / H(), 0.3, 600);
    const boxes: HTMLDivElement[] = [];
    for (let i = 0; i < 16; i++) {
      const b = document.createElement("div");
      b.className = "pm-cctv-box";
      b.innerHTML = "<span>person</span>";
      boxesRef.current?.appendChild(b);
      boxes.push(b);
    }

    const tmp = new THREE.Vector3();
    const clock = new THREE.Timer();
    let raf = 0;
    // Draw only while on screen, at a CCTV-like frame rate.
    let onScreen = true, last = -1;
    const io = new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; });
    io.observe(host);
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const t = clock.update().getElapsed();
      // Grid feeds draw ~10 frames a second, a single big feed ~24 (still reads as CCTV), and nothing off screen.
      if (!onScreen || t - last < (lite ? 0.1 : 1 / 24)) return;
      last = t;
      const c = camRef.current;
      const spot = built.standCams.get(c.poiId);
      if (clockRef.current) {
        clockRef.current.textContent = `06.08.2026 21:${String(40 + (Math.floor(t / 60) % 20)).padStart(2, "0")}:${String(Math.floor(t) % 60).padStart(2, "0")}`;
      }
      if (!spot || !c.live) {
        boxes.forEach((b) => (b.style.display = "none"));
        return;
      }
      built.update(t);
      const w = W(), h = H();
      cam.position.copy(spot.pos);
      const fwd = new THREE.Vector3().subVectors(spot.look, spot.pos).setY(0).normalize();
      tmp.set(-fwd.z, 0, fwd.x).multiplyScalar(Math.sin(t * 0.25) * 0.8).add(spot.look);
      cam.lookAt(tmp);
      cam.aspect = w / h;
      cam.updateProjectionMatrix();
      renderer.render(built.scene, cam);

      let n = 0;
      for (const p of built.visitors.get(c.poiId) ?? []) {
        if (n >= boxes.length) break;
        const foot = tmp.set(p.x, 0, p.z).project(cam);
        if (foot.z > 1 || Math.abs(foot.x) > 1.05 || Math.abs(foot.y) > 1.05) continue;
        const fx = ((foot.x + 1) / 2) * w, fy = ((1 - foot.y) / 2) * h;
        const head = tmp.set(p.x, 1.75, p.z).project(cam);
        const hy = ((1 - head.y) / 2) * h;
        const bh = Math.max(8, fy - hy), bw = bh * 0.45;
        Object.assign(boxes[n++].style, { display: "block", left: `${fx - bw / 2}px`, top: `${hy}px`, width: `${bw}px`, height: `${bh}px` });
      }
      for (let i = n; i < boxes.length; i++) boxes[i].style.display = "none";
      if (countRef.current) countRef.current.textContent = `${n} ${n === 1 ? "person" : "people"} at the stand`;
    };
    loop();

    const ro = new ResizeObserver(() => renderer.setSize(W(), H()));
    ro.observe(host);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      io.disconnect();
      built.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      boxes.forEach((b) => b.remove());
    };
  }, []);

  return (
    <div ref={hostRef} className={className} style={{ position: "relative", overflow: "hidden" }} role="img" aria-label={`Camera feed: ${camera.name}`}>
      <div className={lite ? "pm-cctv pm-cctv-lite" : "pm-cctv"} style={{ inset: 0, borderRadius: "inherit", boxShadow: "none" }}>
        <div ref={boxesRef} className="pm-cctv-boxes" aria-hidden="true" />
        {!camera.live && (
          <div className="pm-cctv-off">
            <VideoOff className="h-6 w-6" />
            <span>No signal. Camera offline.</span>
          </div>
        )}
        <div className="pm-cctv-top" style={{ right: 8 }}>
          <span className="pm-cctv-name">{camera.name}</span>
          <span className="pm-cctv-rec">
            {camera.live ? <><i /> REC</> : "OFFLINE"} <span ref={clockRef} />
          </span>
        </div>
        <div className="pm-cctv-bottom">{camera.live && <span ref={countRef} />}</div>
      </div>
    </div>
  );
}
