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
  Lock,
  Monitor,
  Pencil,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Video,
  Wifi,
  X,
} from "lucide-react";
import type {
  BrandProgress,
  CameraRole,
  DetectionEvent,
  DetectionKind,
  MediaSource,
  QuotaStatus,
  SourceState,
  SourceType,
  TestStreamResponse,
} from "../types/contracts";
import { LiveVideoMonitor } from "../components/LiveVideoMonitor";
import {
  RemoteStreamPreview,
  isRemoteLiveStream,
} from "../components/RemoteStreamPreview";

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
      return "bg-[#22C98B]";
    case "error":
      return "bg-[#FF5757]";
    case "paused":
    case "idle":
      return "bg-[#B8B8BE]";
  }
}

function kindBadgeClass(kind: DetectionKind): string {
  switch (kind) {
    case "logo_screentime":
      return "border-[#FFBE32]/40 bg-[#FFBE32]/15 text-[#FFBE32]";
    case "audio_shoutout":
      return "border-[#FFE0A3]/40 bg-[#FFE0A3]/15 text-[#FFE0A3]";
    case "stand_people":
      return "border-[#FF874D]/40 bg-[#FF874D]/15 text-[#FF874D]";
    case "social_mention":
      return "border-[#22C98B]/40 bg-[#22C98B]/15 text-[#22C98B]";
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

function formatPreviewDataUrl(b64: string | null): string | null {
  if (!b64) return null;
  return b64.startsWith("data:") ? b64 : `data:image/jpeg;base64,${b64}`;
}

async function runStreamConnectionTest(
  rawUrl: string,
): Promise<TestStreamResponse> {
  const url = rawUrl.trim();
  if (!url) {
    return {
      ok: false,
      width: 0,
      height: 0,
      fps: 0,
      preview_jpeg_b64: null,
      error: "Enter a stream URL to test.",
    };
  }
  try {
    const res = await fetch("/api/cv/sources/test-stream", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
    });
    const data = (await res.json()) as Partial<TestStreamResponse> & {
      detail?: string;
    };
    if (!res.ok) {
      return {
        ok: false,
        width: 0,
        height: 0,
        fps: 0,
        preview_jpeg_b64: null,
        error: data.error || data.detail || `Stream test failed (${res.status}).`,
      };
    }
    return {
      ok: Boolean(data.ok),
      width: typeof data.width === "number" ? data.width : 0,
      height: typeof data.height === "number" ? data.height : 0,
      fps: typeof data.fps === "number" ? data.fps : 0,
      preview_jpeg_b64:
        typeof data.preview_jpeg_b64 === "string" ? data.preview_jpeg_b64 : null,
      error: typeof data.error === "string" ? data.error : null,
    };
  } catch {
    return {
      ok: false,
      width: 0,
      height: 0,
      fps: 0,
      preview_jpeg_b64: null,
      error: "Network error reaching /api/cv/sources/test-stream.",
    };
  }
}

export function ComputerVisionPage() {
  // Core CV + Brand state
  const [status, setStatus] = useState<CvStatusResponse | null>(null);
  const [brands, setBrands] = useState<BrandProgress[]>([]);
  const [sources, setSources] = useState<MediaSource[]>([]);
  const [detections, setDetections] = useState<DetectionEvent[]>([]);
  const [quota, setQuota] = useState<QuotaStatus | null>(null);
  const [quotaNotice, setQuotaNotice] = useState<string | null>(null);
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
  const [newCamRole, setNewCamRole] = useState<CameraRole>("stand");
  const [newCamBrandId, setNewCamBrandId] = useState("");
  const [newCamActive, setNewCamActive] = useState(true);
  const [newCamSubmitting, setNewCamSubmitting] = useState(false);
  const [newCamError, setNewCamError] = useState<string | null>(null);
  const [newCamTesting, setNewCamTesting] = useState(false);
  const [newCamTestResult, setNewCamTestResult] =
    useState<TestStreamResponse | null>(null);

  // Active Sources inline edit & mutation state
  const [busySourceId, setBusySourceId] = useState<string | null>(null);
  const [editingSourceId, setEditingSourceId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editDescription, setEditDescription] = useState("");
  const [editUrl, setEditUrl] = useState("");
  const [editRole, setEditRole] = useState<CameraRole>("stand");
  const [editBrandId, setEditBrandId] = useState("");
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const [editTesting, setEditTesting] = useState(false);
  const [editTestResult, setEditTestResult] =
    useState<TestStreamResponse | null>(null);

  const fetchQuota = useCallback(async () => {
    try {
      const res = await fetch("/api/cv/sources/quota");
      if (res.ok) {
        const qData = (await res.json()) as QuotaStatus;
        setQuota(qData);
      } else if (res.status === 404) {
        setQuota(null);
      }
    } catch {
      // Keep existing quota state if unreachable
    }
  }, []);

  // Fetch all CV & brand data
  const fetchAll = useCallback(async () => {
    try {
      const [statusRes, sourcesRes, detectionsRes, brandsRes, quotaRes] =
        await Promise.all([
          fetch("/api/cv/status"),
          fetch("/api/cv/sources"),
          fetch("/api/cv/detections?limit=60"),
          fetch("/api/status/brands"),
          fetch("/api/cv/sources/quota"),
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
      if (quotaRes.ok) {
        const qData = (await quotaRes.json()) as QuotaStatus;
        setQuota(qData);
        if (qData.can_add) {
          setQuotaNotice(null);
        }
      } else if (quotaRes.status === 404) {
        setQuota(null);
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
            void fetchQuota();
          } else if (msg.type === "cv.source_deleted") {
            const deletedId = msg.payload["source_id"];
            if (typeof deletedId === "string") {
              setSources((prev) => prev.filter((s) => s.id !== deletedId));
              setDetections((prev) =>
                prev.filter((d) => d.source_id !== deletedId),
              );
            }
            void fetchQuota();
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
  }, [fetchQuota]);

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

  const isQuotaFull =
    quota !== null &&
    (!quota.can_add ||
      (quota.max_cameras !== null && quota.used >= quota.max_cameras));

  // Add New CCTV Camera modal handlers
  const openAddCameraModal = () => {
    if (isQuotaFull) {
      setQuotaNotice(
        `Pilot camera limit reached (${quota?.used ?? 0} / ${quota?.max_cameras ?? 5} slots). Turn off a camera or upgrade your plan to add more.`,
      );
      return;
    }
    setNewCamName("");
    setNewCamDescription("");
    setNewCamUrl("webcam://local-browser");
    setNewCamRole("stand");
    setNewCamBrandId("");
    setNewCamActive(true);
    setNewCamError(null);
    setNewCamTesting(false);
    setNewCamTestResult(null);
    setAddCameraOpen(true);
  };

  const handleTestNewCameraStream = async () => {
    setNewCamTesting(true);
    setNewCamTestResult(null);
    try {
      const result = await runStreamConnectionTest(newCamUrl);
      setNewCamTestResult(result);
    } finally {
      setNewCamTesting(false);
    }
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
          role: newCamRole,
          brand_id: newCamBrandId || null,
          state: newCamActive ? "live" : "idle",
        }),
      });
      const data = (await res.json()) as MediaSource & { detail?: string };
      if (!res.ok) {
        setNewCamError(data.detail || "Failed to create camera source.");
        if (res.status === 403) {
          void fetchQuota();
        }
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
    if (!isLive && isQuotaFull) {
      setQuotaNotice(
        `Pilot camera limit reached (${quota?.used ?? 0} / ${quota?.max_cameras ?? 5} slots). Turn off an active camera or upgrade your plan to activate "${cam.name}".`,
      );
      return;
    }
    setBusySourceId(cam.id);
    setQuotaNotice(null);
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
      } else if (res.status === 403) {
        const errData = (await res.json().catch(() => ({}))) as {
          detail?: string;
        };
        setQuotaNotice(
          errData.detail ||
            "Pilot camera slot limit reached. Turn off another camera or upgrade your plan.",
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
    setEditUrl(cam.url ?? "");
    setEditRole(cam.role === "stage" ? "stage" : "stand");
    setEditBrandId(cam.brand_id ?? "");
    setEditError(null);
    setEditTesting(false);
    setEditTestResult(null);
  };

  const cancelEditingSource = () => {
    setEditingSourceId(null);
    setEditError(null);
    setEditTesting(false);
    setEditTestResult(null);
  };

  const handleTestEditCameraStream = async () => {
    setEditTesting(true);
    setEditTestResult(null);
    try {
      const result = await runStreamConnectionTest(editUrl);
      setEditTestResult(result);
    } finally {
      setEditTesting(false);
    }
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
          url: editUrl.trim() || null,
          role: editRole,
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
      role: "stand",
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
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#222222]/10 pb-6">
        <div className="flex items-center gap-4">
          <div className="flex h-10 w-10 items-center justify-center rounded-none border border-white/[0.08] bg-[#303033] text-[#F5A000] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
            <Camera className="h-4 w-4" strokeWidth={1.5} />
          </div>
          <div>
            <div className="flex items-center gap-4">
              <h1 className="text-2xl font-semibold tracking-tight text-[#222222]">
                Computer Vision Control Hub
              </h1>
              <span
                className={`inline-flex items-center gap-2 rounded border px-2 py-1 font-mono text-[11px] tabular-nums ${
                  wsLive
                    ? "border-[#22C98B]/40 bg-[#303033] text-[#22C98B]"
                    : "border-white/[0.08] bg-[#303033] text-[#B8B8BE]"
                }`}
              >
                <span
                  className={`h-2 w-2 rounded-full ${
                    wsLive ? "bg-[#22C98B]" : "bg-[#B8B8BE]"
                  }`}
                />
                {wsLive ? "WS live" : "Connecting"}
              </span>
            </div>
            <p className="mt-1 text-xs text-[#55555C]">
              Multi-source sponsor ingestion across live CCTV &amp; webcam feeds,
              recorded archive footage, and fleet camera controls.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void fetchAll()}
            className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors duration-150 hover:bg-[#3D3D41]"
          >
            <RefreshCw className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
            Sync
          </button>
          <Link
            to="/"
            className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors duration-150 hover:bg-[#3D3D41]"
          >
            <ArrowLeft className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
            Main Dash
          </Link>
        </div>
      </div>

      {/* Zero-Brands Banner */}
      {showZeroBrandsBanner && (
        <div className="flex flex-col justify-between gap-4 rounded-lg border border-white/[0.08] border-t-2 border-t-[#FF874D] bg-[#303033] px-4 py-4 shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] sm:flex-row sm:items-center">
          <div className="flex items-start gap-4">
            <AlertTriangle
              className="mt-1 h-4 w-4 shrink-0 text-[#FF874D]"
              strokeWidth={1.5}
            />
            <div>
              <div className="text-xs font-semibold text-[#F8F8F8]">
                No partner brands registered yet
              </div>
              <p className="mt-1 text-xs text-[#B8B8BE]">
                CV detectors only emit detections for brands stored in SQLite.
                Add at least one sponsor brand (with keywords or logo) first.
              </p>
            </div>
          </div>
          <Link
            to="/status"
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-4 py-2 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247]"
          >
            <ShieldCheck className="h-4 w-4" strokeWidth={1.5} />
            Open Brands
            <ExternalLink className="h-4 w-4" strokeWidth={1.5} />
          </Link>
        </div>
      )}

      {/* Telemetry KPI Strip */}
      <section className="grid grid-cols-2 divide-y divide-white/[0.08] overflow-hidden rounded-lg border border-white/[0.08] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <div className="border-b-2 border-b-[#F5A000] p-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-[#B8B8BE]">
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#F5A000]" />
              Sources
            </span>
            <span className="text-[#B8B8BE]">Total</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#F8F8F8] tabular-nums">
            {status?.sources_count ?? sources.length}
          </div>
        </div>

        <div className="border-b-2 border-b-[#22C98B] p-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-[#B8B8BE]">
            <span className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  activeSourcesCount > 0 ? "bg-[#22C98B]" : "bg-[#B8B8BE]"
                }`}
              />
              Active feeds
            </span>
            <span className="text-[#B8B8BE]">Live</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#F8F8F8] tabular-nums">
            {status?.active_count ?? activeSourcesCount}
          </div>
        </div>

        <div className="border-b-2 border-b-[#FFBE32] p-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-[#B8B8BE]">
            <span className="flex items-center gap-2">
              <span className="h-2 w-2 rounded-full bg-[#FFBE32]" />
              Detections
            </span>
            <span className="text-[#B8B8BE]">Logged</span>
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-[#F8F8F8] tabular-nums">
            {status?.detection_count ?? detections.length}
          </div>
        </div>

        <div className="border-b-2 border-b-[#FFE0A3] p-4">
          <div className="flex items-center justify-between font-mono text-[11px] text-[#B8B8BE]">
            <span className="flex items-center gap-2">
              <span
                className={`h-2 w-2 rounded-full ${
                  liveCctvCount > 0 ? "bg-[#22C98B]" : "bg-[#B8B8BE]"
                }`}
              />
              CCTV fleet
            </span>
            <span className="font-mono text-[#B8B8BE] tabular-nums">
              {registeredBrandsCount} brand{registeredBrandsCount === 1 ? "" : "s"}
            </span>
          </div>
          <div className="mt-2 flex items-baseline gap-2 font-mono text-2xl font-semibold text-[#F8F8F8] tabular-nums">
            <span>{cctvSources.length}</span>
            <span className="text-[11px] font-normal text-[#B8B8BE] tabular-nums">
              · {liveCctvCount} live
            </span>
          </div>
        </div>
      </section>

      {/* Active Sources — CCTV Fleet Control Room (Always Visible) */}
      <section className="overflow-hidden rounded-lg border border-white/[0.08] border-t-2 border-t-[#F5A000] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
        {/* Fleet Control Room Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/[0.08] bg-[#3D3D41] px-4 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <Monitor className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
            <span className="text-xs font-medium text-[#F8F8F8]">
              Active Sources — CCTV Fleet Control Room
            </span>
            <span className="rounded border border-white/[0.08] bg-[#303033] px-2 py-0.5 font-mono text-[11px] text-[#B8B8BE] tabular-nums">
              {liveCctvCount} live / {cctvSources.length} total
            </span>
            {quota && quota.max_cameras !== null && (
              <span
                className={`inline-flex items-center gap-1.5 rounded border px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
                  isQuotaFull
                    ? "border-[#FF5757]/50 bg-[#FF5757]/15 text-[#FF5757]"
                    : quota.used >= quota.max_cameras - 1
                      ? "border-[#FF874D]/50 bg-[#FF874D]/15 text-[#FF874D]"
                      : "border-[#F5A000]/45 bg-[#F5A000]/15 text-[#FFE0A3]"
                }`}
              >
                {isQuotaFull && (
                  <Lock className="h-3 w-3 shrink-0" strokeWidth={1.75} />
                )}
                {quota.used} / {quota.max_cameras} Pilot Camera Slots
              </span>
            )}
          </div>

          <button
            type="button"
            disabled={isQuotaFull}
            onClick={openAddCameraModal}
            title={
              isQuotaFull
                ? "Pilot camera slot limit reached — upgrade to add more cameras"
                : "Add a new CCTV or live stream camera"
            }
            className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1.5 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-[#303033] disabled:text-[#B8B8BE] disabled:opacity-70"
          >
            {isQuotaFull ? (
              <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
            ) : (
              <Plus className="h-4 w-4" strokeWidth={1.5} />
            )}
            Add New Camera
          </button>
        </div>

        {/* Pilot Camera Quota Full Upgrade Prompt */}
        {(isQuotaFull || quotaNotice) && (
          <div
            role="status"
            className="flex flex-col justify-between gap-4 border-b border-white/[0.08] bg-[#3D3D41]/75 px-4 py-3 sm:flex-row sm:items-center"
          >
            <div className="flex items-start gap-3">
              <Sparkles
                className="mt-0.5 h-4 w-4 shrink-0 text-[#F5A000]"
                strokeWidth={1.75}
              />
              <div>
                <div className="text-xs font-semibold text-[#F8F8F8]">
                  {isQuotaFull && quota?.max_cameras !== null
                    ? `Pilot limit reached (${quota?.used ?? 0} / ${quota?.max_cameras ?? 5} Pilot Camera Slots used)`
                    : "Camera slot limit reached"}
                </div>
                <p className="mt-0.5 text-xs text-[#B8B8BE]">
                  {quotaNotice ||
                    "Turn off an active camera to free a Pilot slot, or upgrade your SPONSURF plan to unlock unlimited multi-stage and stand cameras."}
                </p>
              </div>
            </div>
            <a
              href="mailto:pilot@sponsurf.ro?subject=SPONSURF%20Pilot%20Camera%20Upgrade"
              className="inline-flex shrink-0 items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1.5 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247]"
            >
              Upgrade Plan
              <ExternalLink className="h-3.5 w-3.5" strokeWidth={1.75} />
            </a>
          </div>
        )}

            {cctvSources.length === 0 ? (
              <div className="px-4 py-12 text-center">
                <Camera
                  className="mx-auto h-6 w-6 text-[#B8B8BE]"
                  strokeWidth={1.5}
                />
                <div className="mt-2 text-xs font-medium text-[#F8F8F8]">
                  No CCTV cameras registered yet
                </div>
                <p className="mt-1 text-xs text-[#B8B8BE]">
                  Add a camera source or upload recorded footage to manage your
                  CCTV fleet here.
                </p>
                <button
                  type="button"
                  disabled={isQuotaFull}
                  onClick={openAddCameraModal}
                  className="mt-4 inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-2 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-[#3D3D41] disabled:text-[#B8B8BE] disabled:opacity-70"
                >
                  {isQuotaFull ? (
                    <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                  ) : (
                    <Plus className="h-4 w-4" strokeWidth={1.5} />
                  )}
                  Add New Camera
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 divide-y divide-white/[0.08] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
                {/* LEFT SIDE (lg:col-span-4): All CCTV Cameras List + Inline Edit */}
                <div className="divide-y divide-white/[0.08] bg-[#303033] lg:col-span-4">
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
                            className="space-y-4 rounded border border-[#F5A000] bg-[#3D3D41] p-3"
                          >
                            <div className="flex items-center justify-between">
                              <span className="font-mono text-[11px] font-medium text-[#F8F8F8]">
                                Edit camera
                              </span>
                              <button
                                type="button"
                                onClick={cancelEditingSource}
                                className="cursor-pointer rounded-none border border-white/[0.08] bg-[#303033] p-1 text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
                                aria-label="Cancel edit"
                              >
                                <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                              </button>
                            </div>

                            <div>
                              <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                                Camera Name / Label
                              </label>
                              <input
                                type="text"
                                value={editName}
                                onChange={(e) => setEditName(e.target.value)}
                                className="w-full rounded border border-white/[0.08] bg-[#303033] px-2.5 py-1.5 text-xs text-[#F8F8F8] focus:border-[#F5A000] focus:outline-none"
                                required
                              />
                            </div>

                            <div>
                              <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                                Description
                              </label>
                              <input
                                type="text"
                                value={editDescription}
                                onChange={(e) =>
                                  setEditDescription(e.target.value)
                                }
                                placeholder="Optional location or angle notes"
                                className="w-full rounded border border-white/[0.08] bg-[#303033] px-2.5 py-1.5 text-xs text-[#F8F8F8] placeholder-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
                              />
                            </div>

                            <div>
                              <label className="mb-1 block text-[11px] text-[#B8B8BE]">
                                Stream URL
                              </label>
                              <div className="flex items-center gap-2">
                                <input
                                  type="text"
                                  value={editUrl}
                                  onChange={(e) => {
                                    setEditUrl(e.target.value);
                                    setEditTestResult(null);
                                  }}
                                  placeholder="rtsp://..., https://..., or webcam://local-browser"
                                  className="min-w-0 flex-1 rounded border border-white/[0.08] bg-[#303033] px-2.5 py-1.5 text-xs text-[#F8F8F8] placeholder-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
                                />
                                <button
                                  type="button"
                                  disabled={editTesting || !editUrl.trim()}
                                  onClick={() => void handleTestEditCameraStream()}
                                  className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-none border border-white/[0.12] bg-[#303033] px-2.5 py-1.5 text-[11px] font-medium text-[#F8F8F8] transition-colors duration-150 hover:border-[#F5A000] hover:text-[#F5A000] disabled:opacity-50"
                                >
                                  <Wifi className="h-3.5 w-3.5" strokeWidth={1.5} />
                                  {editTesting ? "Testing..." : "Test Connection"}
                                </button>
                              </div>

                              {editTestResult && (
                                <div
                                  className={`mt-2 rounded border p-2 text-[11px] ${
                                    editTestResult.ok
                                      ? "border-[#22C98B]/40 bg-[#303033] text-[#F8F8F8]"
                                      : "border-[#FF5757]/40 bg-[#FF5757]/10 text-[#FF5757]"
                                  }`}
                                >
                                  {editTestResult.ok ? (
                                    <>
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span className="inline-flex items-center gap-1.5 font-medium text-[#22C98B]">
                                          <span className="h-2 w-2 rounded-full bg-[#22C98B]" />
                                          Stream reachable
                                        </span>
                                        <span className="text-[#B8B8BE] tabular-nums">
                                          {editTestResult.width}×{editTestResult.height} ·{" "}
                                          {editTestResult.fps.toFixed(1)} FPS
                                        </span>
                                      </div>
                                      {formatPreviewDataUrl(
                                        editTestResult.preview_jpeg_b64,
                                      ) && (
                                        <img
                                          src={
                                            formatPreviewDataUrl(
                                              editTestResult.preview_jpeg_b64,
                                            )!
                                          }
                                          alt="Stream connection preview"
                                          className="mt-2 aspect-video w-full rounded border border-white/[0.08] bg-[#303033] object-cover"
                                        />
                                      )}
                                    </>
                                  ) : (
                                    <div>
                                      {editTestResult.error ||
                                        "Stream connection failed."}
                                    </div>
                                  )}
                                </div>
                              )}
                            </div>

                            <div>
                              <label className="mb-1 block text-[11px] text-[#B8B8BE]">
                                Camera Role
                              </label>
                              <select
                                value={editRole}
                                onChange={(e) =>
                                  setEditRole(e.target.value as CameraRole)
                                }
                                className="w-full rounded border border-white/[0.08] bg-[#303033] px-2.5 py-1.5 text-xs text-[#F8F8F8] focus:border-[#F5A000] focus:outline-none"
                              >
                                <option value="stand">
                                  Stand — People + Dwell
                                </option>
                                <option value="stage">
                                  Stage — Logos Only
                                </option>
                              </select>
                            </div>

                            <div>
                              <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                                Assigned Stand / Brand
                              </label>
                              <select
                                value={editBrandId}
                                onChange={(e) => setEditBrandId(e.target.value)}
                                className="w-full rounded border border-white/[0.08] bg-[#303033] px-2.5 py-1.5 text-xs text-[#F8F8F8] focus:border-[#F5A000] focus:outline-none"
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
                              <div className="rounded border border-[#FF5757]/40 bg-[#FF5757]/10 px-2.5 py-1.5 text-[11px] text-[#FF5757]">
                                {editError}
                              </div>
                            )}

                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={cancelEditingSource}
                                className="cursor-pointer rounded-none border border-white/[0.08] bg-[#303033] px-2.5 py-1 text-xs text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
                              >
                                Cancel
                              </button>
                              <button
                                type="submit"
                                disabled={editSaving}
                                className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:opacity-50"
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
                                  <span className="truncate text-xs font-semibold text-[#F8F8F8]">
                                    {cam.name}
                                  </span>
                                </div>
                                {cam.description && (
                                  <p className="mt-1 line-clamp-2 text-xs text-[#B8B8BE]">
                                    {cam.description}
                                  </p>
                                )}
                              </div>

                              <span
                                className={`shrink-0 rounded border px-2 py-0.5 font-mono text-[10px] tabular-nums ${
                                  isLive
                                    ? "border-[#22C98B]/40 bg-[#22C98B]/15 text-[#22C98B]"
                                    : "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]"
                                }`}
                              >
                                {isLive ? "ON" : "OFF"}
                              </span>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] ${
                                    assignedBrand
                                      ? "border-[#FFE0A3]/40 bg-[#FFE0A3]/15 text-[#FFE0A3]"
                                      : "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]"
                                  }`}
                                >
                                  {assignedBrand ?? "Unassigned"}
                                </span>
                                <span
                                  className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] ${
                                    cam.role === "stage"
                                      ? "border-[#FFBE32]/40 bg-[#FFBE32]/15 text-[#FFBE32]"
                                      : "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]"
                                  }`}
                                >
                                  {cam.role === "stage" ? "Stage" : "Stand"}
                                </span>
                              </div>

                              <div className="flex items-center gap-2">
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => startEditingSource(cam)}
                                  className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-2 py-1 text-xs text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F] disabled:opacity-50"
                                >
                                  <Pencil
                                    className="h-3 w-3 text-[#B8B8BE]"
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
                                  className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-2 py-1 text-xs text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#FF5757] disabled:opacity-50"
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
                          className="flex flex-col overflow-hidden rounded-lg border border-white/[0.08] bg-[#3D3D41]"
                        >
                          {/* Camera Card Header */}
                          <div className="flex items-start justify-between gap-4 border-b border-white/[0.08] bg-[#303033] px-3 py-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span
                                  className={`h-2 w-2 shrink-0 rounded-full ${cameraStatusDot(
                                    cam.state,
                                  )}`}
                                />
                                <span className="truncate text-xs font-semibold text-[#F8F8F8]">
                                  {cam.name}
                                </span>
                                <span
                                  className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${
                                    assignedBrand
                                      ? "border-[#FFE0A3]/40 bg-[#FFE0A3]/15 text-[#FFE0A3]"
                                      : "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]"
                                  }`}
                                >
                                  {assignedBrand ?? "Unassigned"}
                                </span>
                                <span
                                  className={`rounded border px-1.5 py-0.5 text-[10px] ${
                                    cam.role === "stage"
                                      ? "border-[#FFBE32]/40 bg-[#FFBE32]/15 text-[#FFBE32]"
                                      : "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]"
                                  }`}
                                >
                                  {cam.role === "stage" ? "Stage" : "Stand"}
                                </span>
                              </div>
                              {cam.description && (
                                <p className="mt-1 truncate text-[11px] text-[#B8B8BE]">
                                  {cam.description}
                                </p>
                              )}
                            </div>

                            {/* Crisp On/Off Toggle Switch */}
                            <div className="flex shrink-0 items-center gap-2">
                              <span className="font-mono text-[10px] tabular-nums text-[#B8B8BE]">
                                {isLive ? "ON" : "OFF"}
                              </span>
                              <button
                                type="button"
                                role="switch"
                                aria-checked={isLive}
                                aria-label={`Toggle ${cam.name} ${isLive ? "off" : "on"}`}
                                disabled={isBusy || (!isLive && isQuotaFull)}
                                title={
                                  !isLive && isQuotaFull
                                    ? "Pilot camera slot limit reached — turn off another camera or upgrade"
                                    : undefined
                                }
                                onClick={() =>
                                  void handleToggleCameraSwitch(cam)
                                }
                                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-none border transition-colors duration-150 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 ${
                                  isLive
                                    ? "border-[#22C98B]/60 bg-[#22C98B]/35"
                                    : "border-white/[0.08] bg-[#3D3D41]"
                                }`}
                              >
                                <span
                                  className={`inline-block h-3.5 w-3.5 transform bg-[#F8F8F8] transition-transform ${
                                    isLive
                                      ? "translate-x-4"
                                      : "translate-x-0.5"
                                  }`}
                                />
                              </button>
                            </div>
                          </div>

                          {/* Camera Card Body: Remote live stream or LiveVideoMonitor when ON, STANDBY frame when OFF */}
                          {isLive ? (
                            <div className="p-2">
                              {isRemoteLiveStream(cam) ? (
                                <RemoteStreamPreview
                                  source={cam}
                                  brandName={assignedBrand}
                                  editablePerimeter
                                  onSourceUpdated={(upd) =>
                                    setSources((prev) =>
                                      prev.map((s) =>
                                        s.id === upd.id ? upd : s,
                                      ),
                                    )
                                  }
                                />
                              ) : (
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
                              )}
                            </div>
                          ) : (
                            <div className="flex min-h-[240px] flex-1 flex-col items-center justify-center gap-4 bg-[#3D3D41] p-6 text-center">
                              <div className="flex h-10 w-10 items-center justify-center rounded-none border border-white/[0.08] bg-[#303033]">
                                <Camera
                                  className="h-4 w-4 text-[#B8B8BE]"
                                  strokeWidth={1.5}
                                />
                              </div>
                              <div className="space-y-2">
                                <div className="font-mono text-[11px] font-semibold tracking-wider text-[#B8B8BE]">
                                  STANDBY / CAMERA OFF
                                </div>
                                <div className="text-xs font-medium text-[#F8F8F8]">
                                  {cam.name}
                                </div>
                                {cam.description && (
                                  <div className="text-[11px] text-[#B8B8BE]">
                                    {cam.description}
                                  </div>
                                )}
                                <div className="font-mono text-[11px] text-[#B8B8BE]">
                                  Stand: {assignedBrand ?? "Unassigned"}
                                </div>
                              </div>
                              <button
                                type="button"
                                disabled={isBusy || isQuotaFull}
                                title={
                                  isQuotaFull
                                    ? "Pilot camera slot limit reached — turn off another camera or upgrade"
                                    : undefined
                                }
                                onClick={() =>
                                  void handleToggleCameraSwitch(cam)
                                }
                                className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-1.5 font-mono text-[11px] font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-[#303033] disabled:text-[#B8B8BE] disabled:opacity-70"
                              >
                                {isQuotaFull ? (
                                  <>
                                    <Lock className="h-3 w-3" strokeWidth={1.75} />
                                    Slot Limit Reached
                                  </>
                                ) : (
                                  "Turn Camera ON"
                                )}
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
      <section className="overflow-hidden rounded-lg border border-white/[0.08] border-t-2 border-t-[#F5A000] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
        {/* Tab Bar */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#3D3D41] px-4 py-3">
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
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-none border px-3 py-2 text-xs transition-colors duration-150 ${
                    isSelected
                      ? "border-[#F5A000] bg-[#F5A000] font-bold text-[#222222] hover:bg-[#FFC247]"
                      : "border-white/[0.08] bg-[#303033] font-medium text-[#F8F8F8] hover:bg-[#4A4A4F]"
                  }`}
                >
                  <Icon className="h-4 w-4" strokeWidth={1.5} />
                  {tab.label}
                </button>
              );
            })}
          </div>

          {status?.engine_mode && (
            <span className="hidden rounded border border-white/[0.08] bg-[#303033] px-2 py-1 font-mono text-[11px] tabular-nums text-[#B8B8BE] md:inline-block">
              Engine: {status.engine_mode}
            </span>
          )}
        </div>

        {/* TAB 1: Live CCTV & Webcam */}
        {activeTab === "live" && (
          <div className="grid grid-cols-1 divide-y divide-white/[0.08] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Left Sidebar: Camera Config & Attribution */}
            <div className="space-y-4 p-4 lg:col-span-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Video className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
                  <span className="text-xs font-medium text-[#F8F8F8]">
                    Live webcam &amp; CCTV monitor
                  </span>
                </div>
                <span className="rounded border border-white/[0.08] bg-[#3D3D41] px-2 py-1 font-mono text-[11px] text-[#B8B8BE] tabular-nums">
                  10 FPS track · 2 FPS logo
                </span>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                    Camera label
                  </label>
                  <input
                    type="text"
                    value={cameraLabel}
                    onChange={(e) => setCameraLabel(e.target.value)}
                    placeholder="Main Stage Webcam"
                    className="w-full rounded border border-white/[0.08] bg-[#3D3D41] px-3 py-2 text-xs text-[#F8F8F8] placeholder-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                    Stand crowd attribution (optional)
                  </label>
                  <select
                    value={cameraStandBrandId}
                    onChange={(e) => setCameraStandBrandId(e.target.value)}
                    className="w-full rounded border border-white/[0.08] bg-[#3D3D41] px-3 py-2 text-xs text-[#F8F8F8] focus:border-[#F5A000] focus:outline-none"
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
                disabled={isQuotaFull}
                title={
                  isQuotaFull
                    ? "Pilot camera slot limit reached — upgrade to add more cameras"
                    : undefined
                }
                onClick={openAddCameraModal}
                className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-3 py-2 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:cursor-not-allowed disabled:border-white/[0.08] disabled:bg-[#3D3D41] disabled:text-[#B8B8BE] disabled:opacity-70"
              >
                {isQuotaFull ? (
                  <Lock className="h-3.5 w-3.5" strokeWidth={1.75} />
                ) : (
                  <Plus className="h-4 w-4" strokeWidth={1.5} />
                )}
                {isQuotaFull ? "Pilot Camera Slots Full" : "Add New Camera"}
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
          <div className="grid grid-cols-1 divide-y divide-white/[0.08] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            {/* Left: Upload CCTV Video (MP4/MOV) or Snapshot */}
            <div className="space-y-4 p-4 lg:col-span-4">
              <div className="flex items-center gap-2">
                <Upload className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
                <span className="text-xs font-medium text-[#F8F8F8]">
                  Upload CCTV video / frame
                </span>
              </div>
              <p className="text-xs text-[#B8B8BE]">
                Upload recorded venue footage (MP4, MOV, WEBM) or a still frame
                (JPG, PNG). Frames are sampled, saved to uploads, and annotated
                evidence is stored for inspection.
              </p>

              <form
                onSubmit={(e) => void handleCctvUpload(e)}
                className="space-y-4"
              >
                <div>
                  <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                    Video or image file
                  </label>
                  <label className="flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-white/[0.12] bg-[#3D3D41] px-3 py-4 text-center transition-colors duration-150 hover:border-[#F5A000]">
                    <Upload
                      className="h-4 w-4 text-[#B8B8BE]"
                      strokeWidth={1.5}
                    />
                    <span className="mt-2 text-xs text-[#F8F8F8]">
                      {cctvFile
                        ? cctvFile.name
                        : "Choose MP4, MOV, JPG, or PNG"}
                    </span>
                    <span className="mt-1 font-mono text-[11px] text-[#B8B8BE] tabular-nums">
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
                  <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                    Source name (optional)
                  </label>
                  <input
                    type="text"
                    value={cctvName}
                    onChange={(e) => setCctvName(e.target.value)}
                    placeholder="e.g. Hall B Entrance Cam"
                    className="w-full rounded border border-white/[0.08] bg-[#3D3D41] px-3 py-2 text-xs text-[#F8F8F8] placeholder-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                    Scene notes / brand tags (optional)
                  </label>
                  <textarea
                    rows={2}
                    value={cctvCaption}
                    onChange={(e) => setCctvCaption(e.target.value)}
                    placeholder="Optional brand keywords visible in clip..."
                    className="w-full rounded border border-white/[0.08] bg-[#3D3D41] px-3 py-2 text-xs text-[#F8F8F8] placeholder-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
                  />
                </div>

                <button
                  type="submit"
                  disabled={cctvUploading}
                  className="inline-flex w-full cursor-pointer items-center justify-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-4 py-2 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:opacity-50"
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
                      ? "border-[#FF5757]/40 bg-[#FF5757]/10 text-[#FF5757]"
                      : "border-[#22C98B]/40 bg-[#22C98B]/10 text-[#22C98B]"
                  }`}
                >
                  {cctvNotice.text}
                </div>
              )}
            </div>

            {/* Right: Archive Video Live Detection Player */}
            <div className="space-y-4 p-4 lg:col-span-8">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Video className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
                  <span className="text-xs font-medium text-[#F8F8F8]">
                    Archive Video Live Detection
                  </span>
                  <span className="rounded border border-white/[0.08] bg-[#3D3D41] px-2 py-1 font-mono text-[11px] text-[#B8B8BE] tabular-nums">
                    {archiveVideos.length} clip
                    {archiveVideos.length === 1 ? "" : "s"}
                  </span>
                </div>

                {archiveVideos.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2">
                    {archiveVideos.map((clip) => {
                      const isSelected = selectedArchive?.id === clip.id;
                      return (
                        <button
                          key={clip.id}
                          type="button"
                          onClick={() => setSelectedArchiveId(clip.id)}
                          className={`cursor-pointer rounded-none border px-3 py-1.5 font-mono text-[11px] transition-colors duration-150 ${
                            isSelected
                              ? "border-[#F5A000] bg-[#F5A000] font-bold text-[#222222] hover:bg-[#FFC247]"
                              : "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE] hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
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
                <div className="rounded border border-dashed border-white/[0.12] bg-[#3D3D41] px-4 py-12 text-center text-xs text-[#B8B8BE]">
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
      <section className="overflow-hidden rounded-lg border border-white/[0.08] border-t-2 border-t-[#FFBE32] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#3D3D41] px-4 py-3">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
            <span className="text-xs font-medium text-[#F8F8F8]">
              Live detection stream
            </span>
            <span className="rounded border border-white/[0.08] bg-[#303033] px-2 py-1 font-mono text-[11px] text-[#B8B8BE] tabular-nums">
              {filteredDetections.length}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={kindFilter}
              onChange={(e) =>
                setKindFilter(e.target.value as DetectionKind | "all")
              }
              className="rounded border border-white/[0.08] bg-[#303033] px-2 py-1 font-mono text-[11px] text-[#F8F8F8] focus:border-[#F5A000] focus:outline-none"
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
              className="max-w-[180px] rounded border border-white/[0.08] bg-[#303033] px-2 py-1 font-mono text-[11px] text-[#F8F8F8] focus:border-[#F5A000] focus:outline-none"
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
              <tr className="border-b border-white/[0.08] bg-[#3D3D41] font-mono text-[11px] text-[#B8B8BE]">
                <th className="px-4 py-2">Time</th>
                <th className="px-4 py-2">Brand</th>
                <th className="px-4 py-2">Signal</th>
                <th className="px-4 py-2">Metric</th>
                <th className="px-4 py-2">Confidence</th>
                <th className="px-4 py-2">Source / Detail</th>
                <th className="px-4 py-2 text-right">Evidence</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.08]">
              {filteredDetections.length === 0 ? (
                <tr>
                  <td
                    colSpan={7}
                    className="px-4 py-8 text-center text-xs text-[#B8B8BE]"
                  >
                    Waiting for CV detection events on{" "}
                    <code className="text-[#F8F8F8]">/ws/events</code>. Start a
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
                      className="transition-colors duration-150 hover:bg-[#3D3D41]/70"
                    >
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] text-[#B8B8BE] tabular-nums">
                        {formatTime(det.created_at)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 font-medium text-[#F8F8F8]">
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
                      <td className="whitespace-nowrap px-4 py-3 font-mono text-[11px] font-semibold text-[#F8F8F8] tabular-nums">
                        {formatDetectionValue(det.kind, det.value)}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3">
                        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
                          <div className="h-1.5 w-12 overflow-hidden rounded-full bg-[#3D3D41]">
                            <div
                              className="h-full bg-[#FFBE32]"
                              style={{
                                width: `${Math.min(100, Math.max(0, confPct))}%`,
                              }}
                            />
                          </div>
                          <span className="text-[#B8B8BE]">{confPct}%</span>
                        </div>
                      </td>
                      <td className="max-w-xs px-4 py-3">
                        <div className="truncate font-medium text-[#F8F8F8]">
                          {srcName}
                        </div>
                        {excerpt && (
                          <div className="truncate text-[11px] text-[#B8B8BE]">
                            {excerpt}
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {det.evidence_url ? (
                          <button
                            type="button"
                            onClick={() => setLightboxEvent(det)}
                            className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-2 py-1 text-xs text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
                          >
                            <Eye
                              className="h-4 w-4 text-[#B8B8BE]"
                              strokeWidth={1.5}
                            />
                            Snapshot
                          </button>
                        ) : (
                          <span className="font-mono text-[11px] text-[#B8B8BE]">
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setAddCameraOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-white/[0.08] border-t-2 border-t-[#F5A000] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#3D3D41] px-4 py-3">
              <div className="flex items-center gap-2">
                <Camera className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
                <span className="text-sm font-semibold text-[#F8F8F8]">
                  Add New CCTV Camera
                </span>
              </div>
              <button
                type="button"
                onClick={() => setAddCameraOpen(false)}
                className="cursor-pointer rounded-none border border-white/[0.08] bg-[#303033] p-1 text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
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
                <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                  Camera Name / Label
                </label>
                <input
                  type="text"
                  value={newCamName}
                  onChange={(e) => setNewCamName(e.target.value)}
                  placeholder="e.g. Booth A Overhead Cam"
                  className="w-full rounded border border-white/[0.08] bg-[#3D3D41] px-3 py-2 text-xs text-[#F8F8F8] placeholder-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
                  required
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                  Description
                </label>
                <input
                  type="text"
                  value={newCamDescription}
                  onChange={(e) => setNewCamDescription(e.target.value)}
                  placeholder="Optional zone, angle, or hardware notes"
                  className="w-full rounded border border-white/[0.08] bg-[#3D3D41] px-3 py-2 text-xs text-[#F8F8F8] placeholder-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                  Stream URL
                </label>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={newCamUrl}
                    onChange={(e) => {
                      setNewCamUrl(e.target.value);
                      setNewCamTestResult(null);
                    }}
                    placeholder="rtsp://..., https://.../stream.m3u8, or webcam://local-browser"
                    className="min-w-0 flex-1 rounded border border-white/[0.08] bg-[#3D3D41] px-3 py-2 font-mono text-xs text-[#F8F8F8] placeholder-[#B8B8BE]/60 focus:border-[#F5A000] focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={newCamTesting || !newCamUrl.trim()}
                    onClick={() => void handleTestNewCameraStream()}
                    className="inline-flex shrink-0 cursor-pointer items-center gap-2 rounded-none border border-white/[0.12] bg-[#3D3D41] px-3 py-2 text-xs font-medium text-[#F8F8F8] transition-colors duration-150 hover:border-[#F5A000] hover:text-[#F5A000] disabled:opacity-50"
                  >
                    <Wifi className="h-3.5 w-3.5" strokeWidth={1.5} />
                    {newCamTesting ? "Testing..." : "Test Connection"}
                  </button>
                </div>

                {newCamTestResult && (
                  <div
                    className={`mt-2 rounded border p-3 text-xs ${
                      newCamTestResult.ok
                        ? "border-[#22C98B]/40 bg-[#3D3D41] text-[#F8F8F8]"
                        : "border-[#FF5757]/40 bg-[#FF5757]/10 text-[#FF5757]"
                    }`}
                  >
                    {newCamTestResult.ok ? (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 font-medium text-[#22C98B]">
                            <span className="h-2 w-2 rounded-full bg-[#22C98B]" />
                            Stream connected
                          </span>
                          <span className="text-[11px] text-[#B8B8BE] tabular-nums">
                            {newCamTestResult.width}×{newCamTestResult.height} ·{" "}
                            {newCamTestResult.fps.toFixed(1)} FPS
                          </span>
                        </div>
                        {formatPreviewDataUrl(
                          newCamTestResult.preview_jpeg_b64,
                        ) && (
                          <img
                            src={
                              formatPreviewDataUrl(
                                newCamTestResult.preview_jpeg_b64,
                              )!
                            }
                            alt="Live stream test preview"
                            className="mt-2 aspect-video w-full rounded border border-white/[0.08] bg-[#303033] object-cover"
                          />
                        )}
                      </>
                    ) : (
                      <div>
                        {newCamTestResult.error || "Stream connection failed."}
                      </div>
                    )}
                  </div>
                )}
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-[#B8B8BE]">
                  Camera Role
                </label>
                <select
                  value={newCamRole}
                  onChange={(e) => setNewCamRole(e.target.value as CameraRole)}
                  className="w-full rounded border border-white/[0.08] bg-[#3D3D41] px-3 py-2 text-xs text-[#F8F8F8] focus:border-[#F5A000] focus:outline-none"
                >
                  <option value="stand">Stand — People + Dwell</option>
                  <option value="stage">Stage — Logos Only</option>
                </select>
              </div>

              <div>
                <label className="mb-1 block font-mono text-[11px] text-[#B8B8BE]">
                  Assigned Stand / Brand
                </label>
                <select
                  value={newCamBrandId}
                  onChange={(e) => setNewCamBrandId(e.target.value)}
                  className="w-full rounded border border-white/[0.08] bg-[#3D3D41] px-3 py-2 text-xs text-[#F8F8F8] focus:border-[#F5A000] focus:outline-none"
                >
                  <option value="">Unassigned</option>
                  {brands.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center justify-between rounded border border-white/[0.08] bg-[#3D3D41] px-3 py-2.5">
                <div>
                  <div className="text-xs font-medium text-[#F8F8F8]">
                    Active on creation
                  </div>
                  <div className="font-mono text-[11px] text-[#B8B8BE]">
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
                      ? "border-[#22C98B]/60 bg-[#22C98B]/35"
                      : "border-white/[0.08] bg-[#303033]"
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform bg-[#F8F8F8] transition-transform ${
                      newCamActive ? "translate-x-4" : "translate-x-0.5"
                    }`}
                  />
                </button>
              </div>

              {newCamError && (
                <div className="rounded border border-[#FF5757]/40 bg-[#FF5757]/10 px-3 py-2 text-xs text-[#FF5757]">
                  {newCamError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 border-t border-white/[0.08] pt-3">
                <button
                  type="button"
                  onClick={() => setAddCameraOpen(false)}
                  className="cursor-pointer rounded-none border border-white/[0.08] bg-[#3D3D41] px-3 py-2 text-xs font-medium text-[#F8F8F8] transition-colors duration-150 hover:bg-[#4A4A4F]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={newCamSubmitting || isQuotaFull}
                  className="inline-flex cursor-pointer items-center gap-2 rounded-none border border-[#F5A000] bg-[#F5A000] px-4 py-2 text-xs font-bold text-[#222222] transition-colors duration-150 hover:bg-[#FFC247] disabled:cursor-not-allowed disabled:opacity-50"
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
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
          onClick={() => setLightboxEvent(null)}
        >
          <div
            className="w-full max-w-3xl overflow-hidden rounded-lg border border-white/[0.08] border-t-2 border-t-[#F5A000] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#3D3D41] px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <Eye className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
                <span className="text-sm font-semibold text-[#F8F8F8]">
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
                className="cursor-pointer rounded-none border border-white/[0.08] bg-[#303033] p-1 text-[#B8B8BE] transition-colors duration-150 hover:bg-[#4A4A4F] hover:text-[#F8F8F8]"
                aria-label="Close evidence preview"
              >
                <X className="h-4 w-4" strokeWidth={1.5} />
              </button>
            </div>

            <div className="bg-[#3D3D41] p-4">
              {lightboxEvent.evidence_url ? (
                <img
                  src={lightboxEvent.evidence_url}
                  alt={`Evidence for ${lightboxEvent.brand_name || lightboxEvent.brand_id}`}
                  className="mx-auto max-h-[60vh] w-full rounded border border-white/[0.08] object-contain"
                />
              ) : (
                <div className="py-12 text-center font-mono text-xs text-[#B8B8BE]">
                  No snapshot image attached.
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-4 border-t border-white/[0.08] bg-[#3D3D41] px-4 py-3 font-mono text-[11px] sm:grid-cols-4">
              <div>
                <div className="text-[11px] text-[#B8B8BE]">Metric</div>
                <div className="mt-1 text-[#F8F8F8] tabular-nums">
                  {formatDetectionValue(lightboxEvent.kind, lightboxEvent.value)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#B8B8BE]">Confidence</div>
                <div className="mt-1 text-[#F8F8F8] tabular-nums">
                  {Math.round(lightboxEvent.confidence * 100)}%
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#B8B8BE]">Timestamp</div>
                <div className="mt-1 text-[#F8F8F8] tabular-nums">
                  {formatTime(lightboxEvent.created_at)}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-[#B8B8BE]">Source</div>
                <div className="mt-1 truncate text-[#F8F8F8]">
                  {sourceMap.get(lightboxEvent.source_id)?.name ||
                    extractMetaString(lightboxEvent.metadata, "source_name") ||
                    lightboxEvent.source_id}
                </div>
              </div>
            </div>

            {extractMetaString(lightboxEvent.metadata, "excerpt") && (
              <div className="border-t border-white/[0.08] bg-[#303033] px-4 py-3 text-xs text-[#B8B8BE]">
                <span className="mr-2 font-mono text-[11px] text-[#B8B8BE]">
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
