import { Link } from "react-router-dom";
import { ArrowLeft, Radar } from "lucide-react";
import { ChannelScraperPanel } from "../components/ChannelScraperPanel";

export function ChannelsPage() {
  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#222222]/10 pb-4">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            className="inline-flex shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors duration-150 hover:bg-[#3D3D41]"
          >
            <ArrowLeft className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
            Main Dash
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <Radar className="h-4 w-4 text-[#55555C]" strokeWidth={1.5} />
              <h1 className="text-lg font-semibold tracking-tight text-[#222222]">
                Channels &amp; Scrapers
              </h1>
            </div>
            <p className="mt-1 text-xs text-[#55555C]">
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
