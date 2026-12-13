import { Link } from "react-router-dom";
import { ArrowLeft, Radar } from "lucide-react";
import { ChannelScraperPanel } from "../components/ChannelScraperPanel";

export function ChannelsPage() {
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2F2D2A] pb-4">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-[#363430]"
          >
            <ArrowLeft className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
            Main Dash
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <Radar className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />
              <h1 className="text-lg font-semibold tracking-tight text-zinc-100">
                Channels &amp; Scrapers
              </h1>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Track official Instagram, YouTube, and TikTok accounts plus festival #hashtags and
              locations with proof screenshots and livestream timestamps.
            </p>
          </div>
        </div>
      </div>

      {/* Organizer Channels, Hashtag & Location Scraper */}
      <ChannelScraperPanel />
    </div>
  );
}
