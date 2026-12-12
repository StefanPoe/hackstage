import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Link } from "react-router-dom";
import { ChannelScraperPanel } from "../components/ChannelScraperPanel";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Camera,
  CheckCircle2,
  ExternalLink,
  Eye,
  Image as ImageIcon,
  Link2,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Share2,
  ShieldCheck,
  Square,
  Trash2,
  Upload,
  Video,
  X,
  Youtube,
} from "lucide-react";
import type {
  BrandProgress,
  DetectionEvent,
  DetectionKind,
  MediaSource,
  SourceState,
  SourceType,
} from "../types/contracts";

type InputTab = "cctv" | "youtube" | "social" | "simulator";
type SocialInputMode = "url" | "upload";
type SocialSourceType = "social_post" | "tiktok" | "tagged_post";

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
  youtube_live: "YOUTUBE LIVE",
  social_post: "SOCIAL POST",
  tiktok: "TIKTOK",
  tagged_post: "TAGGED POST",
};

const KIND_LABELS: Record<DetectionKind, string> = {
  logo_screentime: "LOGO SCREENTIME",
  audio_shoutout: "AUDIO SHOUTOUT",
  stand_people: "STAND CROWD",
  social_mention: "SOCIAL MENTION",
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
        dot: "bg-[#B4B0D6] animate-pulse",
        badge: "border-[#726E97]/70 bg-[#726E97]/25 text-[#E0DEF2]",
      };
    case "paused":
      return {
        dot: "bg-zinc-400",
        badge: "border-zinc-700 bg-zinc-800/70 text-zinc-300",
      };
    case "error":
      return {
        dot: "bg-rose-400",
        badge: "border-rose-500/50 bg-rose-950/50 text-rose-200",
      };
    case "idle":
      return {
        dot: "bg-zinc-500",
        badge: "border-[#2F2D2A] bg-[#151412] text-zinc-400",
      };
  }
}

function kindBadgeClass(kind: DetectionKind): string {
  switch (kind) {
    case "logo_screentime":
      return "border-[#726E97]/65 bg-[#726E97]/25 text-[#E0DEF2]";
    case "audio_shoutout":
      return "border-[#726E97]/50 bg-[#2C2A3D]/60 text-[#CFCCE8]";
    case "stand_people":
      return "border-[#7F557D]/65 bg-[#7F557D]/25 text-[#EED7ED]";
    case "social_mention":
      return "border-[#7F557D]/55 bg-[#332232]/70 text-[#DEC0DC]";
  }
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

  // YouTube ingest form state
  const [ytUrl, setYtUrl] = useState("");
  const [ytName, setYtName] = useState("");
  const [ytCaption, setYtCaption] = useState("");
  const [ytSubmitting, setYtSubmitting] = useState(false);
  const [ytNotice, setYtNotice] = useState<ActionNotice | null>(null);

  // Social / TikTok / Tagged form state
  const [socialMode, setSocialMode] = useState<SocialInputMode>("url");
  const [socialPlatform, setSocialPlatform] = useState<SocialSourceType>("social_post");
  const [socialUrl, setSocialUrl] = useState("");
  const [socialFile, setSocialFile] = useState<File | null>(null);
  const [socialName, setSocialName] = useState("");
  const [socialCaption, setSocialCaption] = useState("");
  const [socialSubmitting, setSocialSubmitting] = useState(false);
  const [socialNotice, setSocialNotice] = useState<ActionNotice | null>(null);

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

  // Tab 2: YouTube Livestream URL ingest
  const handleYoutubeIngest = async (e: FormEvent) => {
    e.preventDefault();
    if (!ytUrl.trim()) {
      setYtNotice({ tone: "error", text: "Enter a YouTube livestream or video URL." });
      return;
    }
    setYtSubmitting(true);
    setYtNotice(null);
    try {
      const res = await fetch("/api/cv/ingest-url", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: ytUrl.trim(),
          source_type: "youtube_live",
          name: ytName.trim() || undefined,
          caption: ytCaption.trim() || undefined,
        }),
      });
      const data = (await res.json()) as {
        message?: string;
        detail?: string;
      };
      if (!res.ok) {
        setYtNotice({ tone: "error", text: data.detail || "YouTube ingest failed" });
      } else {
        setYtNotice({
          tone: "success",
          text: data.message || "YouTube stream ingested.",
        });
        setYtUrl("");
        setYtName("");
        setYtCaption("");
        await fetchAll();
      }
    } catch {
      setYtNotice({ tone: "error", text: "Network error contacting /api/cv/ingest-url." });
    } finally {
      setYtSubmitting(false);
    }
  };

  // Tab 3: Social / TikTok / Tagged ingest (URL or Upload)
  const handleSocialSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setSocialSubmitting(true);
    setSocialNotice(null);
    try {
      if (socialMode === "url") {
        if (!socialUrl.trim()) {
          setSocialNotice({ tone: "error", text: "Enter a post, TikTok, or tagged URL." });
          setSocialSubmitting(false);
          return;
        }
        const res = await fetch("/api/cv/ingest-url", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            url: socialUrl.trim(),
            source_type: socialPlatform,
            name: socialName.trim() || undefined,
            caption: socialCaption.trim() || undefined,
          }),
        });
        const data = (await res.json()) as { message?: string; detail?: string };
        if (!res.ok) {
          setSocialNotice({ tone: "error", text: data.detail || "Social ingest failed" });
        } else {
          setSocialNotice({
            tone: "success",
            text: data.message || "Social URL ingested.",
          });
          setSocialUrl("");
          setSocialName("");
          setSocialCaption("");
          await fetchAll();
        }
      } else {
        if (!socialFile) {
          setSocialNotice({ tone: "error", text: "Select a screenshot (JPG/PNG) or clip (MP4/MOV)." });
          setSocialSubmitting(false);
          return;
        }
        const fd = new FormData();
        fd.append("file", socialFile);
        fd.append("source_type", socialPlatform);
        if (socialName.trim()) fd.append("name", socialName.trim());
        if (socialCaption.trim()) fd.append("caption", socialCaption.trim());

        const res = await fetch("/api/cv/upload-media", {
          method: "POST",
          body: fd,
        });
        const data = (await res.json()) as { message?: string; detail?: string };
        if (!res.ok) {
          setSocialNotice({ tone: "error", text: data.detail || "Upload failed" });
        } else {
          setSocialNotice({
            tone: "success",
            text: data.message || "Social screenshot uploaded & analyzed.",
          });
          setSocialFile(null);
          setSocialName("");
          setSocialCaption("");
          await fetchAll();
        }
      }
    } catch {
      setSocialNotice({ tone: "error", text: "Network error submitting social media source." });
    } finally {
      setSocialSubmitting(false);
    }
  };

  // Tab 4: Simulator Start / Stop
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

  const handleSocialFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    setSocialFile(f);
  };

  return (
    <div className="space-y-5">
      {/* Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2F2D2A] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded border border-[#726E97]/65 bg-[#726E97]/25 text-[#B4B0D6]">
            <Camera className="h-4 w-4" />
          </div>
          <div>
            <div className="flex items-center gap-2.5">
              <h1 className="text-lg font-semibold tracking-tight text-white">
                Computer Vision Control Hub
              </h1>
              <span className="inline-flex items-center gap-1.5 rounded border border-[#726E97]/60 bg-[#726E97]/20 px-2 py-0.5 font-mono text-[10px] text-[#CFCCE8]">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    wsLive ? "bg-[#B4B0D6] animate-pulse" : "bg-zinc-500"
                  }`}
                />
                {wsLive ? "WS LIVE" : "CONNECTING"}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-zinc-400">
              Multi-source sponsor ingestion across CCTV/webcam, YouTube livestreams,
              social feeds, and offline-safe simulation.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchAll()}
            className="btn-chrome inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-xs text-zinc-200"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#B4B0D6]" />
            Sync
          </button>
          <Link
            to="/"
            className="btn-chrome inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-xs text-zinc-100"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-[#B4B0D6]" />
            Main Dash
          </Link>
        </div>
      </div>

      {/* Zero-Brands Banner */}
      {showZeroBrandsBanner && (
        <div className="flex flex-col justify-between gap-3 rounded-lg border border-[#7F557D]/65 bg-[#241D24] px-4 py-3.5 sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#DEC0DC]" />
            <div>
              <div className="text-xs font-semibold text-[#F4E6F3]">
                No partner brands registered yet
              </div>
              <p className="mt-0.5 text-xs text-zinc-300">
                CV detectors and the Live Event Simulator only emit detections for
                brands stored in SQLite. Add at least one sponsor brand (with
                keywords or logo) first.
              </p>
            </div>
          </div>
          <Link
            to="/status"
            className="btn-chrome-plum inline-flex shrink-0 items-center gap-1.5 rounded-md px-3.5 py-2 font-mono text-xs font-medium text-[#EED7ED]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[#C9A0C7]" />
            Add Brands in Status
            <ExternalLink className="h-3 w-3 text-[#C9A0C7]" />
          </Link>
        </div>
      )}

      {/* Telemetry KPI Strip */}
      <section className="grid grid-cols-2 divide-y divide-[#2F2D2A] overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="px-4 py-3">
          <div className="flex items-center justify-between font-mono text-[10px] tracking-wider text-zinc-400">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[#726E97]" />
              SOURCES
            </span>
            <span>TOTAL</span>
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
            {status?.sources_count ?? sources.length}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="flex items-center justify-between font-mono text-[10px] tracking-wider text-zinc-400">
            <span className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  activeSourcesCount > 0 ? "bg-[#B4B0D6] animate-pulse" : "bg-zinc-600"
                }`}
              />
              ACTIVE FEEDS
            </span>
            <span>LIVE</span>
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#E0DEF2] tabular-nums">
            {status?.active_count ?? activeSourcesCount}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="flex items-center justify-between font-mono text-[10px] tracking-wider text-zinc-400">
            <span className="flex items-center gap-1.5">
              <span className="h-1.5 w-1.5 rounded-full bg-[#7F557D]" />
              DETECTIONS
            </span>
            <span>LOGGED</span>
          </div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-[#EED7ED] tabular-nums">
            {status?.detection_count ?? detections.length}
          </div>
        </div>

        <div className="px-4 py-3">
          <div className="flex items-center justify-between font-mono text-[10px] tracking-wider text-zinc-400">
            <span className="flex items-center gap-1.5">
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  status?.simulator_running
                    ? "bg-[#B4B0D6] animate-pulse"
                    : "bg-zinc-600"
                }`}
              />
              SIMULATOR
            </span>
            <span>4s TICK</span>
          </div>
          <div className="mt-1.5 flex items-center gap-2 font-mono text-lg font-semibold tabular-nums">
            <span
              className={
                status?.simulator_running ? "text-[#CFCCE8]" : "text-zinc-400"
              }
            >
              {status?.simulator_running ? "RUNNING" : "STANDBY"}
            </span>
            <span className="text-[11px] font-normal text-zinc-500">
              · {registeredBrandsCount} brand{registeredBrandsCount === 1 ? "" : "s"}
            </span>
          </div>
        </div>
      </section>

      {/* 4-Tab Input Console */}
      <section className="overflow-hidden rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#726E97] bg-[#1E1D1B]">
        {/* Tab Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2F2D2A] bg-[#242320] px-3 py-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: "cctv", label: "CCTV & Live Webcam", icon: Camera },
                { id: "youtube", label: "YouTube Livestreams", icon: Youtube },
                { id: "social", label: "Social / TikTok / Tagged", icon: Share2 },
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
                  className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-[11px] font-medium transition ${
                    isSelected
                      ? "btn-chrome-indigo text-[#E0DEF2]"
                      : "border border-transparent bg-transparent text-zinc-400 hover:border-[#2F2D2A] hover:bg-[#1E1D1B] hover:text-zinc-200"
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {tab.label}
                  {tab.id === "simulator" && status?.simulator_running && (
                    <span className="h-1.5 w-1.5 rounded-full bg-[#B4B0D6] animate-pulse" />
                  )}
                </button>
              );
            })}
          </div>

          {status?.engine_mode && (
            <span className="hidden rounded border border-[#2F2D2A] bg-[#151412] px-2 py-0.5 font-mono text-[10px] text-zinc-400 md:inline-block">
              ENGINE: {status.engine_mode}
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
                  <Video className="h-4 w-4 text-[#B4B0D6]" />
                  <span className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                    Live Webcam Feed
                  </span>
                  <span className="rounded border border-[#2F2D2A] bg-[#151412] px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                    1.5s AUTO-SCAN
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  {cameraActive && (
                    <button
                      type="button"
                      onClick={() => void captureAndAnalyzeFrame()}
                      className="btn-chrome inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-[11px] text-zinc-100"
                    >
                      <Activity className="h-3 w-3 text-[#B4B0D6]" />
                      Scan Now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => (cameraActive ? stopCamera() : void startCamera())}
                    className={
                      cameraActive
                        ? "btn-chrome inline-flex items-center gap-1.5 rounded px-3 py-1 font-mono text-[11px] font-medium text-rose-200"
                        : "btn-chrome-indigo inline-flex items-center gap-1.5 rounded px-3 py-1 font-mono text-[11px] font-medium text-[#E0DEF2]"
                    }
                  >
                    {cameraActive ? (
                      <>
                        <Square className="h-3 w-3" />
                        Stop Camera
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" />
                        Start Camera
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Camera Config Inputs */}
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Camera Label
                  </label>
                  <input
                    type="text"
                    value={cameraLabel}
                    onChange={(e) => setCameraLabel(e.target.value)}
                    placeholder="Main Stage Webcam"
                    className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Stand Crowd Attribution (Optional)
                  </label>
                  <select
                    value={cameraStandBrandId}
                    onChange={(e) => setCameraStandBrandId(e.target.value)}
                    className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[#726E97] focus:outline-none"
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
              <div className="relative aspect-video w-full overflow-hidden rounded-md border border-[#2F2D2A] bg-[#121110]">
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
                    <div className="flex h-11 w-11 items-center justify-center rounded-full border border-[#726E97]/50 bg-[#726E97]/15 text-[#B4B0D6]">
                      <Camera className="h-5 w-5" />
                    </div>
                    <p className="mt-3 text-xs font-medium text-zinc-200">
                      Browser Webcam Standby
                    </p>
                    <p className="mt-1 max-w-sm text-[11px] text-zinc-400">
                      Click <span className="font-mono text-[#CFCCE8]">Start Camera</span> to
                      stream live frames to <code className="text-zinc-300">/api/cv/analyze-frame</code>{" "}
                      every 1.5s with real-time bounding-box overlays.
                    </p>
                  </div>
                )}

                {cameraActive && (
                  <div className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded border border-[#726E97]/70 bg-[#121110]/85 px-2 py-0.5 font-mono text-[10px] text-[#E0DEF2]">
                    <span className="h-1.5 w-1.5 rounded-full bg-rose-400 animate-pulse" />
                    LIVE · {overlayBoxes.length} BOX{overlayBoxes.length === 1 ? "" : "ES"}
                  </div>
                )}
              </div>

              {cameraError && (
                <div className="rounded border border-rose-500/50 bg-rose-950/35 px-3 py-2 text-xs text-rose-200">
                  {cameraError}
                </div>
              )}

              {/* Live Scanner Telemetry Footer */}
              <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 font-mono text-[11px] text-zinc-400">
                <span className="truncate">{lastScanStatus}</span>
                <div className="flex items-center gap-3 shrink-0 tabular-nums">
                  <span>PEOPLE: {lastPeopleCount}</span>
                  <span>
                    LATENCY: {lastScanLatencyMs !== null ? `${lastScanLatencyMs}ms` : "--"}
                  </span>
                </div>
              </div>
            </div>

            {/* Right: Upload CCTV Video (MP4/MOV) or Snapshot */}
            <div className="space-y-3 p-4 lg:col-span-5">
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-[#B4B0D6]" />
                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-200">
                  Upload CCTV Video / Frame
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Upload recorded venue footage (MP4, MOV, WEBM) or a still frame (JPG,
                PNG). Frames are sampled, saved to uploads, and annotated evidence is
                stored for inspection.
              </p>

              <form onSubmit={(e) => void handleCctvUpload(e)} className="space-y-3">
                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Video or Image File
                  </label>
                  <label className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-[#2F2D2A] bg-[#151412] px-3 py-4 text-center transition hover:border-[#726E97]">
                    <Upload className="h-4 w-4 text-[#B4B0D6]" />
                    <span className="mt-1.5 text-xs text-zinc-200">
                      {cctvFile ? cctvFile.name : "Choose MP4, MOV, JPG, or PNG"}
                    </span>
                    <span className="mt-0.5 font-mono text-[10px] text-zinc-500">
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
                  <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Source Name (Optional)
                  </label>
                  <input
                    type="text"
                    value={cctvName}
                    onChange={(e) => setCctvName(e.target.value)}
                    placeholder="e.g. Hall B Entrance Cam"
                    className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Scene Notes / Brand Tags (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={cctvCaption}
                    onChange={(e) => setCctvCaption(e.target.value)}
                    placeholder="Optional brand keywords visible in clip..."
                    className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={cctvUploading}
                  className="btn-chrome-indigo inline-flex w-full items-center justify-center gap-2 rounded-md px-4 py-2 font-mono text-xs font-medium text-[#E0DEF2] disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" />
                  {cctvUploading ? "Uploading & Scanning..." : "Upload & Analyze CCTV Media"}
                </button>
              </form>

              {cctvNotice && (
                <div
                  className={`rounded border px-3 py-2 text-xs ${
                    cctvNotice.tone === "error"
                      ? "border-rose-500/50 bg-rose-950/35 text-rose-200"
                      : "border-[#726E97]/60 bg-[#726E97]/20 text-[#E0DEF2]"
                  }`}
                >
                  {cctvNotice.text}
                </div>
              )}
            </div>
          </div>
        )}

        {/* TAB 2: YouTube Livestreams */}
        {activeTab === "youtube" && (
          <div className="p-4">
            <form onSubmit={(e) => void handleYoutubeIngest(e)} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    YouTube Livestream / Video URL *
                  </label>
                  <div className="relative">
                    <Link2 className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-zinc-500" />
                    <input
                      type="url"
                      required
                      value={ytUrl}
                      onChange={(e) => setYtUrl(e.target.value)}
                      placeholder="https://www.youtube.com/watch?v=..."
                      className="w-full rounded border border-[#2F2D2A] bg-[#151412] py-2 pl-8 pr-3 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Stream Label (Optional)
                  </label>
                  <input
                    type="text"
                    value={ytName}
                    onChange={(e) => setYtName(e.target.value)}
                    placeholder="e.g. Keynote Broadcast Stream"
                    className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                  Shoutout Transcript Notes / Host Excerpt (Optional)
                </label>
                <textarea
                  rows={3}
                  value={ytCaption}
                  onChange={(e) => setYtCaption(e.target.value)}
                  placeholder='Paste live caption, host shoutout, or sponsor mention transcript (e.g. "Big thanks to Acme Cloud for sponsoring the hackathon stage!")...'
                  className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                />
                <p className="mt-1 font-mono text-[10px] text-zinc-500">
                  Matched brand names & keywords emit{" "}
                  <span className="text-[#CFCCE8]">audio_shoutout</span> detections via{" "}
                  <code>POST /api/cv/ingest-url</code>.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="submit"
                  disabled={ytSubmitting}
                  className="btn-chrome-indigo inline-flex items-center gap-2 rounded-md px-4 py-2 font-mono text-xs font-medium text-[#E0DEF2] disabled:opacity-50"
                >
                  <Youtube className="h-3.5 w-3.5" />
                  {ytSubmitting ? "Ingesting Livestream..." : "Ingest YouTube Stream"}
                </button>

                {ytNotice && (
                  <div
                    className={`rounded border px-3 py-1.5 text-xs ${
                      ytNotice.tone === "error"
                        ? "border-rose-500/50 bg-rose-950/35 text-rose-200"
                        : "border-[#726E97]/60 bg-[#726E97]/20 text-[#E0DEF2]"
                    }`}
                  >
                    {ytNotice.text}
                  </div>
                )}
              </div>
            </form>
          </div>
        )}

        {/* TAB 3: Social / TikTok / Tagged Posts */}
        {activeTab === "social" && (
          <div className="space-y-4 p-4">
            {/* Platform & Input Mode Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "social_post", label: "Event Social Post" },
                    { id: "tiktok", label: "TikTok Clip" },
                    { id: "tagged_post", label: "Tagged Post" },
                  ] as const
                ).map((plat) => (
                  <button
                    key={plat.id}
                    type="button"
                    onClick={() => setSocialPlatform(plat.id)}
                    className={`rounded px-2.5 py-1 font-mono text-[11px] transition ${
                      socialPlatform === plat.id
                        ? "btn-chrome-plum text-[#EED7ED]"
                        : "border border-[#2F2D2A] bg-[#151412] text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    {plat.label}
                  </button>
                ))}
              </div>

              <div className="inline-flex overflow-hidden rounded border border-[#2F2D2A] bg-[#151412] p-0.5 font-mono text-[11px]">
                <button
                  type="button"
                  onClick={() => setSocialMode("url")}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 ${
                    socialMode === "url"
                      ? "bg-[#242320] text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Link2 className="h-3 w-3" />
                  URL + Caption
                </button>
                <button
                  type="button"
                  onClick={() => setSocialMode("upload")}
                  className={`inline-flex items-center gap-1.5 rounded px-2.5 py-1 ${
                    socialMode === "upload"
                      ? "bg-[#242320] text-zinc-100"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <ImageIcon className="h-3 w-3" />
                  Screenshot / Clip
                </button>
              </div>
            </div>

            <form onSubmit={(e) => void handleSocialSubmit(e)} className="space-y-4">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {socialMode === "url" ? (
                  <div>
                    <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                      Post / TikTok URL *
                    </label>
                    <input
                      type="url"
                      required
                      value={socialUrl}
                      onChange={(e) => setSocialUrl(e.target.value)}
                      placeholder="https://www.tiktok.com/@creator/video/..."
                      className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#7F557D] focus:outline-none"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                      Post Screenshot or Video Clip *
                    </label>
                    <label className="flex cursor-pointer items-center justify-between rounded border border-dashed border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-200 hover:border-[#7F557D]">
                      <span className="truncate">
                        {socialFile ? socialFile.name : "Select JPG, PNG, MP4, or MOV..."}
                      </span>
                      <Upload className="ml-2 h-3.5 w-3.5 shrink-0 text-[#C9A0C7]" />
                      <input
                        type="file"
                        accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,.jpg,.jpeg,.png,.mp4,.mov"
                        onChange={handleSocialFileChange}
                        className="hidden"
                      />
                    </label>
                  </div>
                )}

                <div>
                  <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    Source Label (Optional)
                  </label>
                  <input
                    type="text"
                    value={socialName}
                    onChange={(e) => setSocialName(e.target.value)}
                    placeholder="e.g. Official IG Recap Carousel"
                    className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#7F557D] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                  Post Caption, @Tags & #Hashtags
                </label>
                <textarea
                  rows={3}
                  value={socialCaption}
                  onChange={(e) => setSocialCaption(e.target.value)}
                  placeholder="Paste caption, tagged sponsor handles, and hashtags..."
                  className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#7F557D] focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <button
                  type="submit"
                  disabled={socialSubmitting}
                  className="btn-chrome-plum inline-flex items-center gap-2 rounded-md px-4 py-2 font-mono text-xs font-medium text-[#EED7ED] disabled:opacity-50"
                >
                  <Share2 className="h-3.5 w-3.5" />
                  {socialSubmitting
                    ? "Analyzing Post..."
                    : socialMode === "url"
                      ? `Ingest ${SOURCE_LABELS[socialPlatform]} URL`
                      : `Upload & Scan ${SOURCE_LABELS[socialPlatform]}`}
                </button>

                {socialNotice && (
                  <div
                    className={`rounded border px-3 py-1.5 text-xs ${
                      socialNotice.tone === "error"
                        ? "border-rose-500/50 bg-rose-950/35 text-rose-200"
                        : "border-[#7F557D]/60 bg-[#7F557D]/20 text-[#EED7ED]"
                    }`}
                  >
                    {socialNotice.text}
                  </div>
                )}
              </div>
            </form>
          </div>
        )}

        {/* TAB 4: Live Event Simulator */}
        {activeTab === "simulator" && (
          <div className="space-y-4 p-4">
            <div className="flex flex-col justify-between gap-4 rounded-md border border-[#2F2D2A] bg-[#151412] p-4 sm:flex-row sm:items-center">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <Radio
                    className={`h-4 w-4 ${
                      status?.simulator_running
                        ? "text-[#B4B0D6] animate-pulse"
                        : "text-zinc-500"
                    }`}
                  />
                  <span className="text-sm font-semibold text-zinc-100">
                    Offline-Safe Multi-Channel Event Simulator
                  </span>
                  <span
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                      status?.simulator_running
                        ? "border-[#726E97]/70 bg-[#726E97]/25 text-[#E0DEF2]"
                        : "border-[#2F2D2A] bg-[#1E1D1B] text-zinc-400"
                    }`}
                  >
                    {status?.simulator_running ? "ACTIVE · 4s INTERVAL" : "STOPPED"}
                  </span>
                </div>
                <p className="text-xs text-zinc-400">
                  Streams realistic detections across CCTV, YouTube Live, Social Posts,
                  and TikTok every 4 seconds with generated dark-chrome evidence
                  snapshots — strictly scoped to the{" "}
                  <span className="font-mono text-zinc-200">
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
                    ? "btn-chrome inline-flex shrink-0 items-center gap-2 rounded-md px-4 py-2 font-mono text-xs font-medium text-rose-200 disabled:opacity-50"
                    : "btn-chrome-indigo inline-flex shrink-0 items-center gap-2 rounded-md px-4 py-2 font-mono text-xs font-medium text-[#E0DEF2] disabled:opacity-50"
                }
              >
                {status?.simulator_running ? (
                  <>
                    <Square className="h-3.5 w-3.5" />
                    {simBusy ? "Stopping..." : "Stop Simulator"}
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    {simBusy ? "Starting..." : "Start Simulator"}
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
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
                  <div className="flex items-center gap-1.5 text-xs font-medium text-zinc-200">
                    <CheckCircle2
                      className={`h-3.5 w-3.5 ${
                        status?.simulator_running ? "text-[#B4B0D6]" : "text-zinc-600"
                      }`}
                    />
                    {ch.label}
                  </div>
                  <div className="mt-1 font-mono text-[10px] text-zinc-400">
                    {ch.metric}
                  </div>
                </div>
              ))}
            </div>

            {simNotice && (
              <div
                className={`rounded border px-3 py-2 text-xs ${
                  simNotice.tone === "error"
                    ? "border-rose-500/50 bg-rose-950/35 text-rose-200"
                    : "border-[#726E97]/60 bg-[#726E97]/20 text-[#E0DEF2]"
                }`}
              >
                {simNotice.text}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Organizer Handles, Hashtag & Location Scraper */}
      <ChannelScraperPanel />

      {/* Active Sources Panel */}
      <section className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2F2D2A] bg-[#242320] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-200">
              Active Sources
            </span>
            <span className="rounded border border-[#726E97]/60 bg-[#726E97]/20 px-1.5 py-0.5 font-mono text-[10px] text-[#CFCCE8] tabular-nums">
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
                className={`rounded px-2 py-0.5 font-mono text-[10px] uppercase transition ${
                  sourceFilter === f
                    ? "border border-[#726E97]/70 bg-[#726E97]/25 text-[#E0DEF2]"
                    : "border border-transparent text-zinc-400 hover:border-[#2F2D2A] hover:text-zinc-200"
                }`}
              >
                {f === "all" ? "ALL" : SOURCE_LABELS[f]}
              </button>
            ))}
          </div>
        </div>

        {filteredSources.length === 0 ? (
          <div className="px-4 py-6 text-center text-xs text-zinc-400">
            No media sources configured yet. Start the webcam, ingest a URL, upload media,
            or launch the Live Event Simulator above.
          </div>
        ) : (
          <div className="divide-y divide-[#2F2D2A]/80">
            {filteredSources.map((src) => {
              const pill = sourceStatePill(src.state);
              const isBusy = busySourceId === src.id;
              return (
                <div
                  key={src.id}
                  className="flex flex-col justify-between gap-2.5 px-4 py-2.5 sm:flex-row sm:items-center"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-[#2F2D2A] bg-[#151412] px-1.5 py-0.5 font-mono text-[10px] text-[#B4B0D6]">
                        {SOURCE_LABELS[src.source_type]}
                      </span>
                      <span className="truncate text-xs font-medium text-zinc-100">
                        {src.name}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1.5 rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase ${pill.badge}`}
                      >
                        <span className={`h-1.5 w-1.5 rounded-full ${pill.dot}`} />
                        {src.state}
                      </span>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-3 font-mono text-[10px] text-zinc-400">
                      <span className="truncate max-w-md">
                        {src.url || src.id}
                      </span>
                      <span className="tabular-nums">
                        LAST CHECK: {formatTime(src.last_checked_at)}
                      </span>
                    </div>
                  </div>

                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleToggleSourceState(src)}
                      className="btn-chrome inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono text-[10px] text-zinc-200 disabled:opacity-50"
                      title={src.state === "live" ? "Pause feed" : "Activate feed"}
                    >
                      {src.state === "live" ? (
                        <>
                          <Pause className="h-3 w-3 text-zinc-300" />
                          Pause
                        </>
                      ) : (
                        <>
                          <Play className="h-3 w-3 text-[#B4B0D6]" />
                          Live
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleDeleteSource(src.id)}
                      className="btn-chrome inline-flex items-center gap-1 rounded px-2 py-1 font-mono text-[10px] text-zinc-400 hover:text-rose-300 disabled:opacity-50"
                      title="Delete source"
                    >
                      <Trash2 className="h-3 w-3" />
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
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2F2D2A] bg-[#242320] px-4 py-2.5">
          <div className="flex items-center gap-2">
            <Activity className="h-3.5 w-3.5 text-[#C9A0C7]" />
            <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-200">
              Live Detection Stream
            </span>
            <span className="rounded border border-[#7F557D]/60 bg-[#7F557D]/25 px-1.5 py-0.5 font-mono text-[10px] text-[#DEC0DC] tabular-nums">
              {filteredDetections.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={kindFilter}
              onChange={(e) =>
                setKindFilter(e.target.value as DetectionKind | "all")
              }
              className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[10px] text-zinc-200 focus:border-[#726E97] focus:outline-none"
            >
              <option value="all">ALL SIGNALS</option>
              <option value="logo_screentime">LOGO SCREENTIME</option>
              <option value="audio_shoutout">AUDIO SHOUTOUT</option>
              <option value="stand_people">STAND CROWD</option>
              <option value="social_mention">SOCIAL MENTION</option>
            </select>

            <select
              value={detectionSourceFilter}
              onChange={(e) => setDetectionSourceFilter(e.target.value)}
              className="max-w-[180px] rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[10px] text-zinc-200 focus:border-[#726E97] focus:outline-none"
            >
              <option value="all">ALL SOURCES</option>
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
              <tr className="border-b border-[#2F2D2A] bg-[#151412] font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                <th className="px-3.5 py-2">Time</th>
                <th className="px-3.5 py-2">Brand</th>
                <th className="px-3.5 py-2">Signal</th>
                <th className="px-3.5 py-2">Metric</th>
                <th className="px-3.5 py-2">Confidence</th>
                <th className="px-3.5 py-2">Source / Detail</th>
                <th className="px-3.5 py-2 text-right">Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#2F2D2A]/80">
              {filteredDetections.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-xs text-zinc-400"
                  >
                    Waiting for CV detection events on{" "}
                    <code className="text-zinc-300">/ws/events</code>. Start the webcam,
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
                      className="transition hover:bg-[#242320]/60"
                    >
                      <td className="whitespace-nowrap px-3.5 py-2.5 font-mono text-[11px] text-zinc-400 tabular-nums">
                        {formatTime(det.created_at)}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 font-medium text-zinc-100">
                        {det.brand_name || det.brand_id}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5">
                        <span
                          className={`inline-block rounded border px-1.5 py-0.5 font-mono text-[10px] ${kindBadgeClass(
                            det.kind,
                          )}`}
                        >
                          {KIND_LABELS[det.kind]}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 font-mono text-[11px] font-semibold text-zinc-100 tabular-nums">
                        {formatDetectionValue(det.kind, det.value)}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5">
                        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                          <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[#151412]">
                            <div
                              className="h-full bg-[#726E97]"
                              style={{ width: `${Math.min(100, Math.max(0, confPct))}%` }}
                            />
                          </div>
                          <span className="text-zinc-300">{confPct}%</span>
                        </div>
                      </td>
                      <td className="max-w-xs px-3.5 py-2.5">
                        <div className="truncate font-medium text-zinc-200">
                          {srcName}
                        </div>
                        {excerpt && (
                          <div className="truncate text-[11px] text-zinc-400">
                            {excerpt}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-3.5 py-2.5 text-right">
                        {det.evidence_url ? (
                          <button
                            type="button"
                            onClick={() => setLightboxEvent(det)}
                            className="btn-chrome inline-flex items-center gap-1.5 rounded px-2 py-1 font-mono text-[10px] text-[#E0DEF2]"
                          >
                            <Eye className="h-3 w-3 text-[#B4B0D6]" />
                            Snapshot
                          </button>
                        ) : (
                          <span className="font-mono text-[10px] text-zinc-600">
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
                <Eye className="h-4 w-4 text-[#B4B0D6]" />
                <span className="text-sm font-semibold text-zinc-100">
                  Evidence Snapshot — {lightboxEvent.brand_name || lightboxEvent.brand_id}
                </span>
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${kindBadgeClass(
                    lightboxEvent.kind,
                  )}`}
                >
                  {KIND_LABELS[lightboxEvent.kind]}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setLightboxEvent(null)}
                className="btn-chrome rounded p-1 text-zinc-300 hover:text-white"
                aria-label="Close evidence preview"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="bg-[#121110] p-4">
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
                <div className="text-[10px] text-zinc-500">METRIC</div>
                <div className="mt-0.5 text-zinc-100 tabular-nums">
                  {formatDetectionValue(lightboxEvent.kind, lightboxEvent.value)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-zinc-500">CONFIDENCE</div>
                <div className="mt-0.5 text-[#CFCCE8] tabular-nums">
                  {Math.round(lightboxEvent.confidence * 100)}%
                </div>
              </div>
              <div>
                <div className="text-[10px] text-zinc-500">TIMESTAMP</div>
                <div className="mt-0.5 text-zinc-200 tabular-nums">
                  {formatTime(lightboxEvent.created_at)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-zinc-500">SOURCE</div>
                <div className="mt-0.5 truncate text-zinc-200">
                  {sourceMap.get(lightboxEvent.source_id)?.name ||
                    extractMetaString(lightboxEvent.metadata, "source_name") ||
                    lightboxEvent.source_id}
                </div>
              </div>
            </div>

            {extractMetaString(lightboxEvent.metadata, "excerpt") && (
              <div className="border-t border-[#2F2D2A] bg-[#1E1D1B] px-4 py-2.5 text-xs text-zinc-300">
                <span className="mr-2 font-mono text-[10px] uppercase text-zinc-500">
                  DETAIL:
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
