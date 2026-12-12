import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ExternalLink,
  Eye,
  Pause,
  Play,
  Radio,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  Video,
  X,
} from "lucide-react";
import type {
  BrandProgress,
  DetectionEvent,
  DetectionKind,
  MediaSource,
  SourceState,
  SourceType,
} from "../types/contracts";

type InputTab = "cctv" | "simulator";

interface CvStatusResponse {
  module: string;
  ready: boolean;
  sources_count: number;
  active_count: number;
  detection_count: number;
  brands_count: number;
  simulator_running: boolean;
  simulator_ticks?: number;
  engine_mode?: string;
  supported_sources: SourceType[];
}

interface OverlayBox {
  label: string;
  kind: string;
  brand_id?: string | null;
  brand_name?: string | null;
  confidence: number;
  bbox?: [number, number, number, number];
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  frame_width?: number;
  frame_height?: number;
}

interface AnalyzeFrameResponse {
  source_id: string;
  source?: MediaSource;
  boxes: OverlayBox[];
  people_count: number;
  detections: DetectionEvent[];
  evidence_url?: string | null;
  message: string;
}

interface ActionNotice {
  tone: "info" | "success" | "error";
  text: string;
}

const SOURCE_LABELS: Record<SourceType, string> = {
  cctv: "CCTV",
  youtube_live: "YouTube Live",
  social_post: "Social post",
  tiktok: "TikTok",
  tagged_post: "Tagged post",
};

const KIND_LABELS: Record<DetectionKind, string> = {
  logo_screentime: "Logo screentime",
  audio_shoutout: "Audio shoutout",
  stand_people: "Stand crowd",
  social_mention: "Social mention",
};

function formatTime(iso?: string | null): string {
  if (!iso) return "--:--:--";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  return d.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

function formatDetectionValue(kind: DetectionKind, value: number): string {
  switch (kind) {
    case "logo_screentime":
      return `${value.toFixed(1)}s`;
    case "stand_people":
      return `${Math.round(value)} ppl`;
    case "audio_shoutout":
      return `${Math.round(value)} shoutout`;
    case "social_mention":
      return `${Math.round(value)} mention`;
  }
}

function sourceStatePill(state: SourceState): { dot: string; badge: string } {
  switch (state) {
    case "live":
      return {
        dot: "bg-emerald-400",
        badge: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
      };
    case "paused":
      return {
        dot: "bg-zinc-400",
        badge: "border-[#2F2D2A] bg-[#151412] text-zinc-400",
      };
    case "error":
      return {
        dot: "bg-rose-400",
        badge: "border-rose-500/40 bg-rose-500/15 text-rose-300",
      };
    case "idle":
      return {
        dot: "bg-zinc-500",
        badge: "border-[#2F2D2A] bg-[#151412] text-zinc-500",
      };
  }
}

function kindBadgeClass(_kind: DetectionKind): string {
  return "border-[#2F2D2A] bg-[#151412] text-zinc-400";
}

function extractMetaString(
  metadata: Record<string, unknown> | undefined,
  key: string,
): string | null {
  if (!metadata) return null;
  const val = metadata[key];
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

export function ComputerVisionPage() {
  // Core CV + Brand state
  const [status, setStatus] = useState<CvStatusResponse | null>(null);
  const [brands, setBrands] = useState<BrandProgress[]>([]);
  const [sources, setSources] = useState<MediaSource[]>([]);
  const [detections, setDetections] = useState<DetectionEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [wsLive, setWsLive] = useState(false);

  // Navigation & filter state
  const [activeTab, setActiveTab] = useState<InputTab>("cctv");
  const [sourceFilter, setSourceFilter] = useState<SourceType | "all">("all");
  const [kindFilter, setKindFilter] = useState<DetectionKind | "all">("all");
  const [detectionSourceFilter, setDetectionSourceFilter] = useState<string>("all");
  const [lightboxEvent, setLightboxEvent] = useState<DetectionEvent | null>(null);

  // Webcam state & refs
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const analyzingRef = useRef<boolean>(false);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [cameraLabel, setCameraLabel] = useState("Main Stage Webcam");
  const [cameraStandBrandId, setCameraStandBrandId] = useState<string>("");
  const [webcamSourceId, setWebcamSourceId] = useState<string>("src_webcam_live");
  const [overlayBoxes, setOverlayBoxes] = useState<OverlayBox[]>([]);
  const [lastScanStatus, setLastScanStatus] = useState<string>("Camera idle");
  const [lastScanLatencyMs, setLastScanLatencyMs] = useState<number | null>(null);
  const [lastPeopleCount, setLastPeopleCount] = useState<number>(0);

  // CCTV upload form state
  const [cctvFile, setCctvFile] = useState<File | null>(null);
  const [cctvName, setCctvName] = useState("");
  const [cctvCaption, setCctvCaption] = useState("");
  const [cctvUploading, setCctvUploading] = useState(false);
  const [cctvNotice, setCctvNotice] = useState<ActionNotice | null>(null);

  // Simulator controls
  const [simBusy, setSimBusy] = useState(false);
  const [simNotice, setSimNotice] = useState<ActionNotice | null>(null);

  // Source mutations
  const [busySourceId, setBusySourceId] = useState<string | null>(null);

  // Fetch all CV & brand data
  const fetchAll = useCallback(async () => {
    try {
      const [statusRes, sourcesRes, detectionsRes, brandsRes] = await Promise.all([
        fetch("/api/cv/status"),
        fetch("/api/cv/sources"),
        fetch("/api/cv/detections?limit=60"),
        fetch("/api/status/brands"),
      ]);

      if (statusRes.ok) {
        const sData = (await statusRes.json()) as CvStatusResponse;
        setStatus(sData);
      }
      if (sourcesRes.ok) {
        const srcData = (await sourcesRes.json()) as MediaSource[];
        setSources(srcData);
      }
      if (detectionsRes.ok) {
        const detData = (await detectionsRes.json()) as DetectionEvent[];
        setDetections(detData);
      }
      if (brandsRes.ok) {
        const bData = (await brandsRes.json()) as BrandProgress[];
        setBrands(bData);
      }
    } catch {
      // Keep existing UI state if backend is momentarily unreachable
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchAll();
  }, [fetchAll]);

  // Live WebSocket subscription on /ws/events
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);

      ws.onopen = () => {
        if (!disposed) setWsLive(true);
      };

      ws.onmessage = (evt) => {
        if (disposed) return;
        try {
          const msg = JSON.parse(evt.data) as {
            type?: string;
            payload?: Record<string, unknown>;
          };
          if (!msg.type || !msg.payload) return;

          if (msg.type === "cv.detection") {
            const incoming = msg.payload as unknown as DetectionEvent;
            if (!incoming.id) return;
            setDetections((prev) => {
              if (prev.some((d) => d.id === incoming.id)) return prev;
              return [incoming, ...prev].slice(0, 100);
            });
            setStatus((prev) =>
              prev
                ? {
                    ...prev,
                    detection_count: prev.detection_count + 1,
                  }
                : prev,
            );
          } else if (
            msg.type === "cv.source_created" ||
            msg.type === "cv.source_updated"
          ) {
            const updated = msg.payload as unknown as MediaSource;
            if (!updated.id) return;
            setSources((prev) => {
              const idx = prev.findIndex((s) => s.id === updated.id);
              if (idx === -1) return [updated, ...prev];
              const copy = [...prev];
              copy[idx] = updated;
              return copy;
            });
          } else if (msg.type === "cv.source_deleted") {
            const deletedId = msg.payload["source_id"];
            if (typeof deletedId === "string") {
              setSources((prev) => prev.filter((s) => s.id !== deletedId));
              setDetections((prev) =>
                prev.filter((d) => d.source_id !== deletedId),
              );
            }
          } else if (msg.type === "cv.simulator") {
            const running = Boolean(msg.payload["running"]);
            setStatus((prev) =>
              prev ? { ...prev, simulator_running: running } : prev,
            );
          }
        } catch {
          // Ignore malformed payloads
        }
      };

      ws.onclose = () => {
        if (!disposed) {
          setWsLive(false);
          reconnectTimer = window.setTimeout(connect, 3500);
        }
      };

      ws.onerror = () => {
        ws?.close();
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, []);

  // Close lightbox on Escape key
  useEffect(() => {
    if (!lightboxEvent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxEvent(null);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxEvent]);

  // Draw bounding boxes onto the synchronized webcam canvas overlay
  const drawOverlay = useCallback((boxes: OverlayBox[]) => {
    const canvas = overlayCanvasRef.current;
    const video = videoRef.current;
    if (!canvas || !video) return;

    const width = video.videoWidth || video.clientWidth || 640;
    const height = video.videoHeight || video.clientHeight || 360;
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    // Subtle corner frame reticles when camera is live
    ctx.strokeStyle = "rgba(180, 176, 214, 0.35)";
    ctx.lineWidth = 1.5;
    const m = 14;
    const cLen = 18;
    const corners: Array<[number, number, number, number]> = [
      [m, m, 1, 1],
      [width - m, m, -1, 1],
      [m, height - m, 1, -1],
      [width - m, height - m, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + dy * cLen);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + dx * cLen, cy);
      ctx.stroke();
    }

    for (const box of boxes) {
      let x: number;
      let y: number;
      let w: number;
      let h: number;

      if (Array.isArray(box.bbox) && box.bbox.length === 4) {
        const [nx, ny, nw, nh] = box.bbox;
        x = Math.max(2, nx * width);
        y = Math.max(2, ny * height);
        w = Math.max(18, nw * width);
        h = Math.max(18, nh * height);
      } else if (
        typeof box.x === "number" &&
        typeof box.y === "number" &&
        typeof box.w === "number" &&
        typeof box.h === "number"
      ) {
        const sx = box.frame_width ? width / box.frame_width : 1;
        const sy = box.frame_height ? height / box.frame_height : 1;
        x = Math.max(2, box.x * sx);
        y = Math.max(2, box.y * sy);
        w = Math.max(18, box.w * sx);
        h = Math.max(18, box.h * sy);
      } else {
        continue;
      }

      const isLogo =
        box.kind === "logo_screentime" ||
        box.kind === "logo" ||
        box.kind === "text";

      const strokeColor = isLogo ? "#B4B0D6" : "#C9A0C7";
      const fillColor = isLogo
        ? "rgba(114, 110, 151, 0.16)"
        : "rgba(127, 85, 125, 0.16)";
      const badgeBg = isLogo ? "#726E97" : "#7F557D";

      ctx.fillStyle = fillColor;
      ctx.fillRect(x, y, w, h);

      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 2;
      ctx.strokeRect(x, y, w, h);

      // Corner brackets
      const tick = Math.min(14, w * 0.25, h * 0.25);
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x, y + tick);
      ctx.lineTo(x, y);
      ctx.lineTo(x + tick, y);
      ctx.moveTo(x + w - tick, y);
      ctx.lineTo(x + w, y);
      ctx.lineTo(x + w, y + tick);
      ctx.moveTo(x, y + h - tick);
      ctx.lineTo(x, y + h);
      ctx.lineTo(x + tick, y + h);
      ctx.moveTo(x + w - tick, y + h);
      ctx.lineTo(x + w, y + h);
      ctx.lineTo(x + w, y + h - tick);
      ctx.stroke();

      // Label tag
      const pct = Math.round(box.confidence * 100);
      const label = `${box.label} ${pct}%`;
      ctx.font = "600 11px ui-monospace, SFMono-Regular, Menlo, monospace";
      const textWidth = ctx.measureText(label).width;
      const tagH = 18;
      const tagY = Math.max(0, y - tagH);
      ctx.fillStyle = badgeBg;
      ctx.fillRect(x, tagY, textWidth + 12, tagH);
      ctx.fillStyle = "#F4F4F5";
      ctx.fillText(label, x + 6, tagY + 13);
    }
  }, []);

  useEffect(() => {
    if (cameraActive) {
      drawOverlay(overlayBoxes);
    }
  }, [cameraActive, overlayBoxes, drawOverlay]);

  // Capture & analyze a single webcam frame
  const captureAndAnalyzeFrame = useCallback(async () => {
    if (analyzingRef.current) return;
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0) return;

    analyzingRef.current = true;
    const t0 = performance.now();
    try {
      let captureCanvas = captureCanvasRef.current;
      if (!captureCanvas) {
        captureCanvas = document.createElement("canvas");
        captureCanvasRef.current = captureCanvas;
      }
      const targetW = Math.min(video.videoWidth, 640);
      const scale = targetW / video.videoWidth;
      const targetH = Math.max(120, Math.round(video.videoHeight * scale));
      captureCanvas.width = targetW;
      captureCanvas.height = targetH;

      const ctx = captureCanvas.getContext("2d");
      if (!ctx) return;
      ctx.drawImage(video, 0, 0, targetW, targetH);

      const blob = await new Promise<Blob | null>((resolve) =>
        captureCanvas?.toBlob((b) => resolve(b), "image/jpeg", 0.8),
      );
      if (!blob) return;

      const formData = new FormData();
      formData.append("file", blob, "webcam_frame.jpg");
      formData.append("source_id", webcamSourceId);
      formData.append("source_name", cameraLabel.trim() || "Live Webcam CCTV Feed");
      formData.append("frame_interval_sec", "1.5");
      if (cameraStandBrandId) {
        formData.append("brand_id", cameraStandBrandId);
      }

      const res = await fetch("/api/cv/analyze-frame", {
        method: "POST",
        body: formData,
      });
      if (!res.ok) {
        setLastScanStatus(`Frame error (${res.status})`);
        return;
      }

      const data = (await res.json()) as AnalyzeFrameResponse;
      const elapsed = Math.round(performance.now() - t0);
      setLastScanLatencyMs(elapsed);
      setOverlayBoxes(data.boxes ?? []);
      setLastPeopleCount(data.people_count ?? 0);
      setLastScanStatus(data.message || "Frame scanned");
      if (data.source_id && data.source_id !== webcamSourceId) {
        setWebcamSourceId(data.source_id);
      }
      if (data.source) {
        const src = data.source;
        setSources((prev) => {
          const idx = prev.findIndex((s) => s.id === src.id);
          if (idx === -1) return [src, ...prev];
          const copy = [...prev];
          copy[idx] = src;
          return copy;
        });
      }
      if (data.detections && data.detections.length > 0) {
        setDetections((prev) => {
          const existing = new Set(prev.map((d) => d.id));
          const fresh = data.detections.filter((d) => !existing.has(d.id));
          return [...fresh, ...prev].slice(0, 100);
        });
      }
    } catch {
      setLastScanStatus("Backend unreachable during frame scan");
    } finally {
      analyzingRef.current = false;
    }
  }, [cameraLabel, cameraStandBrandId, webcamSourceId]);

  // Stop webcam helper
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    const canvas = overlayCanvasRef.current;
    if (canvas) {
      const ctx = canvas.getContext("2d");
      ctx?.clearRect(0, 0, canvas.width, canvas.height);
    }
    setCameraActive(false);
    setOverlayBoxes([]);
    setLastPeopleCount(0);
    setLastScanStatus("Camera stopped");
  }, []);

  // Start webcam helper
  const startCamera = useCallback(async () => {
    setCameraError(null);
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setCameraError(
        "Browser camera API unavailable. Ensure you are on localhost or HTTPS.",
      );
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: "environment",
          width: { ideal: 960 },
          height: { ideal: 540 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      setLastScanStatus("Camera live — scanning every 1.5s");
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Camera permission denied";
      setCameraError(`Unable to start webcam: ${msg}`);
      setCameraActive(false);
    }
  }, []);

  // Bind MediaStream to <video> when active and schedule 1.5s polling
  useEffect(() => {
    if (!cameraActive) return;
    const video = videoRef.current;
    const stream = streamRef.current;
    if (video && stream && video.srcObject !== stream) {
      video.srcObject = stream;
      void video.play().catch(() => {
        // Autoplay promise handled silently
      });
    }

    const intervalId = window.setInterval(() => {
      void captureAndAnalyzeFrame();
    }, 1500);

    return () => {
      window.clearInterval(intervalId);
    };
  }, [cameraActive, captureAndAnalyzeFrame]);

  // Cleanup camera on unmount
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        for (const track of streamRef.current.getTracks()) {
          track.stop();
        }
        streamRef.current = null;
      }
    };
  }, []);

  // Tab 1: Upload CCTV video/image
  const handleCctvUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!cctvFile) {
      setCctvNotice({ tone: "error", text: "Select an MP4/MOV video or JPG/PNG frame first." });
      return;
    }
    setCctvUploading(true);
    setCctvNotice(null);
    try {
      const fd = new FormData();
      fd.append("file", cctvFile);
      fd.append("source_type", "cctv");
      if (cctvName.trim()) fd.append("name", cctvName.trim());
      if (cctvCaption.trim()) fd.append("caption", cctvCaption.trim());

      const res = await fetch("/api/cv/upload-media", {
        method: "POST",
        body: fd,
      });
      const data = (await res.json()) as {
        message?: string;
        detail?: string;
        detections?: DetectionEvent[];
      };
      if (!res.ok) {
        setCctvNotice({ tone: "error", text: data.detail || "Upload failed" });
      } else {
        setCctvNotice({
          tone: "success",
          text: data.message || "CCTV media uploaded and analyzed.",
        });
        setCctvFile(null);
        setCctvName("");
        setCctvCaption("");
        await fetchAll();
      }
    } catch {
      setCctvNotice({ tone: "error", text: "Network error uploading CCTV file." });
    } finally {
      setCctvUploading(false);
    }
  };

  // Tab 2: Simulator Start / Stop
  const handleToggleSimulator = async () => {
    const running = Boolean(status?.simulator_running);
    setSimBusy(true);
    setSimNotice(null);
    try {
      const endpoint = running ? "/api/cv/simulate/stop" : "/api/cv/simulate/start";
      const res = await fetch(endpoint, { method: "POST" });
      const data = (await res.json()) as {
        simulator_running?: boolean;
        message?: string;
        detail?: string;
      };
      if (!res.ok) {
        setSimNotice({ tone: "error", text: data.detail || "Simulator command failed" });
      } else {
        setSimNotice({
          tone: data.simulator_running ? "success" : "info",
          text: data.message || (running ? "Simulator stopped." : "Simulator started."),
        });
        await fetchAll();
      }
    } catch {
      setSimNotice({ tone: "error", text: "Network error toggling simulator." });
    } finally {
      setSimBusy(false);
    }
  };

  // Source actions (toggle state / delete)
  const handleToggleSourceState = async (src: MediaSource) => {
    const nextState: SourceState = src.state === "live" ? "paused" : "live";
    setBusySourceId(src.id);
    try {
      const res = await fetch(`/api/cv/sources/${encodeURIComponent(src.id)}/state`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ state: nextState }),
      });
      if (res.ok) {
        const updated = (await res.json()) as MediaSource;
        setSources((prev) =>
          prev.map((item) => (item.id === updated.id ? updated : item)),
        );
        await fetchAll();
      }
    } finally {
      setBusySourceId(null);
    }
  };

  const handleDeleteSource = async (sourceId: string) => {
    setBusySourceId(sourceId);
    try {
      const res = await fetch(`/api/cv/sources/${encodeURIComponent(sourceId)}`, {
        method: "DELETE",
      });
      if (res.ok) {
        setSources((prev) => prev.filter((s) => s.id !== sourceId));
        setDetections((prev) => prev.filter((d) => d.source_id !== sourceId));
        if (detectionSourceFilter === sourceId) {
          setDetectionSourceFilter("all");
        }
        await fetchAll();
      }
    } finally {
      setBusySourceId(null);
    }
  };

  // Derived metrics & filtered lists
  const registeredBrandsCount = Math.max(
    brands.length,
    status?.brands_count ?? 0,
  );
  const showZeroBrandsBanner = !loading && registeredBrandsCount === 0;

  const activeSourcesCount = useMemo(
    () => sources.filter((s) => s.state === "live").length,
    [sources],
  );

  const sourceMap = useMemo(() => {
    const map = new Map<string, MediaSource>();
    for (const s of sources) map.set(s.id, s);
    return map;
  }, [sources]);

  const filteredSources = useMemo(() => {
    if (sourceFilter === "all") return sources;
    return sources.filter((s) => s.source_type === sourceFilter);
  }, [sources, sourceFilter]);

  const filteredDetections = useMemo(() => {
    return detections.filter((d) => {
      if (kindFilter !== "all" && d.kind !== kindFilter) return false;
      if (detectionSourceFilter !== "all" && d.source_id !== detectionSourceFilter) {
        return false;
      }
      return true;
    });
  }, [detections, kindFilter, detectionSourceFilter]);

  const handleCctvFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    setCctvFile(f);
  };

  return (
    <div className="space-y-6">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2F2D2A] pb-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-none bg-[#726E97] text-white">
            <Camera className="h-4 w-4" strokeWidth={1.5} />
          </div>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
                Computer Vision Control Hub
              </h1>
              <span
                className={`inline-flex items-center gap-2 rounded border px-2 py-1 font-mono text-[11px] ${
                  wsLive
                    ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                    : "border-[#2F2D2A] bg-[#151412] text-zinc-400"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    wsLive ? "bg-emerald-400" : "bg-zinc-500"
                  }`}
                />
                {wsLive ? "WS live" : "Connecting"}
              </span>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Multi-source sponsor ingestion across CCTV/webcam, YouTube livestreams,
              social feeds, and offline-safe simulation.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchAll()}
            className="inline-flex items-center gap-2 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-[#363430]"
          >
            <RefreshCw className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
            Sync
          </button>
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-[#363430]"
          >
            <ArrowLeft className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
            Main Dash
          </Link>
        </div>
      </div>

      {/* Zero-Brands Banner */}
      {showZeroBrandsBanner && (
        <div className="flex flex-col justify-between gap-3 rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#7F557D] bg-[#1E1D1B] px-4 py-4 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-1 h-4 w-4 shrink-0 text-amber-300" strokeWidth={1.5} />
            <div>
              <div className="text-xs font-semibold text-zinc-100">
                No partner brands registered yet
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                CV detectors and the Live Event Simulator only emit detections for
                brands stored in SQLite. Add at least one sponsor brand (with
                keywords or logo) first.
              </p>
            </div>
          </div>
          <Link
            to="/status"
            className="inline-flex shrink-0 items-center gap-2 rounded-none bg-[#7F557D] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#8E628C]"
          >
            <ShieldCheck className="h-4 w-4" strokeWidth={1.5} />
            Open Brands
            <ExternalLink className="h-4 w-4" strokeWidth={1.5} />
          </Link>
        </div>
      )}

      {/* Telemetry KPI Strip */}
      <section className="grid grid-cols-2 divide-y divide-[#2F2D2A] overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="p-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#726E97]" />
              Sources
            </span>
            <span className="text-zinc-500">Total</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
            {status?.sources_count ?? sources.length}
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
            <span className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  activeSourcesCount > 0 ? "bg-emerald-400" : "bg-zinc-500"
                }`}
              />
              Active feeds
            </span>
            <span className="text-zinc-500">Live</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
            {status?.active_count ?? activeSourcesCount}
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#7F557D]" />
              Detections
            </span>
            <span className="text-zinc-500">Logged</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
            {status?.detection_count ?? detections.length}
          </div>
        </div>

        <div className="p-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
            <span className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  status?.simulator_running ? "bg-emerald-400" : "bg-zinc-500"
                }`}
              />
              Simulator
            </span>
            <span className="text-zinc-500 tabular-nums">4s tick</span>
          </div>
          <div className="mt-2 flex items-center gap-2 font-mono text-lg font-semibold tabular-nums">
            <span
              className={
                status?.simulator_running ? "text-emerald-300" : "text-zinc-400"
              }
            >
              {status?.simulator_running ? "Running" : "Standby"}
            </span>
            <span className="text-[11px] font-normal text-zinc-500 tabular-nums">
              · {registeredBrandsCount} brand{registeredBrandsCount === 1 ? "" : "s"}
            </span>
          </div>
        </div>
      </section>

      {/* 2-Tab Input Console */}
      <section className="overflow-hidden rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#726E97] bg-[#1E1D1B]">
        {/* Tab Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "cctv", label: "CCTV & Live Webcam", icon: Camera },
                { id: "simulator", label: "Live Event Simulator", icon: Radio },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-2 rounded-none px-3 py-2 text-xs font-medium transition-colors ${
                    isSelected
                      ? "bg-[#726E97] text-white hover:bg-[#807CA6]"
                      : "border border-[#3F3D38] bg-[#2A2926] text-zinc-100 hover:bg-[#363430]"
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.5} />
                  {tab.label}
                  {tab.id === "simulator" && status?.simulator_running && (
                    <span className="h-2 w-2 rounded-full bg-emerald-400" />
                  )}
                </button>
              );
            })}
          </div>

          {status?.engine_mode && (
            <span className="hidden rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-400 md:inline-block">
              Engine: {status.engine_mode}
            </span>
          )}
        </div>

        {/* TAB 1: CCTV & Live Webcam */}
        {activeTab === "cctv" && (
          <div className="grid grid-cols-1 divide-y divide-[#2F2D2A] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Left: Live Webcam Preview + Canvas Overlay */}
            <div className="space-y-3 p-4 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Video className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                  <span className="text-xs font-medium text-zinc-100">
                    Live webcam feed
                  </span>
                  <span className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-400 tabular-nums">
                    1.5s auto-scan
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {cameraActive && (
                    <button
                      type="button"
                      onClick={() => void captureAndAnalyzeFrame()}
                      className="inline-flex items-center gap-2 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-[#363430]"
                    >
                      <Activity className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                      Scan Now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => (cameraActive ? stopCamera() : void startCamera())}
                    className={
                      cameraActive
                        ? "inline-flex items-center gap-2 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-2 text-xs font-medium text-rose-300 transition-colors hover:bg-[#363430]"
                        : "inline-flex items-center gap-2 rounded-none bg-[#726E97] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#807CA6]"
                    }
                  >
                    {cameraActive ? (
                      <>
                        <Square className="h-4 w-4" strokeWidth={1.5} />
                        Stop Camera
                      </>
                    ) : (
                      <>
                        <Play className="h-4 w-4" strokeWidth={1.5} />
                        Start Camera
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Camera Config Inputs */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                    Camera label
                  </label>
                  <input
                    type="text"
                    value={cameraLabel}
                    onChange={(e) => setCameraLabel(e.target.value)}
                    placeholder="Main Stage Webcam"
                    className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                    Stand crowd attribution (optional)
                  </label>
                  <select
                    value={cameraStandBrandId}
                    onChange={(e) => setCameraStandBrandId(e.target.value)}
                    className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 focus:border-[#726E97] focus:outline-none"
                  >
                    <option value="">Auto-detect logos only</option>
                    {brands.map((b) => (
                      <option key={b.id} value={b.id}>
                        Count stand crowd for: {b.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Viewport + Synchronized Bounding Box Canvas */}
              <div className="relative aspect-video w-full overflow-hidden rounded-md border border-[#2F2D2A] bg-[#151412]">
                <video
                  ref={videoRef}
                  autoPlay
                  muted
                  playsInline
                  className={`h-full w-full object-cover ${
                    cameraActive ? "opacity-100" : "opacity-0"
                  }`}
                />
                <canvas
                  ref={overlayCanvasRef}
                  className="pointer-events-none absolute inset-0 h-full w-full object-cover"
                />

                {!cameraActive && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full border border-[#2F2D2A] bg-[#1E1D1B] text-zinc-400">
                      <Camera className="h-5 w-5" strokeWidth={1.5} />
                    </div>
                    <p className="mt-3 text-xs font-medium text-zinc-100">
                      Browser webcam standby
                    </p>
                    <p className="mt-1 max-w-sm text-[11px] text-zinc-400">
                      Click <span className="font-mono text-zinc-100">Start Camera</span> to
                      stream live frames to <code className="text-zinc-400">/api/cv/analyze-frame</code>{" "}
                      every 1.5s with real-time bounding-box overlays.
                    </p>
                  </div>
                )}

                {cameraActive && (
                  <div className="pointer-events-none absolute left-2 top-2 flex items-center gap-2 rounded border border-[#2F2D2A] bg-[#151412]/90 px-2 py-1 font-mono text-[11px] text-zinc-100 tabular-nums">
                    <span className="h-2 w-2 rounded-full bg-rose-400" />
                    Live · {overlayBoxes.length} box{overlayBoxes.length === 1 ? "" : "es"}
                  </div>
                )}
              </div>

              {cameraError && (
                <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {cameraError}
                </div>
              )}

              {/* Live Scanner Telemetry Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 font-mono text-[11px] text-zinc-400">
                <span className="truncate">{lastScanStatus}</span>
                <div className="flex shrink-0 items-center gap-3 tabular-nums">
                  <span>People: {lastPeopleCount}</span>
                  <span>
                    Latency: {lastScanLatencyMs !== null ? `${lastScanLatencyMs}ms` : "--"}
                  </span>
                </div>
              </div>
            </div>

            {/* Right: Upload CCTV Video (MP4/MOV) or Snapshot */}
            <div className="space-y-3 p-4 lg:col-span-5">
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                <span className="text-xs font-medium text-zinc-100">
                  Upload CCTV video / frame
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Upload recorded venue footage (MP4, MOV, WEBM) or a still frame (JPG,
                PNG). Frames are sampled, saved to uploads, and annotated evidence is
                stored for inspection.
              </p>

              <form onSubmit={(e) => void handleCctvUpload(e)} className="space-y-3">
                <div>
                  <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                    Video or image file
                  </label>
                  <label className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-[#2F2D2A] bg-[#151412] px-3 py-4 text-center transition-colors hover:border-[#726E97]">
                    <Upload className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                    <span className="mt-2 text-xs text-zinc-100">
                      {cctvFile ? cctvFile.name : "Choose MP4, MOV, JPG, or PNG"}
                    </span>
                    <span className="mt-1 font-mono text-[11px] text-zinc-500 tabular-nums">
                      {cctvFile
                        ? `${(cctvFile.size / (1024 * 1024)).toFixed(2)} MB`
                        : "POST /api/cv/upload-media (cctv)"}
                    </span>
                    <input
                      type="file"
                      accept="video/mp4,video/quicktime,video/webm,image/jpeg,image/png,.mp4,.mov,.webm,.jpg,.jpeg,.png"
                      onChange={handleCctvFileChange}
                      className="hidden"
                    />
                  </label>
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                    Source name (optional)
                  </label>
                  <input
                    type="text"
                    value={cctvName}
                    onChange={(e) => setCctvName(e.target.value)}
                    placeholder="e.g. Hall B Entrance Cam"
                    className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                    Scene notes / brand tags (optional)
                  </label>
                  <textarea
                    rows={2}
                    value={cctvCaption}
                    onChange={(e) => setCctvCaption(e.target.value)}
                    placeholder="Optional brand keywords visible in clip..."
                    className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={cctvUploading}
                  className="inline-flex w-full items-center justify-center gap-2 rounded-none bg-[#726E97] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#807CA6] disabled:opacity-50"
                >
                  <Upload className="h-4 w-4" strokeWidth={1.5} />
                  {cctvUploading ? "Uploading & Scanning..." : "Upload & Analyze CCTV Media"}
                </button>
              </form>

              {cctvNotice && (
                <div
                  className={`rounded-md border px-3 py-2 text-xs ${
                    cctvNotice.tone === "error"
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                      : "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
                  }`}
                >
                  {cctvNotice.text}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: Live Event Simulator */}
        {activeTab === "simulator" && (
          <div className="space-y-4 p-4">
            <div className="flex flex-col justify-between gap-4 rounded-md border border-[#2F2D2A] bg-[#151412] p-4 sm:flex-row sm:items-center">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Radio
                    className={`h-4 w-4 ${
                      status?.simulator_running ? "text-emerald-300" : "text-zinc-500"
                    }`}
                    strokeWidth={1.5}
                  />
                  <span className="text-sm font-semibold text-zinc-100">
                    Offline-Safe Multi-Channel Event Simulator
                  </span>
                  <span
                    className={`rounded border px-2 py-1 font-mono text-[11px] tabular-nums ${
                      status?.simulator_running
                        ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                        : "border-[#2F2D2A] bg-[#1E1D1B] text-zinc-400"
                    }`}
                  >
                    {status?.simulator_running ? "Active · 4s interval" : "Stopped"}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  Streams realistic detections across CCTV, YouTube Live, Social Posts,
                  and TikTok every 4 seconds with generated dark-chrome evidence
                  snapshots — strictly scoped to the{" "}
                  <span className="font-mono text-zinc-100 tabular-nums">
                    {registeredBrandsCount}
                  </span>{" "}
                  brand(s) currently in SQLite.
                </p>
              </div>

              <button
                type="button"
                disabled={simBusy || (!status?.simulator_running && registeredBrandsCount === 0)}
                onClick={() => void handleToggleSimulator()}
                className={
                  status?.simulator_running
                    ? "inline-flex shrink-0 items-center gap-2 rounded-none border border-[#3F3D38] bg-[#2A2926] px-4 py-2 text-xs font-medium text-rose-300 transition-colors hover:bg-[#363430] disabled:opacity-50"
                    : "inline-flex shrink-0 items-center gap-2 rounded-none bg-[#726E97] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#807CA6] disabled:opacity-50"
                }
              >
                {status?.simulator_running ? (
                  <>
                    <Square className="h-4 w-4" strokeWidth={1.5} />
                    {simBusy ? "Stopping..." : "Stop Simulator"}
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4" strokeWidth={1.5} />
                    {simBusy ? "Starting..." : "Start Simulator"}
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {[
                { label: "CCTV Venue Cam", metric: "logo_screentime / stand_people" },
                { label: "YouTube Live", metric: "audio_shoutout / lower-third" },
                { label: "Event Social Feed", metric: "social_mention + tags" },
                { label: "TikTok Tracker", metric: "social_mention + clips" },
              ].map((ch) => (
                <div
                  key={ch.label}
                  className="rounded border border-[#2F2D2A] bg-[#151412] p-3"
                >
                  <div className="flex items-center gap-2 text-xs font-medium text-zinc-100">
                    <CheckCircle2
                      className={`h-4 w-4 ${
                        status?.simulator_running ? "text-emerald-300" : "text-zinc-500"
                      }`}
                      strokeWidth={1.5}
                    />
                    {ch.label}
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-zinc-400">
                    {ch.metric}
                  </div>
                </div>
              ))}
            </div>

            {simNotice && (
              <div
                className={`rounded-md border px-3 py-2 text-xs ${
                  simNotice.tone === "error"
                    ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                    : "border-[#2F2D2A] bg-[#151412] text-zinc-100"
                }`}
              >
                {simNotice.text}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Active Sources Panel */}
      <section className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-zinc-100">
              Active sources
            </span>
            <span className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-400 tabular-nums">
              {filteredSources.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                "all",
                "cctv",
                "youtube_live",
                "social_post",
                "tiktok",
                "tagged_post",
              ] as const
            ).map((f) => (
              <button
                key={f}
                type="button"
                onClick={() => setSourceFilter(f)}
                className={`rounded-none px-2 py-1 font-mono text-[11px] transition-colors ${
                  sourceFilter === f
                    ? "bg-[#726E97] text-white"
                    : "border border-[#3F3D38] bg-[#2A2926] text-zinc-400 hover:bg-[#363430] hover:text-zinc-100"
                }`}
              >
                {f === "all" ? "All" : SOURCE_LABELS[f]}
              </button>
            ))}
          </div>
        </div>

        {filteredSources.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-zinc-500">
            No media sources configured yet. Start the webcam, ingest a URL, upload media,
            or launch the Live Event Simulator above.
          </div>
        ) : (
          <div className="divide-y divide-[#2F2D2A]">
            {filteredSources.map((src) => {
              const pill = sourceStatePill(src.state);
              const isBusy = busySourceId === src.id;
              return (
                <div
                  key={src.id}
                  className="flex flex-col justify-between gap-3 px-4 py-3 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-400">
                        {SOURCE_LABELS[src.source_type]}
                      </span>
                      <span className="truncate text-xs font-medium text-zinc-100">
                        {src.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-2 rounded border px-2 py-1 font-mono text-[11px] ${pill.badge}`}
                      >
                        <span className={`h-2 w-2 rounded-full ${pill.dot}`} />
                        {src.state}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-[11px] text-zinc-400">
                      <span className="max-w-md truncate">
                        {src.url || src.id}
                      </span>
                      <span className="text-zinc-500 tabular-nums">
                        Last check: {formatTime(src.last_checked_at)}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleSourceState(src)}
                      className="inline-flex items-center gap-1 rounded-none border border-[#3F3D38] bg-[#2A2926] px-2 py-1 text-xs text-zinc-100 transition-colors hover:bg-[#363430] disabled:opacity-50"
                      title={src.state === "live" ? "Pause feed" : "Activate feed"}
                    >
                      {src.state === "live" ? (
                        <>
                          <Pause className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                          Live
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDeleteSource(src.id)}
                      className="inline-flex items-center gap-1 rounded-none border border-[#3F3D38] bg-[#2A2926] px-2 py-1 text-xs text-zinc-400 transition-colors hover:bg-[#363430] hover:text-rose-300 disabled:opacity-50"
                      title="Delete source"
                    >
                      <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Live Detection Stream Table */}
      <section className="overflow-hidden rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#7F557D] bg-[#1E1D1B]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
            <span className="text-xs font-medium text-zinc-100">
              Live detection stream
            </span>
            <span className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-400 tabular-nums">
              {filteredDetections.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={kindFilter}
              onChange={(e) =>
                setKindFilter(e.target.value as DetectionKind | "all")
              }
              className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-100 focus:border-[#726E97] focus:outline-none"
            >
              <option value="all">All signals</option>
              <option value="logo_screentime">Logo screentime</option>
              <option value="audio_shoutout">Audio shoutout</option>
              <option value="stand_people">Stand crowd</option>
              <option value="social_mention">Social mention</option>
            </select>

            <select
              value={detectionSourceFilter}
              onChange={(e) => setDetectionSourceFilter(e.target.value)}
              className="max-w-[180px] rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-100 focus:border-[#726E97] focus:outline-none"
            >
              <option value="all">All sources</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#2F2D2A] bg-[#151412] font-mono text-[11px] text-zinc-400">
                <th className="px-4 py-2">Time</th>
                <th className="px-4 py-2">Brand</th>
                <th className="px-4 py-2">Signal</th>
                <th className="px-4 py-2">Metric</th>
                <th className="px-4 py-2">Confidence</th>
                <th className="px-4 py-2">Source / Detail</th>
                <th className="px-4 py-2 text-right">Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2F2D2A]">
              {filteredDetections.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-xs text-zinc-500"
                  >
                    Waiting for CV detection events on{" "}
                    <code className="text-zinc-400">/ws/events</code>. Start the webcam,
                    ingest a feed, or activate the Live Event Simulator.
                  </td>
                </tr>
              ) : (
                filteredDetections.map((det) => {
                  const src = sourceMap.get(det.source_id);
                  const srcName =
                    src?.name ||
                    extractMetaString(det.metadata, "source_name") ||
                    det.source_id;
                  const excerpt = extractMetaString(det.metadata, "excerpt");
                  const confPct = Math.round(det.confidence * 100);
                  return (
                    <tr
                      key={det.id}
                      className="transition-colors hover:bg-[#242320]/60"
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-zinc-400 tabular-nums">
                        {formatTime(det.created_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-zinc-100">
                        {det.brand_name || det.brand_id}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <span
                          className={`inline-block rounded border px-2 py-1 font-mono text-[11px] ${kindBadgeClass(
                            det.kind,
                          )}`}
                        >
                          {KIND_LABELS[det.kind]}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] font-semibold text-zinc-100 tabular-nums">
                        {formatDetectionValue(det.kind, det.value)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                          <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[#171614]">
                            <div
                              className="h-full bg-[#726E97]"
                              style={{ width: `${Math.min(100, Math.max(0, confPct))}%` }}
                            />
                          </div>
                          <span className="text-zinc-400">{confPct}%</span>
                        </div>
                      </td>
                      <td className="max-w-xs px-4 py-3">
                        <div className="truncate font-medium text-zinc-100">
                          {srcName}
                        </div>
                        {excerpt && (
                          <div className="truncate text-[11px] text-zinc-400">
                            {excerpt}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {det.evidence_url ? (
                          <button
                            type="button"
                            onClick={() => setLightboxEvent(det)}
                            className="inline-flex items-center gap-1 rounded-none border border-[#3F3D38] bg-[#2A2926] px-2 py-1 text-xs text-zinc-100 transition-colors hover:bg-[#363430]"
                          >
                            <Eye className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                            Snapshot
                          </button>
                        ) : (
                          <span className="font-mono text-[11px] text-zinc-500">
                            --
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Evidence Snapshot Lightbox Modal */}
      {lightboxEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setLightboxEvent(null)}
        >
          <div
            className="w-full max-w-3xl overflow-hidden rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#726E97] bg-[#1E1D1B] shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Eye className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                <span className="text-sm font-semibold text-zinc-100">
                  Evidence Snapshot — {lightboxEvent.brand_name || lightboxEvent.brand_id}
                </span>
                <span
                  className={`rounded border px-2 py-1 font-mono text-[11px] ${kindBadgeClass(
                    lightboxEvent.kind,
                  )}`}
                >
                  {KIND_LABELS[lightboxEvent.kind]}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLightboxEvent(null)}
                className="rounded-none border border-[#3F3D38] bg-[#2A2926] p-1 text-zinc-400 transition-colors hover:bg-[#363430] hover:text-zinc-100"
                aria-label="Close evidence preview"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="bg-[#151412] p-4">
              {lightboxEvent.evidence_url ? (
                <img
                  src={lightboxEvent.evidence_url}
                  alt={`Evidence for ${lightboxEvent.brand_name || lightboxEvent.brand_id}`}
                  className="mx-auto max-h-[60vh] w-full rounded border border-[#2F2D2A] object-contain"
                />
              ) : (
                <div className="py-12 text-center font-mono text-xs text-zinc-500">
                  No snapshot image attached.
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-[#2F2D2A] bg-[#151412] px-4 py-3 font-mono text-[11px] sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-zinc-500">Metric</div>
                <div className="mt-1 text-zinc-100 tabular-nums">
                  {formatDetectionValue(lightboxEvent.kind, lightboxEvent.value)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Confidence</div>
                <div className="mt-1 text-zinc-100 tabular-nums">
                  {Math.round(lightboxEvent.confidence * 100)}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Timestamp</div>
                <div className="mt-1 text-zinc-100 tabular-nums">
                  {formatTime(lightboxEvent.created_at)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-zinc-500">Source</div>
                <div className="mt-1 truncate text-zinc-100">
                  {sourceMap.get(lightboxEvent.source_id)?.name ||
                    extractMetaString(lightboxEvent.metadata, "source_name") ||
                    lightboxEvent.source_id}
                </div>
              </div>
            </div>

            {extractMetaString(lightboxEvent.metadata, "excerpt") && (
              <div className="border-t border-[#2F2D2A] bg-[#1E1D1B] px-4 py-3 text-xs text-zinc-400">
                <span className="mr-2 font-mono text-[11px] text-zinc-500">
                  Detail:
                </span>
                {extractMetaString(lightboxEvent.metadata, "excerpt")}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
