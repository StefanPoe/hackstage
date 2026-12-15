import { useEffect, useState, type FormEvent } from "react";
import { Link } from "react-router-dom";
import { Check, ExternalLink, Plus, Settings2, Video } from "lucide-react";
import type { DetectionEvent, MediaSource } from "../types/contracts";
import { LiveVideoMonitor } from "./LiveVideoMonitor";
import { RemoteStreamPreview, isRemoteLiveStream } from "./RemoteStreamPreview";

interface BrandCctvMonitorProps {
  brandId: string;
  brandName: string;
  assignedSources: MediaSource[];
  allSources: MediaSource[];
  assignedIds: string[];
  detections: DetectionEvent[];
  onRefresh: () => Promise<void>;
  onOpenLightbox: (url: string) => void;
  readOnly?: boolean;
}

function isWebcamSource(s: MediaSource): boolean {
  const url = (s.url ?? "").toLowerCase();
  return s.id === "src_webcam_live" || url.startsWith("webcam://");
}

function isPlayableVideo(s: MediaSource): boolean {
  const url = (s.url ?? "").toLowerCase();
  return /\.(mp4|mov|webm|m4v)(\?.*)?$/.test(url);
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
  readOnly = false,
}: BrandCctvMonitorProps) {
  const [selecting, setSelecting] = useState(!readOnly && assignedIds.length === 0);
  const [saving, setSaving] = useState(false);
  const [camName, setCamName] = useState("");
  const [camMode, setCamMode] = useState<"webcam" | "rtsp">("webcam");
  const [camUrl, setCamUrl] = useState("");

  useEffect(() => {
    if (readOnly) {
      setSelecting(false);
    } else if (assignedIds.length === 0) {
      setSelecting(true);
    }
  }, [assignedIds.length, readOnly]);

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
    <section className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] bg-[#303033] px-4 py-3">
        <div className="flex items-center gap-2">
          <Video className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
          <span className="text-xs font-medium text-[#F8F8F8]">
            Stand CCTVs & Live Cameras
          </span>
          <span className="rounded border border-white/[0.08] bg-[#3D3D41] px-2 py-1 font-mono text-[11px] text-[#B8B8BE] tabular-nums">
            {assignedSources.length} assigned
          </span>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={() => setSelecting((v) => !v)}
            className="inline-flex items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-3 py-1 font-mono text-[11px] font-medium text-[#F8F8F8] transition-colors hover:border-white/[0.16] hover:bg-[#48484D]"
          >
            <Settings2 className="h-3 w-3 text-[#B8B8BE]" strokeWidth={1.5} />
            {selecting ? "Done Selecting" : "Select CCTVs"}
          </button>
        )}
      </div>

      {/* Organizer Camera Selector Drawer */}
      {!readOnly && selecting && (
        <div className="space-y-4 border-b border-white/[0.08] bg-[#3D3D41] p-4">
          <div className="flex items-center justify-between">
            <span className="font-mono text-[11px] text-[#B8B8BE]">
              Select which cameras monitor {brandName}
            </span>
            {saving && <span className="font-mono text-[11px] text-[#B8B8BE]">Saving...</span>}
          </div>

          {allSources.length === 0 ? (
            <div className="text-xs text-[#B8B8BE]">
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
                    className={`inline-flex items-center gap-2 rounded border px-3 py-2 text-xs transition-colors ${
                      checked
                        ? "border-[#F5A000] bg-[#303033] text-[#F8F8F8]"
                        : "border-white/[0.08] bg-[#303033] text-[#B8B8BE] hover:border-white/[0.16] hover:text-[#F8F8F8]"
                    }`}
                  >
                    <span
                      className={`flex h-4 w-4 items-center justify-center rounded-none border ${
                        checked
                          ? "border-[#F5A000] bg-[#F5A000] text-[#222222]"
                          : "border-white/[0.16] bg-[#3D3D41]"
                      }`}
                    >
                      {checked && <Check className="h-3 w-3" strokeWidth={1.5} />}
                    </span>
                    <span>{src.name}</span>
                    <span className="font-mono text-[11px] text-[#B8B8BE]">
                      {isWebcamSource(src) ? "Webcam" : src.state}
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
              className="rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs text-[#F8F8F8] outline-none focus:border-[#F5A000]"
            >
              <option value="webcam">Browser Webcam</option>
              <option value="rtsp">RTSP / Network CCTV</option>
            </select>
            <input
              type="text"
              value={camName}
              onChange={(e) => setCamName(e.target.value)}
              placeholder={`Camera name (e.g. ${brandName} Stand Cam)`}
              className="min-w-[200px] flex-1 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs text-[#F8F8F8] placeholder-[#B8B8BE] outline-none focus:border-[#F5A000]"
            />
            {camMode === "rtsp" && (
              <input
                type="text"
                value={camUrl}
                onChange={(e) => setCamUrl(e.target.value)}
                placeholder="rtsp://... or /media/uploads/clip.mp4"
                className="min-w-[200px] flex-1 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 font-mono text-xs text-[#F8F8F8] placeholder-[#B8B8BE] outline-none focus:border-[#F5A000]"
              />
            )}
            <button
              type="submit"
              disabled={saving || !camName.trim()}
              className="inline-flex items-center gap-2 rounded-none bg-[#F5A000] px-3 py-2 text-xs font-bold text-[#222222] transition-colors hover:bg-[#FFC247] disabled:opacity-50"
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} /> Add & Assign
            </button>
          </form>
        </div>
      )}

      {/* Live Camera Feeds Grid */}
      {assignedSources.length === 0 ? (
        <div className="px-4 py-8 text-center text-xs text-[#B8B8BE]">
          {readOnly ? (
            <>
              No live cameras are assigned to <span className="text-[#F8F8F8]">{brandName}</span> yet.
            </>
          ) : (
            <>
              Select one or more CCTV cameras above to monitor <span className="text-[#F8F8F8]">{brandName}</span> live here.
            </>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2">
          {assignedSources.map((src) => {
            if (isWebcamSource(src) || isPlayableVideo(src)) {
              return (
                <LiveVideoMonitor
                  key={src.id}
                  mode={isWebcamSource(src) ? "webcam" : "archive"}
                  source={src}
                  brandId={brandId}
                  brandName={brandName}
                  latestEvidence={latestEvidenceFor(src.id)}
                  onDetection={() => void onRefresh()}
                  showCvHubLink={!readOnly && !isWebcamSource(src)}
                />
              );
            }

            if (isRemoteLiveStream(src)) {
              return (
                <div
                  key={src.id}
                  className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#3D3D41]"
                >
                  <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#303033] px-3 py-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <span
                        className={`h-2 w-2 shrink-0 rounded-full ${
                          src.state === "live"
                            ? "bg-[#22C98B]"
                            : src.state === "error"
                              ? "bg-[#FF5757]"
                              : "bg-[#B8B8BE]"
                        }`}
                      />
                      <span className="truncate text-xs font-medium text-[#F8F8F8]">
                        {src.name}
                      </span>
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] ${
                          src.role === "stage"
                            ? "border-[#FFBE32]/40 bg-[#FFBE32]/15 text-[#FFBE32]"
                            : "border-white/[0.08] bg-[#3D3D41] text-[#B8B8BE]"
                        }`}
                      >
                        {src.role === "stage" ? "Stage" : "Stand"}
                      </span>
                      <span className="font-mono text-[11px] text-[#B8B8BE]">
                        {src.state}
                      </span>
                    </div>
                    {!readOnly && (
                      <Link
                        to="/cv"
                        className="inline-flex items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-2 py-1 font-mono text-[11px] text-[#F8F8F8] transition-colors hover:border-white/[0.16] hover:bg-[#48484D]"
                      >
                        CV Hub <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                      </Link>
                    )}
                  </div>

                  <RemoteStreamPreview
                    source={src}
                    brandName={brandName}
                    rounded={false}
                  />
                </div>
              );
            }

            const evidence = latestEvidenceFor(src.id);
            return (
              <div
                key={src.id}
                className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#3D3D41]"
              >
                <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#303033] px-3 py-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span
                      className={`h-2 w-2 shrink-0 rounded-full ${
                        src.state === "live" ? "bg-[#22C98B]" : "bg-[#B8B8BE]"
                      }`}
                    />
                    <span className="truncate text-xs font-medium text-[#F8F8F8]">{src.name}</span>
                    <span className="font-mono text-[11px] text-[#B8B8BE]">{src.state}</span>
                  </div>
                  {!readOnly && (
                    <Link
                      to="/cv"
                      className="inline-flex items-center gap-2 rounded-none border border-white/[0.08] bg-[#3D3D41] px-2 py-1 font-mono text-[11px] text-[#F8F8F8] transition-colors hover:border-white/[0.16] hover:bg-[#48484D]"
                    >
                      CV Hub <ExternalLink className="h-3 w-3" strokeWidth={1.5} />
                    </Link>
                  )}
                </div>

                <div className="relative aspect-video w-full bg-[#3D3D41]">
                  {evidence ? (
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
                    <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center">
                      <Video className="h-5 w-5 text-[#B8B8BE]" strokeWidth={1.5} />
                      <span className="font-mono text-[11px] text-[#B8B8BE]">
                        {src.url ?? "CCTV feed standby"}
                      </span>
                      <span className="text-[11px] text-[#B8B8BE]">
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
        <div className="border-t border-white/[0.08]">
          <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#303033] px-4 py-2 font-mono text-[11px] text-[#B8B8BE]">
            <span>Recent CCTV evidence captures</span>
            <span className="text-[#B8B8BE] tabular-nums">{detections.length}</span>
          </div>
          <div className="divide-y divide-white/[0.08]">
            {detections.slice(0, 8).map((d) => (
              <div key={d.id} className="flex items-center gap-4 px-4 py-2 text-xs">
                {d.evidence_url ? (
                  <button type="button" onClick={() => onOpenLightbox(d.evidence_url!)}>
                    <img
                      src={d.evidence_url}
                      alt="evidence"
                      className="h-10 w-16 rounded border border-white/[0.08] object-cover transition-colors hover:border-[#F5A000]"
                    />
                  </button>
                ) : (
                  <div className="h-10 w-16 rounded border border-dashed border-white/[0.08]" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="text-[#F8F8F8]">{d.kind.replace("_", " ")}</div>
                  <div className="truncate font-mono text-[11px] text-[#B8B8BE] tabular-nums">
                    {allSources.find((s) => s.id === d.source_id)?.name ?? d.source_id} ·{" "}
                    {new Date(d.created_at).toLocaleString()}
                  </div>
                </div>
                <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">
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
