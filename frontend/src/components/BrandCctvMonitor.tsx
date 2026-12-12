import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Camera, Check, ExternalLink, Plus, Settings2, Square, Video } from "lucide-react";
import type { DetectionEvent, MediaSource } from "../types/contracts";

interface BoxOverlay {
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

interface BrandCctvMonitorProps {
  brandId: string;
  brandName: string;
  assignedSources: MediaSource[];
  allSources: MediaSource[];
  assignedIds: string[];
  detections: DetectionEvent[];
  onRefresh: () => Promise<void>;
  onOpenLightbox: (url: string) => void;
}

function isWebcamSource(s: MediaSource): boolean {
  const url = (s.url ?? "").toLowerCase();
  return s.id === "src_webcam_live" || url.startsWith("webcam://");
}

function isPlayableVideo(s: MediaSource): boolean {
  const url = (s.url ?? "").toLowerCase();
  return /\.(mp4|mov|webm|m4v)(\?.*)?$/.test(url);
}

function WebcamCameraCard({
  source,
  brandId,
  brandName,
  latestEvidence,
  onDetection,
}: {
  source: MediaSource;
  brandId: string;
  brandName: string;
  latestEvidence?: string | null;
  onDetection: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const overlayRef = useRef<HTMLCanvasElement | null>(null);
  const captureRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<number | null>(null);
  const inFlightRef = useRef(false);

  const [live, setLive] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [lastHit, setLastHit] = useState<string | null>(null);

  const drawBoxes = useCallback((boxes: BoxOverlay[], frameW: number, frameH: number) => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    canvas.width = frameW;
    canvas.height = frameH;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, frameW, frameH);
    for (const b of boxes) {
      let x: number;
      let y: number;
      let w: number;
      let h: number;

      if (Array.isArray(b.bbox) && b.bbox.length === 4) {
        x = b.bbox[0] * frameW;
        y = b.bbox[1] * frameH;
        w = b.bbox[2] * frameW;
        h = b.bbox[3] * frameH;
      } else if (
        typeof b.x === "number" &&
        typeof b.y === "number" &&
        typeof b.w === "number" &&
        typeof b.h === "number"
      ) {
        const sx = b.frame_width ? frameW / b.frame_width : 1;
        const sy = b.frame_height ? frameH / b.frame_height : 1;
        x = b.x * sx;
        y = b.y * sy;
        w = b.w * sx;
        h = b.h * sy;
      } else {
        continue;
      }

      const color = b.kind === "person" || b.kind === "stand_people" ? "#C9A0C7" : "#B4B0D6";
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x, y, w, h);
      const text = `${b.label ?? b.kind ?? "hit"}${b.confidence ? ` ${Math.round(b.confidence * 100)}%` : ""}`;
      ctx.font = "600 12px ui-monospace, SFMono-Regular, monospace";
      const tw = ctx.measureText(text).width + 10;
      const ty = Math.max(18, y);
      ctx.fillStyle = "rgba(18, 17, 16, 0.85)";
      ctx.fillRect(x, ty - 18, tw, 18);
      ctx.fillStyle = "#F4F4F5";
      ctx.fillText(text, x + 5, ty - 5);
    }
  }, []);

  const stopCamera = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    const c = overlayRef.current;
    if (c) {
      c.getContext("2d")?.clearRect(0, 0, c.width, c.height);
    }
    setLive(false);
  }, []);

  useEffect(() => stopCamera, [stopCamera]);

  const sendFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || inFlightRef.current) return;
    const w = video.videoWidth || 640;
    const h = video.videoHeight || 360;
    const cap = captureRef.current ?? document.createElement("canvas");
    captureRef.current = cap;
    cap.width = w;
    cap.height = h;
    const ctx = cap.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);

    inFlightRef.current = true;
    try {
      const blob = await new Promise<Blob | null>((resolve) =>
        cap.toBlob((b) => resolve(b), "image/jpeg", 0.82),
      );
      if (!blob) return;
      const form = new FormData();
      form.append("file", blob, "frame.jpg");
      form.append("source_id", source.id);
      form.append("source_name", source.name);
      form.append("brand_id", brandId);

      const res = await fetch("/api/cv/analyze-frame", { method: "POST", body: form });
      if (!res.ok) return;
      const json = (await res.json()) as {
        boxes?: BoxOverlay[];
        detections?: Array<{ brand_id: string; brand_name?: string; confidence?: number }>;
      };
      drawBoxes(json.boxes ?? [], w, h);
      const brandHits = (json.detections ?? []).filter((d) => d.brand_id === brandId);
      if (brandHits.length > 0) {
        const best = brandHits[0];
        setLastHit(
          `${brandName} · ${Math.round((best.confidence ?? 0.8) * 100)}% @ ${new Date().toLocaleTimeString([], { hour12: false })}`,
        );
        onDetection();
      }
    } catch {
      // ignore transient frame errors
    } finally {
      inFlightRef.current = false;
    }
  }, [brandId, brandName, drawBoxes, onDetection, source.id, source.name]);

  const startCamera = useCallback(async () => {
    setCamError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 640 }, height: { ideal: 360 } },
        audio: false,
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      setLive(true);
      timerRef.current = window.setInterval(() => void sendFrame(), 1500);
    } catch (err) {
      setCamError(err instanceof Error ? err.message : "Could not access browser camera");
    }
  }, [sendFrame]);

  return (
    <div className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#171614]">
      <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-3 py-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className={`h-2 w-2 shrink-0 rounded-full ${live ? "bg-emerald-400 animate-pulse" : "bg-[#726E97]"}`}
          />
          <span className="truncate text-xs font-medium text-zinc-100">{source.name}</span>
          <span className="font-mono text-[9px] uppercase text-zinc-500">
            {live ? "LIVE CAM" : "WEBCAM"}
          </span>
        </div>
        <button
          type="button"
          onClick={() => (live ? stopCamera() : void startCamera())}
          className={`${live ? "btn-chrome" : "btn-chrome-indigo"} inline-flex items-center gap-1 rounded px-2.5 py-1 font-mono text-[10px] text-zinc-100`}
        >
          {live ? (
            <>
              <Square className="h-3 w-3" /> Stop
            </>
          ) : (
            <>
              <Camera className="h-3 w-3" /> Start Live Cam
            </>
          )}
        </button>
      </div>

      <div className="relative aspect-video w-full bg-[#121110]">
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-cover ${live ? "block" : "hidden"}`}
        />
        <canvas
          ref={overlayRef}
          className={`pointer-events-none absolute inset-0 h-full w-full ${live ? "block" : "hidden"}`}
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
                <div className="absolute inset-0 flex flex-col items-center justify-center bg-black/45 p-4 text-center">
                  <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-300">
                    Last Snapshot · Click Start Live Cam for real-time feed
                  </span>
                </div>
              </>
            ) : (
              <div className="flex flex-col items-center gap-2 p-4 text-center">
                <Camera className="h-6 w-6 text-[#726E97]" />
                <span className="text-xs text-zinc-400">
                  Click <span className="text-zinc-200">Start Live Cam</span> to monitor {brandName} live
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {(camError || lastHit) && (
        <div className="border-t border-[#2F2D2A] bg-[#1E1D1B] px-3 py-1.5 font-mono text-[10px]">
          {camError ? (
            <span className="text-rose-300">{camError}</span>
          ) : (
            <span className="text-[#C9A0C7]">DETECTED: {lastHit}</span>
          )}
        </div>
      )}
    </div>
  );
}

export function BrandCctvMonitor({
  brandId,
  brandName,
  assignedSources,
  allSources,
  assignedIds,
  detections,
  onRefresh,
  onOpenLightbox,
}: BrandCctvMonitorProps) {
  const [selecting, setSelecting] = useState(assignedIds.length === 0);
  const [saving, setSaving] = useState(false);
  const [camName, setCamName] = useState("");
  const [camMode, setCamMode] = useState<"webcam" | "rtsp">("webcam");
  const [camUrl, setCamUrl] = useState("");

  useEffect(() => {
    if (assignedIds.length === 0) setSelecting(true);
  }, [assignedIds.length]);

  const toggleSource = async (sourceId: string) => {
    setSaving(true);
    try {
      const next = assignedIds.includes(sourceId)
        ? assignedIds.filter((id) => id !== sourceId)
        : [...assignedIds, sourceId];
      await fetch(`/api/brands/${brandId}/cctvs`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ source_ids: next }),
      });
      await onRefresh();
    } finally {
      setSaving(false);
    }
  };

  const addAndAssignCamera = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = camName.trim();
    if (!trimmed) return;
    setSaving(true);
    try {
      const url =
        camMode === "webcam"
          ? `webcam://local-browser/${Date.now()}`
          : camUrl.trim() || "rtsp://venue.local/stand-cam";
      const createRes = await fetch("/api/cv/sources", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: trimmed, source_type: "cctv", url, fps: 1.0 }),
      });
      if (createRes.ok) {
        const created = (await createRes.json()) as MediaSource;
        const next = [...new Set([...assignedIds, created.id])];
        await fetch(`/api/brands/${brandId}/cctvs`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ source_ids: next }),
        });
        setCamName("");
        setCamUrl("");
        await onRefresh();
      }
    } finally {
      setSaving(false);
    }
  };

  const latestEvidenceFor = (sourceId: string): string | null => {
    const hit = detections.find((d) => d.source_id === sourceId && d.evidence_url);
    return hit?.evidence_url ?? null;
  };

  return (
    <section className="overflow-hidden rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#726E97] bg-[#1E1D1B]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
        <div className="flex items-center gap-2">
          <Video className="h-4 w-4 text-[#B4B0D6]" />
          <span className="text-sm font-semibold text-zinc-100">
            Stand CCTVs & Live Cameras
          </span>
          <span className="rounded border border-[#726E97]/50 bg-[#726E97]/20 px-1.5 py-0.5 font-mono text-[10px] text-[#CFCCE8] tabular-nums">
            {assignedSources.length} assigned
          </span>
        </div>
        <button
          type="button"
          onClick={() => setSelecting((v) => !v)}
          className="btn-chrome inline-flex items-center gap-1.5 rounded px-2.5 py-1 font-mono text-[10px] text-zinc-100"
        >
          <Settings2 className="h-3 w-3 text-[#B4B0D6]" />
          {selecting ? "Done Selecting" : "Select CCTVs"}
        </button>
      </div>

      {/* Organizer Camera Selector Drawer */}
      {selecting && (
        <div className="space-y-3 border-b border-[#2F2D2A] bg-[#171614] p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10px] uppercase tracking-wider text-zinc-400">
              Select which cameras monitor {brandName}
            </span>
            {saving && <span className="font-mono text-[10px] text-[#B4B0D6]">Saving...</span>}
          </div>

          {allSources.length === 0 ? (
            <div className="text-xs text-zinc-500">
              No CCTV cameras registered yet. Add one below to assign it to {brandName}.
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {allSources.map((src) => {
                const checked = assignedIds.includes(src.id);
                return (
                  <button
                    key={src.id}
                    type="button"
                    disabled={saving}
                    onClick={() => void toggleSource(src.id)}
                    className={`inline-flex items-center gap-2 rounded-md border px-3 py-1.5 text-xs transition-colors ${
                      checked
                        ? "border-[#726E97] bg-[#726E97]/25 text-white"
                        : "border-[#2F2D2A] bg-[#1E1D1B] text-zinc-400 hover:border-zinc-600 hover:text-zinc-200"
                    }`}
                  >
                    <span
                      className={`flex h-3.5 w-3.5 items-center justify-center rounded border ${
                        checked
                          ? "border-[#B4B0D6] bg-[#726E97] text-white"
                          : "border-zinc-600 bg-[#121110]"
                      }`}
                    >
                      {checked && <Check className="h-2.5 w-2.5" />}
                    </span>
                    <span>{src.name}</span>
                    <span className="font-mono text-[9px] uppercase text-zinc-400">
                      {isWebcamSource(src) ? "WEBCAM" : src.state}
                    </span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Quick Add Camera inline */}
          <form onSubmit={addAndAssignCamera} className="flex flex-wrap items-center gap-2 pt-1">
            <select
              value={camMode}
              onChange={(e) => setCamMode(e.target.value as "webcam" | "rtsp")}
              className="rounded border border-[#2F2D2A] bg-[#1E1D1B] px-2.5 py-1.5 text-xs text-zinc-200 outline-none focus:border-[#726E97]"
            >
              <option value="webcam">Browser Webcam</option>
              <option value="rtsp">RTSP / Network CCTV</option>
            </select>
            <input
              type="text"
              value={camName}
              onChange={(e) => setCamName(e.target.value)}
              placeholder={`Camera name (e.g. ${brandName} Stand Cam)`}
              className="min-w-[200px] flex-1 rounded border border-[#2F2D2A] bg-[#1E1D1B] px-2.5 py-1.5 text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-[#726E97]"
            />
            {camMode === "rtsp" && (
              <input
                type="text"
                value={camUrl}
                onChange={(e) => setCamUrl(e.target.value)}
                placeholder="rtsp://... or /media/uploads/clip.mp4"
                className="min-w-[200px] flex-1 rounded border border-[#2F2D2A] bg-[#1E1D1B] px-2.5 py-1.5 font-mono text-xs text-zinc-100 placeholder-zinc-500 outline-none focus:border-[#726E97]"
              />
            )}
            <button
              type="submit"
              disabled={saving || !camName.trim()}
              className="btn-chrome-indigo inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs text-[#E0DEF2] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5" /> Add & Assign
            </button>
          </form>
        </div>
      )}

      {/* Live Camera Feeds Grid */}
      {assignedSources.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-zinc-500">
          Select one or more CCTV cameras above to monitor <span className="text-zinc-300">{brandName}</span> live here.
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
          {assignedSources.map((src) => {
            if (isWebcamSource(src)) {
              return (
                <WebcamCameraCard
                  key={src.id}
                  source={src}
                  brandId={brandId}
                  brandName={brandName}
                  latestEvidence={latestEvidenceFor(src.id)}
                  onDetection={() => void onRefresh()}
                />
              );
            }

            const evidence = latestEvidenceFor(src.id);
            return (
              <div
                key={src.id}
                className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#171614]"
              >
                <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        src.state === "live" ? "bg-[#B4B0D6]" : "bg-zinc-500"
                      }`}
                    />
                    <span className="truncate text-xs font-medium text-zinc-100">{src.name}</span>
                    <span className="font-mono text-[9px] uppercase text-zinc-400">{src.state}</span>
                  </div>
                  <Link
                    to="/cv"
                    className="btn-chrome inline-flex items-center gap-1 rounded px-2 py-0.5 font-mono text-[10px] text-zinc-200"
                  >
                    CV Hub <ExternalLink className="h-2.5 w-2.5" />
                  </Link>
                </div>

                <div className="relative aspect-video w-full bg-[#121110]">
                  {isPlayableVideo(src) && src.url ? (
                    <video
                      src={src.url}
                      controls
                      playsInline
                      loop
                      muted
                      className="h-full w-full object-cover"
                    />
                  ) : evidence ? (
                    <button
                      type="button"
                      className="block h-full w-full"
                      onClick={() => onOpenLightbox(evidence)}
                    >
                      <img
                        src={evidence}
                        alt={src.name}
                        className="h-full w-full object-cover"
                      />
                    </button>
                  ) : (
                    <div className="flex h-full flex-col items-center justify-center gap-1.5 p-4 text-center">
                      <Video className="h-5 w-5 text-zinc-500" />
                      <span className="font-mono text-[10px] text-zinc-400">
                        {src.url ?? "CCTV feed standby"}
                      </span>
                      <span className="text-[11px] text-zinc-500">
                        Awaiting live frames / evidence snapshots
                      </span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Recent Annotated CCTV Detection Snapshots */}
      {detections.length > 0 && (
        <div className="border-t border-[#2F2D2A]">
          <div className="bg-[#242320]/60 px-4 py-2 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
            Recent CCTV Evidence Captures ({detections.length})
          </div>
          <div className="divide-y divide-[#2F2D2A]/80">
            {detections.slice(0, 8).map((d) => (
              <div key={d.id} className="flex items-center gap-3 px-4 py-2 text-xs">
                {d.evidence_url ? (
                  <button type="button" onClick={() => onOpenLightbox(d.evidence_url!)}>
                    <img
                      src={d.evidence_url}
                      alt="evidence"
                      className="h-10 w-16 rounded border border-[#2F2D2A] object-cover hover:border-[#726E97]"
                    />
                  </button>
                ) : (
                  <div className="h-10 w-16 rounded border border-dashed border-[#2F2D2A]" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-zinc-200">{d.kind.replace("_", " ")}</div>
                  <div className="truncate font-mono text-[10px] text-zinc-500">
                    {allSources.find((s) => s.id === d.source_id)?.name ?? d.source_id} ·{" "}
                    {new Date(d.created_at).toLocaleString()}
                  </div>
                </div>
                <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                  {(d.confidence * 100).toFixed(0)}%
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
