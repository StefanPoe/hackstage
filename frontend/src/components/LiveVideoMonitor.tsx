import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { Link } from "react-router-dom";
import {
  Camera,
  Check,
  Crop,
  ExternalLink,
  Pause,
  Pencil,
  Play,
  RotateCcw,
  Scan,
  Sparkles,
  Square,
  Video,
  X,
} from "lucide-react";
import {
  DEFAULT_STAND_PERIMETER,
  type AllowedMinDwellSec,
  type MediaSource,
  type PerimeterPoint,
  type TrackedPersonOverlay,
} from "../types/contracts";

export interface LiveVideoMonitorProps {
  source: MediaSource;
  mode: "webcam" | "archive";
  brandId?: string;
  brandName?: string;
  latestEvidence?: string | null;
  onDetection?: () => void;
  onSourceUpdated?: (updated: MediaSource) => void;
  showCvHubLink?: boolean;
}

interface LogoBoxOverlay {
  bbox?: [number, number, number, number];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  frame_width?: number;
  frame_height?: number;
  label?: string;
  kind?: string;
  confidence?: number;
}

type TrackedPersonWithOptionalExtras = TrackedPersonOverlay & {
  feet_x?: number;
  feet_y?: number;
  state?: string;
};

interface AnalyzeFrameResponse {
  boxes?: LogoBoxOverlay[];
  tracked_people?: TrackedPersonWithOptionalExtras[];
  detections?: Array<{
    brand_id?: string;
    brand_name?: string;
    kind?: string;
    confidence?: number;
  }>;
  in_perimeter_count?: number;
  counted_attendees?: number;
}

interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

const DWELL_OPTIONS: AllowedMinDwellSec[] = [5, 15, 30];
const HANDLE_HIT_RADIUS_NORM = 0.03;

function clonePerimeter(points?: PerimeterPoint[]): PerimeterPoint[] {
  if (Array.isArray(points) && points.length >= 3) {
    return points.map(([x, y]) => [clamp01(x), clamp01(y)]);
  }
  return DEFAULT_STAND_PERIMETER.map(([x, y]) => [x, y]);
}

function normalizeMinDwell(value?: number): AllowedMinDwellSec {
  if (value === 5 || value === 15 || value === 30) {
    return value;
  }
  return 15;
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return Math.min(1, Math.max(0, v));
}

function getRenderedVideoRect(
  containerW: number,
  containerH: number,
  videoW: number,
  videoH: number,
): Rect {
  if (containerW <= 0 || containerH <= 0) {
    return { x: 0, y: 0, w: 0, h: 0 };
  }
  if (videoW <= 0 || videoH <= 0) {
    return { x: 0, y: 0, w: containerW, h: containerH };
  }
  const containerAspect = containerW / containerH;
  const videoAspect = videoW / videoH;
  if (videoAspect > containerAspect) {
    const w = containerW;
    const h = containerW / videoAspect;
    return { x: 0, y: (containerH - h) / 2, w, h };
  }
  const h = containerH;
  const w = containerH * videoAspect;
  return { x: (containerW - w) / 2, y: 0, w, h };
}

function drawLabelTag(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  textColor = "#F8F8F8",
  bgColor = "rgba(48, 48, 51, 0.90)",
) {
  ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
  const padX = 6;
  const boxH = 18;
  const tw = ctx.measureText(text).width + padX * 2;
  const clampedX = Math.max(2, Math.min(x, Math.max(2, maxWidth - tw - 2)));
  const clampedY = Math.max(boxH + 2, y);
  ctx.fillStyle = bgColor;
  ctx.fillRect(clampedX, clampedY - boxH, tw, boxH);
  ctx.fillStyle = textColor;
  ctx.fillText(text, clampedX + padX, clampedY - 5);
}

export function LiveVideoMonitor({
  source,
  mode,
  brandId,
  brandName,
  latestEvidence,
  onDetection,
  onSourceUpdated,
  showCvHubLink = false,
}: LiveVideoMonitorProps) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const captureRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const inFlightRef = useRef(false);
  const lastVideoTimeRef = useRef<number | null>(null);
  const frameCounterRef = useRef<number>(0);
  const draggingCornerRef = useRef<number | null>(null);

  const [live, setLive] = useState(false);
  const [archivePlaying, setArchivePlaying] = useState(mode === "archive");
  const [cvScanEnabled, setCvScanEnabled] = useState(true);
  const [perimeterEnabled, setPerimeterEnabled] = useState(mode === "archive");
  const isPerimeterActive = mode === "archive" || perimeterEnabled;
  const isPerimeterActiveRef = useRef(isPerimeterActive);
  isPerimeterActiveRef.current = isPerimeterActive;

  const [perimeter, setPerimeter] = useState<PerimeterPoint[]>(() =>
    clonePerimeter(source.perimeter),
  );
  const [editingPerimeter, setEditingPerimeter] = useState(false);
  const [drawingNewPolygon, setDrawingNewPolygon] = useState(false);
  const [draftPoints, setDraftPoints] = useState<PerimeterPoint[]>([]);
  const [hoveredCorner, setHoveredCorner] = useState<number | null>(null);
  const [savingPerimeter, setSavingPerimeter] = useState(false);
  const [minDwell, setMinDwell] = useState<AllowedMinDwellSec>(() =>
    normalizeMinDwell(source.min_dwell_sec),
  );
  const [savingDwell, setSavingDwell] = useState(false);

  const [logoBoxes, setLogoBoxes] = useState<LogoBoxOverlay[]>([]);
  const [trackedPeople, setTrackedPeople] = useState<TrackedPersonWithOptionalExtras[]>([]);
  const [inPerimeterCount, setInPerimeterCount] = useState(0);
  const [countedAttendees, setCountedAttendees] = useState(0);
  const [lastHit, setLastHit] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });
  const [videoDims, setVideoDims] = useState({ width: 0, height: 0 });

  const isSourceActive = source.state === "live";

  // Clear overlays and counts whenever the camera is turned OFF in Active Sources
  useEffect(() => {
    if (!isSourceActive) {
      setLogoBoxes([]);
      setTrackedPeople([]);
      setInPerimeterCount(0);
      setCountedAttendees(0);
    }
  }, [isSourceActive]);

  // Ensure archive mode always keeps perimeter active
  useEffect(() => {
    if (mode === "archive") {
      setPerimeterEnabled(true);
    }
  }, [mode]);

  // Sync perimeter & dwell from parent source updates when not editing
  useEffect(() => {
    if (!editingPerimeter) {
      setPerimeter(clonePerimeter(source.perimeter));
    }
  }, [source.id, source.perimeter, editingPerimeter]);

  useEffect(() => {
    setMinDwell(normalizeMinDwell(source.min_dwell_sec));
  }, [source.id, source.min_dwell_sec]);

  // Reset transient overlays if source changes
  useEffect(() => {
    setLogoBoxes([]);
    setTrackedPeople([]);
    setInPerimeterCount(0);
    setCountedAttendees(0);
    setLastHit(null);
    setErrorMsg(null);
    lastVideoTimeRef.current = null;
  }, [source.id]);

  // Keep canvas synchronized with video container via ResizeObserver
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      setStageSize({ width: rect.width, height: rect.height });
    };

    updateSize();
    const observer = new ResizeObserver(updateSize);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const syncVideoDimensions = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.videoWidth > 0 && v.videoHeight > 0) {
      setVideoDims({ width: v.videoWidth, height: v.videoHeight });
    }
  }, []);

  // Stop webcam helper
  const stopWebcam = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current && mode === "webcam") {
      videoRef.current.srcObject = null;
    }
    setLive(false);
    setLogoBoxes([]);
    setTrackedPeople([]);
    setInPerimeterCount(0);
    setCountedAttendees(0);
  }, [mode]);

  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const startWebcam = useCallback(async () => {
    setErrorMsg(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
        syncVideoDimensions();
      }
      setLive(true);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Could not access browser camera");
    }
  }, [syncVideoDimensions]);

  const toggleArchivePlay = useCallback(async () => {
    const video = videoRef.current;
    if (!video) return;
    setErrorMsg(null);
    if (video.paused) {
      try {
        await video.play();
        setArchivePlaying(true);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Unable to play archive video");
      }
    } else {
      video.pause();
      setArchivePlaying(false);
    }
  }, []);

  // Frame capture & /api/cv/analyze-frame loop
  const analyzeCurrentFrame = useCallback(async () => {
    if (!isSourceActive) return;
    const video = videoRef.current;
    if (!video || video.readyState < 2 || inFlightRef.current) return;
    if (mode === "archive" && video.paused) return;

    const rawW = video.videoWidth || 640;
    const rawH = video.videoHeight || 360;
    if (rawW <= 0 || rawH <= 0) return;

    inFlightRef.current = true;
    try {
      // Detect archive video loop and reset backend person tracks
      if (mode === "archive") {
        const curTime = video.currentTime;
        if (lastVideoTimeRef.current !== null && curTime < lastVideoTimeRef.current - 1.0) {
          lastVideoTimeRef.current = curTime;
          setLogoBoxes([]);
          setTrackedPeople([]);
          setInPerimeterCount(0);
          setCountedAttendees(0);
          try {
            await fetch(`/api/cv/sources/${encodeURIComponent(source.id)}/reset-tracks`, {
              method: "POST",
            });
          } catch {
            // Continue scanning even if reset call fails transiently
          }
        } else {
          lastVideoTimeRef.current = curTime;
        }
      }

      const scale = rawW > 480 ? 480 / rawW : 1;
      const capW = Math.max(1, Math.round(rawW * scale));
      const capH = Math.max(1, Math.round(rawH * scale));

      const cap = captureRef.current ?? document.createElement("canvas");
      captureRef.current = cap;
      cap.width = capW;
      cap.height = capH;

      const ctx = cap.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, capW, capH);

      const blob = await new Promise<Blob | null>((resolve) => {
        try {
          cap.toBlob((b) => resolve(b), "image/jpeg", 0.7);
        } catch {
          resolve(null);
        }
      });
      if (!blob) return;

      const runLogos = frameCounterRef.current % 5 === 0;
      frameCounterRef.current += 1;

      const form = new FormData();
      form.append("file", blob, "frame.jpg");
      form.append("source_id", source.id);
      form.append("source_name", source.name);
      form.append("detect_logos", runLogos ? "true" : "false");
      form.append("frame_interval_sec", runLogos ? "0.5" : "0.1");
      form.append("perimeter_enabled", isPerimeterActiveRef.current ? "true" : "false");
      if (brandId) {
        form.append("brand_id", brandId);
      }

      const res = await fetch("/api/cv/analyze-frame", {
        method: "POST",
        body: form,
      });
      if (!res.ok) {
        setErrorMsg(`Scan error (${res.status})`);
        return;
      }

      const json = (await res.json()) as AnalyzeFrameResponse;
      const people = Array.isArray(json.tracked_people) ? json.tracked_people : [];
      const rawBoxes = Array.isArray(json.boxes) ? json.boxes : [];
      const filteredLogos =
        people.length > 0
          ? rawBoxes.filter((b) => b.kind !== "person" && b.kind !== "stand_people")
          : rawBoxes;

      if (runLogos) {
        setLogoBoxes(filteredLogos);
      }
      setTrackedPeople(people);
      setErrorMsg(null);

      const inPerim =
        typeof json.in_perimeter_count === "number"
          ? json.in_perimeter_count
          : people.filter((p) => p.in_perimeter).length;
      const counted =
        typeof json.counted_attendees === "number"
          ? json.counted_attendees
          : people.filter((p) => p.counted).length;
      setInPerimeterCount(inPerim);
      setCountedAttendees(counted);

      const detections = Array.isArray(json.detections) ? json.detections : [];
      const matchedHits = brandId
        ? detections.filter((d) => d.brand_id === brandId)
        : detections;
      const logoHit = matchedHits.find((d) => d.kind !== "stand_people") ?? matchedHits[0];

      if (logoHit) {
        const label = logoHit.brand_name ?? brandName ?? "Logo";
        const conf = Math.round((logoHit.confidence ?? 0.8) * 100);
        const timeStr = new Date().toLocaleTimeString([], { hour12: false });
        setLastHit(`${label} · ${conf}% @ ${timeStr}`);
      }

      if (matchedHits.length > 0 || people.some((p) => p.just_counted)) {
        onDetection?.();
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Frame scan failed");
    } finally {
      inFlightRef.current = false;
    }
  }, [brandId, brandName, isSourceActive, mode, onDetection, source.id, source.name]);

  const isScanningActive =
    isSourceActive &&
    cvScanEnabled &&
    (mode === "webcam" ? live : archivePlaying && Boolean(source.url));

  const scanIntervalMs = 100;

  useEffect(() => {
    if (!isScanningActive) return;
    const id = window.setInterval(() => {
      void analyzeCurrentFrame();
    }, scanIntervalMs);
    return () => window.clearInterval(id);
  }, [isScanningActive, analyzeCurrentFrame, scanIntervalMs]);

  // Draw synchronized overlay (Stand Perimeter + Logo boxes + Tracked people)
  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    const { width: cssW, height: cssH } = stageSize;
    if (cssW <= 0 || cssH <= 0) return;

    const dpr = window.devicePixelRatio || 1;
    const targetW = Math.round(cssW * dpr);
    const targetH = Math.round(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);

    const rect = getRenderedVideoRect(cssW, cssH, videoDims.width, videoDims.height);
    if (rect.w <= 0 || rect.h <= 0) return;

    // (a) Stand Perimeter polygon
    if (
      isPerimeterActive &&
      perimeter.length >= 3 &&
      !(editingPerimeter && drawingNewPolygon && draftPoints.length > 0)
    ) {
      const pts = perimeter.map(([nx, ny]) => ({
        x: rect.x + nx * rect.w,
        y: rect.y + ny * rect.h,
      }));

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i].x, pts[i].y);
      }
      ctx.closePath();
      ctx.fillStyle = "rgba(245, 160, 0, 0.14)";
      ctx.fill();

      ctx.setLineDash([]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#F5A000";
      ctx.stroke();
      ctx.restore();

      // Top-left perimeter label
      const minX = Math.min(...pts.map((p) => p.x));
      const minY = Math.min(...pts.map((p) => p.y));
      drawLabelTag(
        ctx,
        `Stand perimeter (>=${minDwell}s)`,
        minX,
        minY - 4,
        cssW,
        "#F8F8F8",
        "rgba(48, 48, 51, 0.90)",
      );

      // Draggable white circular vertex handles when editing
      if (editingPerimeter && !drawingNewPolygon) {
        ctx.save();
        ctx.setLineDash([]);
        pts.forEach((pt, idx) => {
          const active = hoveredCorner === idx || draggingCornerRef.current === idx;
          ctx.beginPath();
          ctx.arc(pt.x, pt.y, active ? 7 : 6, 0, Math.PI * 2);
          ctx.fillStyle = "#F8F8F8";
          ctx.fill();
          ctx.strokeStyle = "#F5A000";
          ctx.lineWidth = 2;
          ctx.stroke();
        });
        ctx.restore();
      }
    }

    // (a2) Live draft polygon polyline + vertex dots when drawing new polygon
    if (isPerimeterActive && editingPerimeter && drawingNewPolygon && draftPoints.length > 0) {
      const dPts = draftPoints.map(([nx, ny]) => ({
        x: rect.x + nx * rect.w,
        y: rect.y + ny * rect.h,
      }));

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(dPts[0].x, dPts[0].y);
      for (let i = 1; i < dPts.length; i += 1) {
        ctx.lineTo(dPts[i].x, dPts[i].y);
      }
      ctx.setLineDash([]);
      ctx.lineWidth = 2;
      ctx.strokeStyle = "#FFE0A3";
      ctx.stroke();

      if (dPts.length >= 3) {
        ctx.beginPath();
        ctx.moveTo(dPts[dPts.length - 1].x, dPts[dPts.length - 1].y);
        ctx.lineTo(dPts[0].x, dPts[0].y);
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = "rgba(255, 224, 163, 0.65)";
        ctx.stroke();
      }

      ctx.setLineDash([]);
      for (const pt of dPts) {
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 6, 0, Math.PI * 2);
        ctx.fillStyle = "#F8F8F8";
        ctx.fill();
        ctx.strokeStyle = "#F5A000";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }

    // (b1) Logo boxes (Golden Yellow #FFBE32)
    for (const b of logoBoxes) {
      let x: number;
      let y: number;
      let w: number;
      let h: number;

      if (Array.isArray(b.bbox) && b.bbox.length === 4) {
        x = rect.x + b.bbox[0] * rect.w;
        y = rect.y + b.bbox[1] * rect.h;
        w = b.bbox[2] * rect.w;
        h = b.bbox[3] * rect.h;
      } else if (
        typeof b.x === "number" &&
        typeof b.y === "number" &&
        typeof b.w === "number" &&
        typeof b.h === "number"
      ) {
        const sx = b.frame_width ? rect.w / b.frame_width : 1;
        const sy = b.frame_height ? rect.h / b.frame_height : 1;
        x = rect.x + b.x * sx;
        y = rect.y + b.y * sy;
        w = b.w * sx;
        h = b.h * sy;
      } else {
        continue;
      }

      ctx.save();
      ctx.setLineDash([]);
      ctx.strokeStyle = "#FFBE32";
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);
      ctx.restore();

      const text = `${b.label ?? b.kind ?? "Logo"}${
        typeof b.confidence === "number" ? ` ${Math.round(b.confidence * 100)}%` : ""
      }`;
      drawLabelTag(ctx, text, x, y, cssW, "#F8F8F8");
    }

    // (b2) Tracked people boxes (ZoneCanvasEditor parity)
    for (const person of trackedPeople) {
      const [nx, ny, nw, nh] = person.bbox;
      const x = rect.x + nx * rect.w;
      const y = rect.y + ny * rect.h;
      const w = nw * rect.w;
      const h = nh * rect.h;

      const feetNx = typeof person.feet_x === "number" ? person.feet_x : nx + nw * 0.5;
      const feetNy = typeof person.feet_y === "number" ? person.feet_y : ny + nh;
      const feetX = rect.x + feetNx * rect.w;
      const feetY = rect.y + feetNy * rect.h;

      const personState =
        person.state === "qualified" || person.state === "counting" || person.state === "outside"
          ? person.state
          : person.counted
            ? "qualified"
            : person.in_perimeter
              ? "counting"
              : "outside";

      const color = !isPerimeterActive
        ? "#B8B8BE"
        : personState === "qualified"
          ? "#22C98B"
          : personState === "counting"
            ? "#FF874D"
            : "#B8B8BE";

      const dwellRounded = Math.round(person.dwell_sec);
      const targetDwell = Math.round(person.min_dwell_sec || minDwell);
      const badgeText = !isPerimeterActive
        ? `#${person.track_id}`
        : personState === "qualified"
          ? `#${person.track_id} ${dwellRounded}s ✓`
          : personState === "counting"
            ? `#${person.track_id} ${dwellRounded}s / ${targetDwell}s`
            : `#${person.track_id}`;

      ctx.save();
      ctx.setLineDash([]);
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);

      // Crisp filled feet dot at ground footpoint
      ctx.beginPath();
      ctx.arc(feetX, feetY, 5, 0, Math.PI * 2);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.strokeStyle = "#222222";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();

      // Sharp solid-colored top badge
      drawLabelTag(ctx, badgeText, x, y, cssW, "#222222", color);
    }
  }, [
    stageSize,
    videoDims,
    isPerimeterActive,
    perimeter,
    minDwell,
    editingPerimeter,
    drawingNewPolygon,
    draftPoints,
    hoveredCorner,
    logoBoxes,
    trackedPeople,
  ]);

  // Pointer interaction helpers for dragging perimeter corners
  const getPointerInfo = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      const canvas = overlayRef.current;
      if (!canvas) return null;
      const bounds = canvas.getBoundingClientRect();
      const px = e.clientX - bounds.left;
      const py = e.clientY - bounds.top;
      const rect = getRenderedVideoRect(
        bounds.width,
        bounds.height,
        videoDims.width,
        videoDims.height,
      );
      if (rect.w <= 0 || rect.h <= 0) return null;
      return {
        px,
        py,
        rect,
        nx: clamp01((px - rect.x) / rect.w),
        ny: clamp01((py - rect.y) / rect.h),
      };
    },
    [videoDims],
  );

  const findNearestCorner = useCallback(
    (nx: number, ny: number): number | null => {
      let bestIdx: number | null = null;
      let bestDist = HANDLE_HIT_RADIUS_NORM;
      for (let i = 0; i < perimeter.length; i += 1) {
        const dist = Math.hypot(nx - perimeter[i][0], ny - perimeter[i][1]);
        if (dist <= bestDist) {
          bestDist = dist;
          bestIdx = i;
        }
      }
      return bestIdx;
    },
    [perimeter],
  );

  // Persist perimeter polygon
  const persistPerimeter = useCallback(
    async (pointsToSave: PerimeterPoint[]) => {
      setSavingPerimeter(true);
      setErrorMsg(null);
      try {
        const res = await fetch(
          `/api/cv/sources/${encodeURIComponent(source.id)}/perimeter`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ perimeter: pointsToSave }),
          },
        );
        if (!res.ok) {
          setErrorMsg(`Failed to save perimeter (${res.status})`);
          return;
        }
        const data = (await res.json().catch(() => null)) as MediaSource | null;
        const updated: MediaSource =
          data && typeof data.id === "string"
            ? data
            : { ...source, perimeter: pointsToSave, min_dwell_sec: minDwell };
        setEditingPerimeter(false);
        setDrawingNewPolygon(false);
        setDraftPoints([]);
        setHoveredCorner(null);
        onSourceUpdated?.(updated);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to save perimeter");
      } finally {
        setSavingPerimeter(false);
      }
    },
    [minDwell, onSourceUpdated, source],
  );

  const handleSavePerimeter = useCallback(async () => {
    await persistPerimeter(perimeter);
  }, [perimeter, persistPerimeter]);

  const handleFinishDraftPolygon = useCallback(async () => {
    if (draftPoints.length < 3) return;
    const finalized = draftPoints.map(([x, y]): PerimeterPoint => [clamp01(x), clamp01(y)]);
    setPerimeter(finalized);
    setDrawingNewPolygon(false);
    setDraftPoints([]);
    await persistPerimeter(finalized);
  }, [draftPoints, persistPerimeter]);

  const handleCanvasPointerDown = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      if (!editingPerimeter) return;
      const info = getPointerInfo(e);
      if (!info) return;

      if (drawingNewPolygon) {
        e.preventDefault();
        const nextPoints: PerimeterPoint[] = [...draftPoints, [info.nx, info.ny]];
        if (nextPoints.length >= 4) {
          const closed = nextPoints.slice(0, 4);
          setPerimeter(closed);
          setDrawingNewPolygon(false);
          setDraftPoints([]);
          void persistPerimeter(closed);
        } else {
          setDraftPoints(nextPoints);
        }
        return;
      }

      const idx = findNearestCorner(info.nx, info.ny);
      if (idx === null) return;
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      draggingCornerRef.current = idx;
      setHoveredCorner(idx);
    },
    [
      draftPoints,
      drawingNewPolygon,
      editingPerimeter,
      findNearestCorner,
      getPointerInfo,
      persistPerimeter,
    ],
  );

  const handleCanvasPointerMove = useCallback(
    (e: ReactPointerEvent<HTMLCanvasElement>) => {
      if (!editingPerimeter) return;
      const info = getPointerInfo(e);
      if (!info) return;

      if (drawingNewPolygon) {
        setHoveredCorner(null);
        return;
      }

      const dragIdx = draggingCornerRef.current;
      if (dragIdx !== null) {
        e.preventDefault();
        setPerimeter((prev) =>
          prev.map((pt, i) => (i === dragIdx ? [info.nx, info.ny] : pt)),
        );
        return;
      }

      const near = findNearestCorner(info.nx, info.ny);
      setHoveredCorner(near);
    },
    [drawingNewPolygon, editingPerimeter, findNearestCorner, getPointerInfo],
  );

  const handleCanvasPointerUp = useCallback((e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (draggingCornerRef.current !== null) {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
      draggingCornerRef.current = null;
    }
  }, []);

  // Persist min_dwell_sec immediately
  const handleSelectMinDwell = useCallback(
    async (val: AllowedMinDwellSec) => {
      setMinDwell(val);
      setSavingDwell(true);
      setErrorMsg(null);
      try {
        const res = await fetch(
          `/api/cv/sources/${encodeURIComponent(source.id)}/perimeter`,
          {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ min_dwell_sec: val }),
          },
        );
        if (!res.ok) {
          setErrorMsg(`Failed to update dwell threshold (${res.status})`);
          return;
        }
        const data = (await res.json().catch(() => null)) as MediaSource | null;
        const updated: MediaSource =
          data && typeof data.id === "string"
            ? data
            : { ...source, min_dwell_sec: val, perimeter };
        onSourceUpdated?.(updated);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Failed to save dwell threshold");
      } finally {
        setSavingDwell(false);
      }
    },
    [onSourceUpdated, perimeter, source],
  );

  const handleTogglePerimeter = useCallback(() => {
    if (mode !== "webcam") return;
    const next = !perimeterEnabled;
    setPerimeterEnabled(next);
    if (!next) {
      setEditingPerimeter(false);
      setDrawingNewPolygon(false);
      setDraftPoints([]);
      setHoveredCorner(null);
      draggingCornerRef.current = null;
      setInPerimeterCount(0);
      setCountedAttendees(0);
    } else {
      void fetch(`/api/cv/sources/${encodeURIComponent(source.id)}/reset-tracks`, {
        method: "POST",
      }).catch(() => {
        // Ignore transient reset errors
      });
    }
  }, [mode, perimeterEnabled, source.id]);

  const handleToggleDrawPolygon = useCallback(() => {
    draggingCornerRef.current = null;
    setHoveredCorner(null);
    setDraftPoints([]);
    setDrawingNewPolygon((prev) => !prev);
  }, []);

  const handleAutoDetectStand = useCallback(() => {
    const box = logoBoxes.find(
      (b) =>
        (Array.isArray(b.bbox) && b.bbox.length === 4) ||
        (typeof b.x === "number" &&
          typeof b.y === "number" &&
          typeof b.w === "number" &&
          typeof b.h === "number"),
    );
    if (!box) {
      setErrorMsg("No brand logo detected in current frame");
      return;
    }

    let x1 = 0;
    let y1 = 0;
    let bw = 0;
    let bh = 0;

    if (Array.isArray(box.bbox) && box.bbox.length === 4) {
      [x1, y1, bw, bh] = box.bbox;
    } else if (
      typeof box.x === "number" &&
      typeof box.y === "number" &&
      typeof box.w === "number" &&
      typeof box.h === "number"
    ) {
      const fw = box.frame_width || videoDims.width || 640;
      const fh = box.frame_height || videoDims.height || 360;
      x1 = box.x / fw;
      y1 = box.y / fh;
      bw = box.w / fw;
      bh = box.h / fh;
    }

    const y2 = y1 + bh;
    const cx = clamp01(x1 + bw * 0.5);
    const top_y = Math.min(0.88, Math.max(y2 + 0.02, y1 + bh * 1.15));
    const depth = Math.min(0.38, Math.max(0.16, bh * 2.2));
    const bot_y = clamp01(top_y + depth);
    const top_half_w = Math.min(0.42, Math.max(0.10, bw * 0.75));
    const bot_half_w = Math.min(0.48, top_half_w * 1.35);

    const trapezoid: PerimeterPoint[] = [
      [clamp01(cx - top_half_w), clamp01(top_y)],
      [clamp01(cx + top_half_w), clamp01(top_y)],
      [clamp01(cx + bot_half_w), bot_y],
      [clamp01(cx - bot_half_w), bot_y],
    ];

    setErrorMsg(null);
    setDrawingNewPolygon(false);
    setDraftPoints([]);
    setHoveredCorner(null);
    draggingCornerRef.current = null;
    setPerimeter(trapezoid);
  }, [logoBoxes, videoDims.height, videoDims.width]);

  const handleResetPerimeter = useCallback(() => {
    setDrawingNewPolygon(false);
    setDraftPoints([]);
    setPerimeter(clonePerimeter(DEFAULT_STAND_PERIMETER));
  }, []);

  const handleCancelEditPerimeter = useCallback(() => {
    setPerimeter(clonePerimeter(source.perimeter));
    setEditingPerimeter(false);
    setDrawingNewPolygon(false);
    setDraftPoints([]);
    setHoveredCorner(null);
    draggingCornerRef.current = null;
  }, [source.perimeter]);

  const isFeedLive = mode === "webcam" ? live : archivePlaying && Boolean(source.url);
  const canvasCursor = editingPerimeter
    ? drawingNewPolygon
      ? "cursor-crosshair"
      : draggingCornerRef.current !== null
        ? "cursor-grabbing"
        : hoveredCorner !== null
          ? "cursor-grab"
          : "cursor-crosshair"
    : "pointer-events-none";

  return (
    <div className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
      {/* Monitor Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#3D3D41] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${
              !isSourceActive
                ? "bg-[#FF5757]"
                : isFeedLive
                  ? "bg-[#22C98B]"
                  : "bg-[#B8B8BE]"
            }`}
          />
          <span className="truncate text-xs font-medium text-[#F8F8F8]">{source.name}</span>
          <span
            className={`font-mono text-[11px] tabular-nums ${
              !isSourceActive ? "text-[#FF5757]" : "text-[#B8B8BE]"
            }`}
          >
            {!isSourceActive
              ? "Camera OFF · CV paused"
              : mode === "webcam"
                ? live
                  ? "Live cam"
                  : "Webcam"
                : archivePlaying
                  ? "Archive live"
                  : "Paused"}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === "webcam" ? (
            <button
              type="button"
              onClick={() => (live ? stopWebcam() : void startWebcam())}
              className={`${
                live
                  ? "border border-white/[0.08] bg-[#303033] text-[#F8F8F8] hover:bg-[#4A4A4F]"
                  : "border border-[#F5A000] bg-[#F5A000] font-bold text-[#222222] hover:bg-[#FFC247]"
              } inline-flex cursor-pointer items-center gap-2 rounded-none px-3 py-1 font-mono text-[11px] font-medium transition-colors duration-150`}
            >
              {live ? (
                <>
                  <Square className="h-3 w-3" strokeWidth={1.5} /> Stop
                </>
              ) : (
                <>
                  <Camera className="h-3 w-3" strokeWidth={1.5} /> Start Live Cam
                </>
              )}
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={() => void toggleArchivePlay()}
                disabled={!source.url}
                className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-2.5 py-1 font-mono text-[11px] font-medium text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F] disabled:opacity-50"
              >
                {archivePlaying ? (
                  <>
                    <Pause className="h-3 w-3" strokeWidth={1.5} /> Pause
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3" strokeWidth={1.5} /> Play
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setCvScanEnabled((v) => !v)}
                className={`inline-flex cursor-pointer items-center gap-2 rounded-none border px-2.5 py-1 font-mono text-[11px] transition-colors duration-150 ${
                  cvScanEnabled
                    ? "border-[#F5A000] bg-[#F5A000] font-bold text-[#222222] hover:bg-[#FFC247]"
                    : "border-white/[0.08] bg-[#303033] font-medium text-[#B8B8BE] hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
                }`}
              >
                <Scan className="h-3 w-3" strokeWidth={1.5} />
                Live CV Scan {cvScanEnabled ? "On" : "Off"}
              </button>
            </>
          )}

          {showCvHubLink && (
            <Link
              to="/cv"
              className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-2.5 py-1 font-mono text-[11px] text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
            >
              CV Hub <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
            </Link>
          )}
        </div>
      </div>

      {/* Video + Synchronized Overlay Stage */}
      <div
        ref={stageRef}
        className="relative aspect-video w-full select-none bg-[#3D3D41]"
      >
        {mode === "webcam" ? (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              onLoadedMetadata={syncVideoDimensions}
              onResize={syncVideoDimensions}
              className={`h-full w-full object-contain ${live ? "block" : "hidden"}`}
            />
            {!live && (
              <div className="relative flex h-full w-full items-center justify-center">
                {latestEvidence ? (
                  <>
                    <img
                      src={latestEvidence}
                      alt="Latest frame"
                      className="h-full w-full object-cover opacity-55"
                    />
                    <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#222222]/55 p-4 text-center">
                      <span className="font-mono text-[11px] text-[#F8F8F8]">
                        Last snapshot · Click Start Live Cam for real-time feed
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-col items-center gap-2 p-4 text-center">
                    <Camera className="h-6 w-6 text-[#B8B8BE]" strokeWidth={1.5} />
                    <span className="text-xs text-[#B8B8BE]">
                      Click <span className="text-[#F8F8F8]">Start Live Cam</span> to monitor{" "}
                      {brandName ?? source.name} live
                    </span>
                  </div>
                )}
              </div>
            )}
          </>
        ) : source.url ? (
          <video
            ref={videoRef}
            src={source.url}
            autoPlay
            loop
            muted
            playsInline
            crossOrigin="anonymous"
            onLoadedMetadata={syncVideoDimensions}
            onResize={syncVideoDimensions}
            onPlay={() => setArchivePlaying(true)}
            onPause={() => setArchivePlaying(false)}
            className="h-full w-full object-contain"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center">
            <Video className="h-6 w-6 text-[#B8B8BE]" strokeWidth={1.5} />
            <span className="font-mono text-[11px] text-[#B8B8BE]">
              No playable archive video URL configured
            </span>
          </div>
        )}

        <canvas
          ref={overlayRef}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onPointerCancel={handleCanvasPointerUp}
          className={`absolute inset-0 h-full w-full ${
            editingPerimeter ? "touch-none" : ""
          } ${canvasCursor}`}
        />
      </div>

      {/* Control Bar: Perimeter Toggle + Min Dwell + Edit Perimeter */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#303033] px-3 py-2">
        <div className="flex flex-wrap items-center gap-2">
          {mode === "webcam" && (
            <button
              type="button"
              onClick={handleTogglePerimeter}
              className={`inline-flex cursor-pointer items-center gap-2 rounded-none border px-2.5 py-1 font-mono text-[11px] transition-colors duration-150 ${
                isPerimeterActive
                  ? "border-[#F5A000] bg-[#F5A000] font-bold text-[#222222] hover:bg-[#FFC247]"
                  : "border-white/[0.08] bg-[#3D3D41] font-medium text-[#B8B8BE] hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
              }`}
            >
              <Crop className="h-3 w-3" strokeWidth={1.5} />
              {isPerimeterActive ? "Perimeter: ON" : "Perimeter: OFF"}
            </button>
          )}

          {isPerimeterActive ? (
            <>
              <span className="font-mono text-[11px] text-[#B8B8BE]">
                Min time for count
              </span>
              <div className="inline-flex border border-white/[0.08] bg-[#3D3D41]">
                {DWELL_OPTIONS.map((val) => {
                  const active = minDwell === val;
                  return (
                    <button
                      key={val}
                      type="button"
                      disabled={savingDwell}
                      onClick={() => void handleSelectMinDwell(val)}
                      className={`cursor-pointer rounded-none border-r border-white/[0.08] px-2.5 py-1 font-mono text-[11px] tabular-nums transition-colors duration-150 last:border-r-0 ${
                        active
                          ? "bg-[#F5A000] font-bold text-[#222222]"
                          : "bg-[#3D3D41] text-[#B8B8BE] hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
                      }`}
                    >
                      {val}s
                    </button>
                  );
                })}
              </div>
            </>
          ) : (
            <span className="font-mono text-[11px] text-[#B8B8BE]">
              Stand perimeter disabled
            </span>
          )}
        </div>

        {isPerimeterActive && (
          <div className="flex flex-wrap items-center gap-2">
            {editingPerimeter ? (
              <>
                <button
                  type="button"
                  disabled={savingPerimeter}
                  onClick={handleToggleDrawPolygon}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-none border px-2.5 py-1 font-mono text-[11px] transition-colors duration-150 disabled:opacity-50 ${
                    drawingNewPolygon
                      ? "border-[#F5A000] bg-[#F5A000] font-bold text-[#222222] hover:bg-[#FFC247]"
                      : "border-white/[0.08] bg-[#3D3D41] font-medium text-[#F8F8F8] hover:bg-[#4A4A4F]"
                  }`}
                >
                  <Pencil className="h-3 w-3" strokeWidth={1.5} />
                  {drawingNewPolygon ? `Drawing (${draftPoints.length}/4)` : "Draw new polygon"}
                </button>
                {drawingNewPolygon && draftPoints.length >= 3 && (
                  <button
                    type="button"
                    disabled={savingPerimeter}
                    onClick={() => void handleFinishDraftPolygon()}
                    className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#22C98B] bg-[#22C98B] px-2.5 py-1 font-mono text-[11px] font-bold text-[#222222] transition-colors duration-150 hover:bg-[#22C98B]/90 disabled:opacity-50"
                  >
                    <Check className="h-3 w-3" strokeWidth={1.5} />
                    Finish
                  </button>
                )}
                <button
                  type="button"
                  disabled={savingPerimeter || logoBoxes.length === 0}
                  onClick={handleAutoDetectStand}
                  title={
                    logoBoxes.length === 0
                      ? "Wait for a brand logo detection in the current frame"
                      : "Project stand trapezoid beneath detected brand banner"
                  }
                  className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-2.5 py-1 font-mono text-[11px] text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F] disabled:opacity-50"
                >
                  <Sparkles className="h-3 w-3 text-[#FFE0A3]" strokeWidth={1.5} /> Auto-detect stand
                </button>
                <button
                  type="button"
                  disabled={savingPerimeter}
                  onClick={() => void handleSavePerimeter()}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-2.5 py-1 font-mono text-[11px] font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:opacity-50"
                >
                  <Check className="h-3 w-3" strokeWidth={1.5} />
                  {savingPerimeter ? "Saving..." : "Save perimeter"}
                </button>
                <button
                  type="button"
                  disabled={savingPerimeter}
                  onClick={handleResetPerimeter}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-2.5 py-1 font-mono text-[11px] text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
                >
                  <RotateCcw className="h-3 w-3" strokeWidth={1.5} /> Reset
                </button>
                <button
                  type="button"
                  disabled={savingPerimeter}
                  onClick={handleCancelEditPerimeter}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-2 py-1 font-mono text-[11px] text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
                >
                  <X className="h-3 w-3" strokeWidth={1.5} /> Cancel
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setEditingPerimeter(true)}
                className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-2.5 py-1 font-mono text-[11px] font-medium text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
              >
                <Crop className="h-3 w-3 text-[#B8B8BE]" strokeWidth={1.5} /> Edit perimeter
              </button>
            )}
          </div>
        )}
      </div>

      {/* Telemetry Footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.08] bg-[#3D3D41] px-3 py-2 font-mono text-[11px]">
        <div className="flex flex-wrap items-center gap-4 tabular-nums">
          {isPerimeterActive ? (
            <>
              <span className="text-[#B8B8BE]">
                In perimeter:{" "}
                <span className="font-medium text-[#F8F8F8]">{inPerimeterCount}</span>
              </span>
              <span className="text-[#B8B8BE]">
                Counted attendees:{" "}
                <span
                  className={`font-medium ${
                    countedAttendees > 0 ? "text-[#22C98B]" : "text-[#F8F8F8]"
                  }`}
                >
                  {countedAttendees}
                </span>{" "}
                <span className="text-[#B8B8BE]">(min {minDwell}s)</span>
              </span>
            </>
          ) : (
            <>
              <span className="text-[#B8B8BE]">
                People in frame:{" "}
                <span className="font-medium text-[#F8F8F8]">{trackedPeople.length}</span>
              </span>
              <span className="text-[#B8B8BE]">Perimeter: Off</span>
            </>
          )}
        </div>

        <div className="min-w-0 truncate tabular-nums">
          {errorMsg ? (
            <span className="text-[#FF5757]">{errorMsg}</span>
          ) : lastHit ? (
            <span className="text-[#FFBE32]">Last logo hit: {lastHit}</span>
          ) : editingPerimeter ? (
            <span className="text-[#B8B8BE]">
              {drawingNewPolygon
                ? `Click ${4 - draftPoints.length} more point${4 - draftPoints.length === 1 ? "" : "s"} on video to close & save`
                : "Drag corner handles, draw 4 points, or auto-detect stand"}
            </span>
          ) : (
            <span className="text-[#B8B8BE]">
              {isScanningActive
                ? mode === "archive"
                  ? "Scanning 550ms frames"
                  : "Scanning 1.0s frames"
                : "Standby"}
            </span>
          )}
        </div>
      </div>
    </div>
  );
}
