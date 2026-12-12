import { Link } from "react-router-dom";
import { ArrowLeft, Camera, Clapperboard, Globe, Radio, Video } from "lucide-react";

const CV_LANES = [
  {
    title: "CCTV & Venue Cameras",
    desc: "Live camera / RTSP / uploaded venue footage for logo screentime and stand foot-traffic detection.",
    icon: Video,
    endpoint: "POST /api/cv/sources (type: cctv)",
  },
  {
    title: "YouTube Livestreams",
    desc: "Monitor live event broadcasts and replays for on-screen sponsor logos and audio shoutouts.",
    icon: Radio,
    endpoint: "POST /api/cv/sources (type: youtube_live)",
  },
  {
    title: "Social Media, TikTok & Tagged Posts",
    desc: "Track event social pages, TikToks, and tagged posts for sponsor visual appearances and brand tags.",
    icon: Globe,
    endpoint: "POST /api/cv/sources (type: social_post | tiktok | tagged_post)",
  },
  {
    title: "Live Detection & Evidence Stream",
    desc: "Real-time stream of logo hits, bounding-box evidence frames, stand counts, and confidence scores.",
    icon: Clapperboard,
    endpoint: "GET /api/cv/detections + WS /ws/events",
  },
];

export function ComputerVisionPage() {
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-2xl border border-cyan-500/25 bg-[#0D1624] p-6">
        <div className="flex items-start gap-4">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-cyan-500/30 bg-cyan-500/10 text-cyan-400">
            <Camera className="h-5 w-5" />
          </div>
          <div>
            <span className="font-mono text-[11px] uppercase tracking-wider text-cyan-300">
              PHASE 2 WORKSPACE · READY FOR BUILD
            </span>
            <h2 className="mt-1 text-xl font-semibold text-white">
              Computer Vision Monitoring Hub
            </h2>
            <p className="mt-1 text-sm text-slate-400">
              This stub is wired to the Main Dash bridge and FastAPI contract. Next step:
              implement live source ingestion and vision detectors.
            </p>
          </div>
        </div>

        <Link
          to="/"
          className="inline-flex items-center gap-2 rounded-lg border border-slate-700 bg-slate-900 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-slate-600 hover:bg-slate-800"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Back to Main Dash
        </Link>
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {CV_LANES.map((lane) => {
          const Icon = lane.icon;
          return (
            <div
              key={lane.title}
              className="flex flex-col justify-between rounded-xl border border-dashed border-slate-800 bg-[#0B121E] p-5"
            >
              <div>
                <div className="mb-3 flex items-center gap-2.5 text-cyan-300">
                  <Icon className="h-4 w-4" />
                  <h3 className="text-sm font-semibold text-white">{lane.title}</h3>
                </div>
                <p className="text-xs leading-relaxed text-slate-400">{lane.desc}</p>
              </div>
              <div className="mt-4 rounded-md border border-slate-800/80 bg-slate-950/80 px-2.5 py-1.5 font-mono text-[11px] text-slate-400">
                {lane.endpoint}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
