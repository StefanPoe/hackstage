import { useCallback, useEffect, useMemo, useState } from "react";
import type { ChangeEvent, FormEvent } from "react";
import { Link } from "react-router-dom";
import {
  Activity,
  AlertTriangle,
  ArrowLeft,
  Camera,
  Check,
  ExternalLink,
  Eye,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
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
import { LiveVideoMonitor } from "../components/LiveVideoMonitor";

type InputTab = "live" | "archive";

interface CvStatusResponse {
  module: string;
  ready: boolean;
  sources_count: number;
  active_count: number;
  detection_count: number;
  brands_count: number;
  engine_mode?: string;
  supported_sources: SourceType[];
}

interface ActionNotice {
  tone: "info" | "success" | "error";
  text: string;
}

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

function cameraStatusDot(state: SourceState): string {
  switch (state) {
    case "live":
      return "bg-[#80D39B]";
    case "error":
      return "bg-rose-400";
    case "paused":
    case "idle":
      return "bg-zinc-500";
  }
}

function kindBadgeClass(_kind: DetectionKind): string {
  return "border-white/[0.06] bg-[#141311] text-zinc-400";
}

function extractMetaString(
  metadata: Record<string, unknown> | undefined,
  key: string,
): string | null {
  if (!metadata) return null;
  const val = metadata[key];
  return typeof val === "string" && val.trim() ? val.trim() : null;
}

function isPlayableArchiveVideo(s: MediaSource): boolean {
  if (s.source_type !== "cctv") return false;
  const url = (s.url ?? "").toLowerCase();
  return /\.(mp4|mov|webm|m4v)(\?.*)?$/.test(url);
}

function resolveBrandName(
  cam: MediaSource,
  brands: BrandProgress[],
): string | null {
  if (cam.brand_name && cam.brand_name.trim()) {
    return cam.brand_name.trim();
  }
  if (!cam.brand_id) return null;
  return brands.find((b) => b.id === cam.brand_id)?.name ?? null;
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
  const [activeTab, setActiveTab] = useState<InputTab>("live");
  const [kindFilter, setKindFilter] = useState<DetectionKind | "all">("all");
  const [detectionSourceFilter, setDetectionSourceFilter] = useState<string>("all");
  const [lightboxEvent, setLightboxEvent] = useState<DetectionEvent | null>(null);

  // Webcam & archive monitor config state
  const [cameraLabel, setCameraLabel] = useState("Main Stage Webcam");
  const [cameraStandBrandId, setCameraStandBrandId] = useState<string>("");
  const webcamSourceId = "src_webcam_live";
  const [selectedArchiveId, setSelectedArchiveId] = useState<string>("");

  // CCTV upload form state
  const [cctvFile, setCctvFile] = useState<File | null>(null);
  const [cctvName, setCctvName] = useState("");
  const [cctvCaption, setCctvCaption] = useState("");
  const [cctvUploading, setCctvUploading] = useState(false);
  const [cctvNotice, setCctvNotice] = useState<ActionNotice | null>(null);

  // Add New Camera modal state
  const [addCameraOpen, setAddCameraOpen] = useState(false);
  const [newCamName, setNewCamName] = useState("");
  const [newCamDescription, setNewCamDescription] = useState("");
  const [newCamUrl, setNewCamUrl] = useState("webcam://local-browser");
  const [newCamBrandId, setNewCamBrandId] = useState("");
  const [newCamActive, setNewCamActive] = useState(true);
  const [newCamSubmitting, setNewCamSubmitting] = useState(false);
  const [newCamError, setNewCamError] = useState<string | null>(null);

  // Active Sources inline edit & mutation state
  const [busySourceId, setBusySourceId] = useState<string | null>(null);
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editBrandId, setEditBrandId] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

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

  // Close modals on Escape key
  useEffect(() => {
    if (!lightboxEvent && !addCameraOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLightboxEvent(null);
        setAddCameraOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [lightboxEvent, addCameraOpen]);

  // Archive upload handler
  const handleCctvUpload = async (e: FormEvent) => {
    e.preventDefault();
    if (!cctvFile) {
      setCctvNotice({
        tone: "error",
        text: "Select an MP4/MOV video or JPG/PNG frame first.",
      });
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

  // Add New CCTV Camera modal handlers
  const openAddCameraModal = () => {
    setNewCamName("");
    setNewCamDescription("");
    setNewCamUrl("webcam://local-browser");
    setNewCamBrandId("");
    setNewCamActive(true);
    setNewCamError(null);
    setAddCameraOpen(true);
  };

  const handleCreateCamera = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedName = newCamName.trim();
    if (!trimmedName) {
      setNewCamError("Camera name is required.");
      return;
    }
    setNewCamSubmitting(true);
    setNewCamError(null);
    try {
      const res = await fetch("/api/cv/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          description: newCamDescription.trim() || null,
          source_type: "cctv",
          url: newCamUrl.trim() || "webcam://local-browser",
          brand_id: newCamBrandId || null,
          state: newCamActive ? "live" : "idle",
        }),
      });
      const data = (await res.json()) as MediaSource & { detail?: string };
      if (!res.ok) {
        setNewCamError(data.detail || "Failed to create camera source.");
        return;
      }
      setSources((prev) => {
        if (prev.some((s) => s.id === data.id)) {
          return prev.map((s) => (s.id === data.id ? data : s));
        }
        return [data, ...prev];
      });
      setAddCameraOpen(false);
      await fetchAll();
    } catch {
      setNewCamError("Network error creating camera source.");
    } finally {
      setNewCamSubmitting(false);
    }
  };

  // Source mutations (toggle ON/OFF switch, inline edit, delete)
  const handleToggleCameraSwitch = async (cam: MediaSource) => {
    const isLive = cam.state === "live";
    const nextState: SourceState = isLive ? "idle" : "live";
    setBusySourceId(cam.id);
    try {
      const res = await fetch(
        `/api/cv/sources/${encodeURIComponent(cam.id)}/state`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ state: nextState }),
        },
      );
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

  const startEditingSource = (cam: MediaSource) => {
    setEditingSourceId(cam.id);
    setEditName(cam.name);
    setEditDescription(cam.description ?? "");
    setEditBrandId(cam.brand_id ?? "");
    setEditError(null);
  };

  const cancelEditingSource = () => {
    setEditingSourceId(null);
    setEditError(null);
  };

  const handleSaveSourceEdit = async (e: FormEvent, camId: string) => {
    e.preventDefault();
    const trimmedName = editName.trim();
    if (!trimmedName) {
      setEditError("Camera name is required.");
      return;
    }
    setEditSaving(true);
    setEditError(null);
    try {
      const res = await fetch(`/api/cv/sources/${encodeURIComponent(camId)}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          description: editDescription.trim() || null,
          brand_id: editBrandId || null,
        }),
      });
      const data = (await res.json()) as MediaSource & { detail?: string };
      if (!res.ok) {
        setEditError(data.detail || "Failed to update camera.");
        return;
      }
      setSources((prev) =>
        prev.map((item) => (item.id === data.id ? data : item)),
      );
      setEditingSourceId(null);
      await fetchAll();
    } catch {
      setEditError("Network error saving camera changes.");
    } finally {
      setEditSaving(false);
    }
  };

  const handleDeleteSource = async (sourceId: string) => {
    setBusySourceId(sourceId);
    try {
      const res = await fetch(
        `/api/cv/sources/${encodeURIComponent(sourceId)}`,
        {
          method: "DELETE",
        },
      );
      if (res.ok) {
        setSources((prev) => prev.filter((s) => s.id !== sourceId));
        setDetections((prev) => prev.filter((d) => d.source_id !== sourceId));
        if (detectionSourceFilter === sourceId) {
          setDetectionSourceFilter("all");
        }
        if (editingSourceId === sourceId) {
          setEditingSourceId(null);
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

  const cctvSources = useMemo(
    () => sources.filter((s) => s.source_type === "cctv"),
    [sources],
  );

  const liveCctvCount = useMemo(
    () => cctvSources.filter((s) => s.state === "live").length,
    [cctvSources],
  );

  const sourceMap = useMemo(() => {
    const map = new Map<string, MediaSource>();
    for (const s of sources) map.set(s.id, s);
    return map;
  }, [sources]);

  const archiveVideos = useMemo(
    () => sources.filter(isPlayableArchiveVideo),
    [sources],
  );

  const selectedArchive = useMemo(
    () =>
      archiveVideos.find((s) => s.id === selectedArchiveId) ??
      archiveVideos[0] ??
      null,
    [archiveVideos, selectedArchiveId],
  );

  const selectedWebcamBrandName = useMemo(
    () => brands.find((b) => b.id === cameraStandBrandId)?.name,
    [brands, cameraStandBrandId],
  );

  const webcamSourceObj = useMemo<MediaSource>(() => {
    const existing = sources.find((s) => s.id === webcamSourceId);
    if (existing) {
      return {
        ...existing,
        name: cameraLabel.trim() || existing.name,
      };
    }
    return {
      id: webcamSourceId,
      name: cameraLabel.trim() || "Main Stage Webcam",
      source_type: "cctv",
      url: "webcam://local-browser",
      state: "live",
    };
  }, [sources, webcamSourceId, cameraLabel]);

  const filteredDetections = useMemo(() => {
    return detections.filter((d) => {
      if (kindFilter !== "all" && d.kind !== kindFilter) return false;
      if (
        detectionSourceFilter !== "all" &&
        d.source_id !== detectionSourceFilter
      ) {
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
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.07] pb-6">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-none border border-white/[0.09] bg-[#726E97] text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)]">
            <Camera className="h-4 w-4" strokeWidth={1.5} />
          </div>
          <div>
            <div className="flex items-center gap-3">
              <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">
                Computer Vision Control Hub
              </h1>
              <span
                className={`inline-flex items-center gap-2 rounded border px-2 py-1 font-mono text-[11px] tabular-nums ${
                  wsLive
                    ? "border-[#80D39B]/40 bg-[#80D39B]/15 text-[#80D39B]"
                    : "border-white/[0.06] bg-[#141311] text-zinc-400"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    wsLive ? "bg-[#80D39B]" : "bg-zinc-500"
                  }`}
                />
                {wsLive ? "WS live" : "Connecting"}
              </span>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Multi-source sponsor ingestion across live CCTV &amp; webcam feeds,
              recorded archive footage, and fleet camera controls.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchAll()}
            className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.09] bg-[#252320] px-3 py-2 text-xs font-medium text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
          >
            <RefreshCw className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
            Sync
          </button>
          <Link
            to="/"
            className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.09] bg-[#252320] px-3 py-2 text-xs font-medium text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
          >
            <ArrowLeft className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
            Main Dash
          </Link>
        </div>
      </div>

      {/* Zero-Brands Banner */}
      {showZeroBrandsBanner && (
        <div className="flex flex-col justify-between gap-3 rounded-lg border border-white/[0.07] border-t-2 border-t-[#7F557D] bg-[#1D1C1A] px-4 py-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] sm:flex-row sm:items-center">
          <div className="flex items-start gap-3">
            <AlertTriangle
              className="mt-1 h-4 w-4 shrink-0 text-[#7F557D]"
              strokeWidth={1.5}
            />
            <div>
              <div className="text-xs font-semibold text-zinc-100">
                No partner brands registered yet
              </div>
              <p className="mt-1 text-xs text-zinc-400">
                CV detectors only emit detections for brands stored in SQLite.
                Add at least one sponsor brand (with keywords or logo) first.
              </p>
            </div>
          </div>
          <Link
            to="/status"
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-none border border-white/[0.09] bg-[#7F557D] px-4 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#8E628C]"
          >
            <ShieldCheck className="h-4 w-4" strokeWidth={1.5} />
            Open Brands
            <ExternalLink className="h-4 w-4" strokeWidth={1.5} />
          </Link>
        </div>
      )}

      {/* Telemetry KPI Strip */}
      <section className="grid grid-cols-2 divide-y divide-white/[0.06] overflow-hidden rounded-lg border border-white/[0.07] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="border-b-2 border-b-[#726E97] p-4">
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

        <div className="border-b-2 border-b-[#80D39B] p-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
            <span className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  activeSourcesCount > 0 ? "bg-[#80D39B]" : "bg-zinc-500"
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

        <div className="border-b-2 border-b-[#7F557D] p-4">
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

        <div className="border-b-2 border-b-slate-400/50 p-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
            <span className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  liveCctvCount > 0 ? "bg-[#80D39B]" : "bg-zinc-500"
                }`}
              />
              CCTV fleet
            </span>
            <span className="font-mono text-zinc-500 tabular-nums">
              {registeredBrandsCount} brand{registeredBrandsCount === 1 ? "" : "s"}
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
            <span>{cctvSources.length}</span>
            <span className="text-[11px] font-normal text-zinc-400 tabular-nums">
              · {liveCctvCount} live
            </span>
          </div>
        </div>
      </section>

      {/* Active Sources — CCTV Fleet Control Room (Always Visible) */}
      <section className="overflow-hidden rounded-lg border border-white/[0.07] border-t-2 border-t-[#726E97] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
        {/* Fleet Control Room Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] bg-[#141311] px-4 py-3">
          <div className="flex items-center gap-2">
            <Monitor className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
            <span className="text-xs font-medium text-zinc-100">
              Active Sources — CCTV Fleet Control Room
            </span>
            <span className="rounded border border-white/[0.06] bg-[#1D1C1A] px-2 py-0.5 font-mono text-[11px] text-zinc-400 tabular-nums">
              {liveCctvCount} live / {cctvSources.length} total
            </span>
          </div>

          <button
            type="button"
            onClick={openAddCameraModal}
            className="inline-flex cursor-pointer items-center gap-1.5 rounded-none border border-white/[0.09] bg-[#726E97] px-3 py-1.5 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6]"
          >
            <Plus className="h-4 w-4" strokeWidth={1.5} />
            Add New Camera
          </button>
        </div>

            {cctvSources.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <Camera
                  className="mx-auto h-6 w-6 text-zinc-500"
                  strokeWidth={1.5}
                />
                <div className="mt-2 text-xs font-medium text-zinc-300">
                  No CCTV cameras registered yet
                </div>
                <p className="mt-1 text-xs text-zinc-500">
                  Add a camera source or upload recorded footage to manage your
                  CCTV fleet here.
                </p>
                <button
                  type="button"
                  onClick={openAddCameraModal}
                  className="mt-4 inline-flex cursor-pointer items-center gap-1.5 rounded-none border border-white/[0.09] bg-[#726E97] px-3 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6]"
                >
                  <Plus className="h-4 w-4" strokeWidth={1.5} />
                  Add New Camera
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 divide-y divide-white/[0.06] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
                {/* LEFT SIDE (lg:col-span-4): All CCTV Cameras List + Inline Edit */}
                <div className="divide-y divide-white/[0.06] bg-[#171614] lg:col-span-4">
                  {cctvSources.map((cam) => {
                    const isLive = cam.state === "live";
                    const isBusy = busySourceId === cam.id;
                    const isEditing = editingSourceId === cam.id;
                    const assignedBrand = resolveBrandName(cam, brands);

                    return (
                      <div key={cam.id} className="p-4">
                        {isEditing ? (
                          <form
                            onSubmit={(e) =>
                              void handleSaveSourceEdit(e, cam.id)
                            }
                            className="space-y-3 rounded border border-[#726E97] bg-[#1D1C1A] p-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-mono text-[11px] font-medium text-zinc-200">
                                Edit camera
                              </span>
                              <button
                                type="button"
                                onClick={cancelEditingSource}
                                className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] p-1 text-zinc-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] hover:text-zinc-100"
                                aria-label="Cancel edit"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                              </button>
                            </div>

                            <div>
                              <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                                Camera Name / Label
                              </label>
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className="w-full rounded border border-white/[0.07] bg-[#141311] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[#726E97] focus:outline-none"
                                required
                              />
                            </div>

                            <div>
                              <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                                Description
                              </label>
                              <input
                                type="text"
                                value={editDescription}
                                onChange={(e) =>
                                  setEditDescription(e.target.value)
                                }
                                placeholder="Optional location or angle notes"
                                className="w-full rounded border border-white/[0.07] bg-[#141311] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                                Assigned Stand / Brand
                              </label>
                              <select
                                value={editBrandId}
                                onChange={(e) => setEditBrandId(e.target.value)}
                                className="w-full rounded border border-white/[0.07] bg-[#141311] px-2.5 py-1.5 text-xs text-zinc-100 focus:border-[#726E97] focus:outline-none"
                              >
                                <option value="">Unassigned</option>
                                {brands.map((b) => (
                                  <option key={b.id} value={b.id}>
                                    {b.name}
                                  </option>
                                ))}
                              </select>
                            </div>

                            {editError && (
                              <div className="rounded border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-[11px] text-rose-300">
                                {editError}
                              </div>
                            )}

                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={cancelEditingSource}
                                className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] px-2.5 py-1 text-xs text-zinc-300 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={editSaving}
                                className="inline-flex cursor-pointer items-center gap-1 rounded-none border border-white/[0.09] bg-[#726E97] px-3 py-1 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6] disabled:opacity-50"
                              >
                                <Check
                                  className="h-3.5 w-3.5"
                                  strokeWidth={1.5}
                                />
                                {editSaving ? "Saving..." : "Save"}
                              </button>
                            </div>
                          </form>
                        ) : (
                          <div className="space-y-2">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2">
                                  <span
                                    className={`h-2 w-2 shrink-0 rounded-full ${cameraStatusDot(
                                      cam.state,
                                    )}`}
                                  />
                                  <span className="truncate text-xs font-semibold text-zinc-100">
                                    {cam.name}
                                  </span>
                                </div>
                                {cam.description && (
                                  <p className="mt-1 line-clamp-2 text-xs text-zinc-400">
                                    {cam.description}
                                  </p>
                                )}
                              </div>

                              <span
                                className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[10px] tabular-nums ${
                                  isLive
                                    ? "border-[#80D39B]/40 bg-[#80D39B]/15 text-[#80D39B]"
                                    : "border-white/[0.06] bg-[#141311] text-zinc-500"
                                }`}
                              >
                                {isLive ? "ON" : "OFF"}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <span
                                className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] ${
                                  assignedBrand
                                    ? "border-[#726E97]/50 bg-[#726E97]/15 text-zinc-200"
                                    : "border-white/[0.06] bg-[#141311] text-zinc-500"
                                }`}
                              >
                                {assignedBrand ?? "Unassigned"}
                              </span>

                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => startEditingSource(cam)}
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-none border border-white/[0.09] bg-[#252320] px-2 py-1 text-xs text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] disabled:opacity-50"
                                >
                                  <Pencil
                                    className="h-3 w-3 text-zinc-400"
                                    strokeWidth={1.5}
                                  />
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() =>
                                    void handleDeleteSource(cam.id)
                                  }
                                  className="inline-flex cursor-pointer items-center gap-1 rounded-none border border-white/[0.09] bg-[#252320] px-2 py-1 text-xs text-zinc-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] hover:text-rose-300 disabled:opacity-50"
                                >
                                  <Trash2
                                    className="h-3 w-3"
                                    strokeWidth={1.5}
                                  />
                                  Remove
                                </button>
                              </div>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* MIDDLE & RIGHT SIDE (lg:col-span-8): 2-Column Monitor Cards Grid */}
                <div className="p-4 lg:col-span-8">
                  <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                    {cctvSources.map((cam) => {
                      const isLive = cam.state === "live";
                      const isBusy = busySourceId === cam.id;
                      const assignedBrand = resolveBrandName(cam, brands);

                      return (
                        <div
                          key={cam.id}
                          className="flex flex-col overflow-hidden rounded-lg border border-white/[0.06] bg-[#141311]"
                        >
                          {/* Camera Card Header */}
                          <div className="flex items-start justify-between gap-3 border-b border-white/[0.07] bg-[#1D1C1A] px-3 py-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${cameraStatusDot(
                                    cam.state,
                                  )}`}
                                />
                                <span className="truncate text-xs font-semibold text-zinc-100">
                                  {cam.name}
                                </span>
                                <span
                                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                                    assignedBrand
                                      ? "border-[#726E97]/50 bg-[#726E97]/15 text-zinc-200"
                                      : "border-white/[0.06] bg-[#141311] text-zinc-500"
                                  }`}
                                >
                                  {assignedBrand ?? "Unassigned"}
                                </span>
                              </div>
                              {cam.description && (
                                <p className="mt-1 truncate text-[11px] text-zinc-400">
                                  {cam.description}
                                </p>
                              )}
                            </div>

                            {/* Crisp On/Off Toggle Switch */}
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="font-mono text-[10px] tabular-nums text-zinc-400">
                                {isLive ? "ON" : "OFF"}
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={isLive}
                                aria-label={`Toggle ${cam.name} ${isLive ? "off" : "on"}`}
                                disabled={isBusy}
                                onClick={() =>
                                  void handleToggleCameraSwitch(cam)
                                }
                                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-none border transition-colors duration-150 focus:outline-none disabled:opacity-50 ${
                                  isLive
                                    ? "border-[#80D39B]/60 bg-[#80D39B]/35"
                                    : "border-white/[0.09] bg-[#141311]"
                                }`}
                              >
                                <span
                                  className={`inline-block h-3.5 w-3.5 transform bg-zinc-100 transition-transform ${
                                    isLive
                                      ? "translate-x-4"
                                      : "translate-x-0.5"
                                  }`}
                                />
                              </button>
                            </div>
                          </div>

                          {/* Camera Card Body: LiveVideoMonitor when ON, STANDBY frame when OFF */}
                          {isLive ? (
                            <div className="p-2">
                              <LiveVideoMonitor
                                mode={
                                  isPlayableArchiveVideo(cam)
                                    ? "archive"
                                    : "webcam"
                                }
                                source={cam}
                                brandId={cam.brand_id || undefined}
                                brandName={assignedBrand || undefined}
                                onDetection={() => void fetchAll()}
                                onSourceUpdated={(upd) =>
                                  setSources((prev) =>
                                    prev.map((s) =>
                                      s.id === upd.id ? upd : s,
                                    ),
                                  )
                                }
                              />
                            </div>
                          ) : (
                            <div className="flex min-h-[240px] flex-1 flex-col items-center justify-center gap-3 bg-[#141311] p-6 text-center">
                              <div className="flex h-10 w-10 items-center justify-center rounded-none border border-white/[0.06] bg-[#1D1C1A]">
                                <Camera
                                  className="h-4 w-4 text-zinc-500"
                                  strokeWidth={1.5}
                                />
                              </div>
                              <div className="space-y-1">
                                <div className="font-mono text-[11px] font-semibold tracking-wider text-zinc-400">
                                  STANDBY / CAMERA OFF
                                </div>
                                <div className="text-xs font-medium text-zinc-200">
                                  {cam.name}
                                </div>
                                {cam.description && (
                                  <div className="text-[11px] text-zinc-400">
                                    {cam.description}
                                  </div>
                                )}
                                <div className="font-mono text-[11px] text-zinc-500">
                                  Stand: {assignedBrand ?? "Unassigned"}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() =>
                                  void handleToggleCameraSwitch(cam)
                                }
                                className="inline-flex cursor-pointer items-center gap-1.5 rounded-none border border-white/[0.09] bg-[#726E97] px-3 py-1.5 font-mono text-[11px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6] disabled:opacity-50"
                              >
                                Turn Camera ON
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
      </section>

      {/* 2-Tab CV Console */}
      <section className="overflow-hidden rounded-lg border border-white/[0.07] border-t-2 border-t-[#726E97] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
        {/* Tab Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#141311] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            {(
              [
                { id: "live", label: "Live CCTV & Webcam", icon: Camera },
                {
                  id: "archive",
                  label: "Archive Footage & Upload",
                  icon: Upload,
                },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const isSelected = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.09] px-3 py-2 text-xs font-medium shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 ${
                    isSelected
                      ? "bg-[#726E97] text-white hover:bg-[#807CA6]"
                      : "bg-[#252320] text-zinc-100 hover:bg-[#2F2D29]"
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.5} />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {status?.engine_mode && (
            <span className="hidden rounded border border-white/[0.06] bg-[#1D1C1A] px-2 py-1 font-mono text-[11px] tabular-nums text-zinc-400 md:inline-block">
              Engine: {status.engine_mode}
            </span>
          )}
        </div>

        {/* TAB 1: Live CCTV & Webcam */}
        {activeTab === "live" && (
          <div className="grid grid-cols-1 divide-y divide-white/[0.06] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Left Sidebar: Camera Config & Attribution */}
            <div className="space-y-4 p-4 lg:col-span-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Video className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                  <span className="text-xs font-medium text-zinc-100">
                    Live webcam &amp; CCTV monitor
                  </span>
                </div>
                <span className="rounded border border-white/[0.06] bg-[#141311] px-2 py-1 font-mono text-[11px] text-zinc-400 tabular-nums">
                  1.5s auto-scan
                </span>
              </div>

              <div className="space-y-3">
                <div>
                  <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                    Camera label
                  </label>
                  <input
                    type="text"
                    value={cameraLabel}
                    onChange={(e) => setCameraLabel(e.target.value)}
                    placeholder="Main Stage Webcam"
                    className="w-full rounded border border-white/[0.07] bg-[#141311] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                    Stand crowd attribution (optional)
                  </label>
                  <select
                    value={cameraStandBrandId}
                    onChange={(e) => setCameraStandBrandId(e.target.value)}
                    className="w-full rounded border border-white/[0.07] bg-[#141311] px-3 py-2 text-xs text-zinc-100 focus:border-[#726E97] focus:outline-none"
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

              <button
                type="button"
                onClick={openAddCameraModal}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-1.5 rounded-none border border-white/[0.09] bg-[#726E97] px-3 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6]"
              >
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                Add New Camera
              </button>
            </div>

            {/* Right: Compact LiveVideoMonitor Preview */}
            <div className="p-4 lg:col-span-8">
              <div className="mx-auto max-w-2xl">
                <LiveVideoMonitor
                  mode="webcam"
                  source={webcamSourceObj}
                  brandId={cameraStandBrandId || undefined}
                  brandName={selectedWebcamBrandName}
                  onDetection={() => void fetchAll()}
                  onSourceUpdated={(upd) =>
                    setSources((prev) =>
                      prev.map((s) => (s.id === upd.id ? upd : s)),
                    )
                  }
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: Archive Footage & Upload */}
        {activeTab === "archive" && (
          <div className="grid grid-cols-1 divide-y divide-white/[0.06] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Left: Upload CCTV Video (MP4/MOV) or Snapshot */}
            <div className="space-y-3 p-4 lg:col-span-4">
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                <span className="text-xs font-medium text-zinc-100">
                  Upload CCTV video / frame
                </span>
              </div>
              <p className="text-xs text-zinc-400">
                Upload recorded venue footage (MP4, MOV, WEBM) or a still frame
                (JPG, PNG). Frames are sampled, saved to uploads, and annotated
                evidence is stored for inspection.
              </p>

              <form
                onSubmit={(e) => void handleCctvUpload(e)}
                className="space-y-3"
              >
                <div>
                  <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                    Video or image file
                  </label>
                  <label className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-white/[0.07] bg-[#141311] px-3 py-4 text-center transition-colors duration-150 hover:border-[#726E97]">
                    <Upload
                      className="h-4 w-4 text-zinc-400"
                      strokeWidth={1.5}
                    />
                    <span className="mt-2 text-xs text-zinc-100">
                      {cctvFile
                        ? cctvFile.name
                        : "Choose MP4, MOV, JPG, or PNG"}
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
                    className="w-full rounded border border-white/[0.07] bg-[#141311] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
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
                    className="w-full rounded border border-white/[0.07] bg-[#141311] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={cctvUploading}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-none border border-white/[0.09] bg-[#726E97] px-4 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6] disabled:opacity-50"
                >
                  <Upload className="h-4 w-4" strokeWidth={1.5} />
                  {cctvUploading
                    ? "Uploading & Scanning..."
                    : "Upload & Analyze CCTV Media"}
                </button>
              </form>

              {cctvNotice && (
                <div
                  className={`rounded-md border px-3 py-2 text-xs ${
                    cctvNotice.tone === "error"
                      ? "border-rose-500/40 bg-rose-500/10 text-rose-300"
                      : "border-[#80D39B]/40 bg-[#80D39B]/10 text-[#80D39B]"
                  }`}
                >
                  {cctvNotice.text}
                </div>
              )}
            </div>

            {/* Right: Archive Video Live Detection Player */}
            <div className="space-y-3 p-4 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Video className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                  <span className="text-xs font-medium text-zinc-100">
                    Archive Video Live Detection
                  </span>
                  <span className="rounded border border-white/[0.06] bg-[#141311] px-2 py-1 font-mono text-[11px] text-zinc-400 tabular-nums">
                    {archiveVideos.length} clip
                    {archiveVideos.length === 1 ? "" : "s"}
                  </span>
                </div>

                {archiveVideos.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    {archiveVideos.map((clip) => {
                      const isSelected = selectedArchive?.id === clip.id;
                      return (
                        <button
                          key={clip.id}
                          type="button"
                          onClick={() => setSelectedArchiveId(clip.id)}
                          className={`cursor-pointer rounded-none border border-white/[0.09] px-3 py-1.5 font-mono text-[11px] shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 ${
                            isSelected
                              ? "bg-[#726E97] text-white"
                              : "bg-[#252320] text-zinc-400 hover:bg-[#2F2D29] hover:text-zinc-100"
                          }`}
                        >
                          {clip.name}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {selectedArchive ? (
                <LiveVideoMonitor
                  key={selectedArchive.id}
                  mode="archive"
                  source={selectedArchive}
                  brandId={
                    selectedArchive.brand_id || cameraStandBrandId || undefined
                  }
                  brandName={
                    resolveBrandName(selectedArchive, brands) ||
                    selectedWebcamBrandName
                  }
                  onDetection={() => void fetchAll()}
                  onSourceUpdated={(upd) =>
                    setSources((prev) =>
                      prev.map((s) => (s.id === upd.id ? upd : s)),
                    )
                  }
                />
              ) : (
                <div className="rounded border border-dashed border-white/[0.07] bg-[#141311] px-4 py-12 text-center text-xs text-zinc-500">
                  No uploaded archive videos (.mp4, .mov, .webm, .m4v) yet.
                  Upload a recorded CCTV clip on the left to run live
                  bounding-box detection, 4-corner stand perimeter, and
                  5s/15s/30s dwell-time counting.
                </div>
              )}
            </div>
          </div>
        )}

      </section>

      {/* Live Detection Stream Table */}
      <section className="overflow-hidden rounded-lg border border-white/[0.07] border-t-2 border-t-[#7F557D] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.07] bg-[#141311] px-4 py-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
            <span className="text-xs font-medium text-zinc-100">
              Live detection stream
            </span>
            <span className="rounded border border-white/[0.06] bg-[#1D1C1A] px-2 py-1 font-mono text-[11px] text-zinc-400 tabular-nums">
              {filteredDetections.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={kindFilter}
              onChange={(e) =>
                setKindFilter(e.target.value as DetectionKind | "all")
              }
              className="rounded border border-white/[0.07] bg-[#1D1C1A] px-2 py-1 font-mono text-[11px] text-zinc-100 focus:border-[#726E97] focus:outline-none"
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
              className="max-w-[180px] rounded border border-white/[0.07] bg-[#1D1C1A] px-2 py-1 font-mono text-[11px] text-zinc-100 focus:border-[#726E97] focus:outline-none"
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
              <tr className="border-b border-white/[0.07] bg-[#141311] font-mono text-[11px] text-zinc-400">
                <th className="px-4 py-2">Time</th>
                <th className="px-4 py-2">Brand</th>
                <th className="px-4 py-2">Signal</th>
                <th className="px-4 py-2">Metric</th>
                <th className="px-4 py-2">Confidence</th>
                <th className="px-4 py-2">Source / Detail</th>
                <th className="px-4 py-2 text-right">Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {filteredDetections.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-xs text-zinc-500"
                  >
                    Waiting for CV detection events on{" "}
                    <code className="text-zinc-400">/ws/events</code>. Start a
                    live webcam, upload archive footage, or turn on a CCTV
                    camera in Active Sources.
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
                      className="transition-colors duration-150 hover:bg-[#252320]/50"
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
                          <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[#141311]">
                            <div
                              className="h-full bg-[#726E97]"
                              style={{
                                width: `${Math.min(100, Math.max(0, confPct))}%`,
                              }}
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
                            className="inline-flex cursor-pointer items-center gap-1 rounded-none border border-white/[0.09] bg-[#252320] px-2 py-1 text-xs text-zinc-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
                          >
                            <Eye
                              className="h-4 w-4 text-zinc-400"
                              strokeWidth={1.5}
                            />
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

      {/* Add New CCTV Camera Modal */}
      {addCameraOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setAddCameraOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-lg border border-white/[0.07] border-t-2 border-t-[#726E97] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_25px_50px_-12px_rgba(0,0,0,0.6)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#141311] px-4 py-3">
              <div className="flex items-center gap-2">
                <Camera className="h-4 w-4 text-zinc-300" strokeWidth={1.5} />
                <span className="text-sm font-semibold text-zinc-100">
                  Add New CCTV Camera
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAddCameraOpen(false)}
                className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] p-1 text-zinc-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] hover:text-zinc-100"
                aria-label="Close add camera modal"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleCreateCamera(e)}
              className="space-y-4 p-4"
            >
              <div>
                <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                  Camera Name / Label
                </label>
                <input
                  type="text"
                  value={newCamName}
                  onChange={(e) => setNewCamName(e.target.value)}
                  placeholder="e.g. Booth A Overhead Cam"
                  className="w-full rounded border border-white/[0.07] bg-[#141311] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                  Description
                </label>
                <input
                  type="text"
                  value={newCamDescription}
                  onChange={(e) => setNewCamDescription(e.target.value)}
                  placeholder="Optional zone, angle, or hardware notes"
                  className="w-full rounded border border-white/[0.07] bg-[#141311] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                  Stream URL
                </label>
                <input
                  type="text"
                  value={newCamUrl}
                  onChange={(e) => setNewCamUrl(e.target.value)}
                  placeholder="webcam://local-browser"
                  className="w-full rounded border border-white/[0.07] bg-[#141311] px-3 py-2 font-mono text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[11px] text-zinc-400">
                  Assigned Stand / Brand
                </label>
                <select
                  value={newCamBrandId}
                  onChange={(e) => setNewCamBrandId(e.target.value)}
                  className="w-full rounded border border-white/[0.07] bg-[#141311] px-3 py-2 text-xs text-zinc-100 focus:border-[#726E97] focus:outline-none"
                >
                  <option value="">Unassigned</option>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between rounded border border-white/[0.06] bg-[#141311] px-3 py-2.5">
                <div>
                  <div className="text-xs font-medium text-zinc-100">
                    Active on creation
                  </div>
                  <div className="font-mono text-[11px] text-zinc-500">
                    {newCamActive ? "State: live" : "State: idle (standby)"}
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={newCamActive}
                  onClick={() => setNewCamActive((v) => !v)}
                  className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-none border transition-colors duration-150 focus:outline-none ${
                    newCamActive
                      ? "border-[#80D39B]/60 bg-[#80D39B]/35"
                      : "border-white/[0.09] bg-[#1D1C1A]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform bg-zinc-100 transition-transform ${
                      newCamActive ? "translate-x-4" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>

              {newCamError && (
                <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                  {newCamError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-white/[0.07] pt-3">
                <button
                  type="button"
                  onClick={() => setAddCameraOpen(false)}
                  className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] px-3 py-2 text-xs font-medium text-zinc-200 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={newCamSubmitting}
                  className="inline-flex cursor-pointer items-center gap-1.5 rounded-none border border-white/[0.09] bg-[#726E97] px-4 py-2 text-xs font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#807CA6] disabled:opacity-50"
                >
                  <Plus className="h-4 w-4" strokeWidth={1.5} />
                  {newCamSubmitting ? "Creating..." : "Create Camera"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Evidence Snapshot Lightbox Modal */}
      {lightboxEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
          onClick={() => setLightboxEvent(null)}
        >
          <div
            className="w-full max-w-3xl overflow-hidden rounded-lg border border-white/[0.07] border-t-2 border-t-[#726E97] bg-[#1D1C1A] shadow-[inset_0_1px_0_rgba(255,255,255,0.05),0_25px_50px_-12px_rgba(0,0,0,0.6)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.07] bg-[#141311] px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Eye className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
                <span className="text-sm font-semibold text-zinc-100">
                  Evidence Snapshot —{" "}
                  {lightboxEvent.brand_name || lightboxEvent.brand_id}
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
                className="cursor-pointer rounded-none border border-white/[0.09] bg-[#252320] p-1 text-zinc-400 shadow-[inset_0_1px_0_rgba(255,255,255,0.14)] transition-colors duration-150 hover:bg-[#2F2D29] hover:text-zinc-100"
                aria-label="Close evidence preview"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="bg-[#141311] p-4">
              {lightboxEvent.evidence_url ? (
                <img
                  src={lightboxEvent.evidence_url}
                  alt={`Evidence for ${lightboxEvent.brand_name || lightboxEvent.brand_id}`}
                  className="mx-auto max-h-[60vh] w-full rounded border border-white/[0.06] object-contain"
                />
              ) : (
                <div className="py-12 text-center font-mono text-xs text-zinc-500">
                  No snapshot image attached.
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-white/[0.07] bg-[#141311] px-4 py-3 font-mono text-[11px] sm:grid-cols-4">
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
              <div className="border-t border-white/[0.07] bg-[#1D1C1A] px-4 py-3 text-xs text-zinc-400">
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
