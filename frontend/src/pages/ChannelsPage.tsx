import { Link } from "react-router-dom";
import { ArrowLeft, Camera, Radar, ShieldCheck } from "lucide-react";
import { ChannelScraperPanel } from "../components/ChannelScraperPanel";
import { ManualSocialIngestPanel } from "../components/ManualSocialIngestPanel";

export function ChannelsPage() {
  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#2F2D2A] pb-4">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            className="btn-chrome inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-3 py-1.5 text-xs text-zinc-100"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Main Dash
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <Radar className="h-4 w-4 text-[#B4B0D6]" />
              <h1 className="text-lg font-semibold tracking-tight text-white">
                Channels &amp; Scrapers
              </h1>
            </div>
            <p className="text-xs text-zinc-400">
              Track official Instagram, YouTube, and TikTok accounts, festival #hashtags and
              locations, plus direct livestream &amp; social post ingest.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to="/cv"
            className="btn-chrome-indigo inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-[#E0DEF2]"
          >
            <Camera className="h-3.5 w-3.5 text-[#B4B0D6]" />
            Computer Vision
          </Link>
          <Link
            to="/status"
            className="btn-chrome-plum inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium text-[#EED7ED]"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-[#C9A0C7]" />
            Brands
          </Link>
        </div>
      </div>

      {/* Organizer Channels, Hashtag & Location Scraper */}
      <ChannelScraperPanel />

      {/* Direct YouTube Livestream & Social / TikTok / Tagged Ingest */}
      <ManualSocialIngestPanel />
    </div>
  );
}
