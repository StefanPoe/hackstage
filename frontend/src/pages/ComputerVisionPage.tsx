import { Link } from "react-router-dom";
import { ArrowLeft, Camera } from "lucide-react";

const CV_MODULES = [
  {
    id: "01",
    title: "CCTV / Venue Cameras",
    endpoint: "POST /api/cv/sources (cctv)",
    detail: "RTSP, webcam, or video ingest for logo screentime & stand crowd counts.",
  },
  {
    id: "02",
    title: "YouTube Livestreams",
    endpoint: "POST /api/cv/sources (youtube_live)",
    detail: "Live stream frame sampling + transcript/audio shoutout monitoring.",
  },
  {
    id: "03",
    title: "Social Media, TikTok & Tagged Posts",
    endpoint: "POST /api/cv/sources (social_post | tiktok | tagged_post)",
    detail: "Event page posts, TikTok videos, and tagged sponsor visual checks.",
  },
  {
    id: "04",
    title: "Detection & Evidence Pipeline",
    endpoint: "GET /api/cv/detections · WS /ws/events",
    detail: "Structured DetectionEvent stream feeding Status obligations and Main Dash.",
  },
];

export function ComputerVisionPage() {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-zinc-800/90 pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded border border-blue-500/30 bg-blue-500/10 text-blue-400">
            <Camera className="h-4 w-4" />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-white">
              Computer Vision
            </h1>
            <p className="text-xs text-zinc-400">
              Ingestion & vision pipeline workspace (stub ready for Phase 2 build).
            </p>
          </div>
        </div>

        <Link
          to="/"
          className="btn-chrome inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-xs text-zinc-100"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Main Dash
        </Link>
      </div>

      <div className="overflow-hidden rounded-lg border border-zinc-800/90 border-t-2 border-t-blue-500/80 bg-[#111114]">
        <div className="border-b border-zinc-800/90 bg-[#141418] px-4 py-2.5 font-mono text-[11px] font-semibold uppercase tracking-wider text-zinc-300">
          Planned Pipeline Modules
        </div>
        <div className="divide-y divide-zinc-800/70">
          {CV_MODULES.map((m) => (
            <div
              key={m.id}
              className="flex flex-col justify-between gap-2 px-4 py-3.5 sm:flex-row sm:items-center"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-blue-400/90">{m.id}</span>
                  <span className="text-sm font-medium text-zinc-100">{m.title}</span>
                </div>
                <p className="mt-0.5 text-xs text-zinc-400">{m.detail}</p>
              </div>
              <code className="shrink-0 rounded border border-zinc-800 bg-[#0B0B0D] px-2.5 py-1 font-mono text-[11px] text-zinc-400">
                {m.endpoint}
              </code>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
