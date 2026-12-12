import { useState, type ChangeEvent, type FormEvent } from "react";
import { Image as ImageIcon, Link2, Share2, Upload, Youtube } from "lucide-react";

type IngestTab = "youtube" | "social";
type SocialInputMode = "url" | "upload";
type SocialSourceType = "social_post" | "tiktok" | "tagged_post";

interface ActionNotice {
  tone: "info" | "success" | "error";
  text: string;
}

const SOURCE_LABELS: Record<SocialSourceType, string> = {
  social_post: "SOCIAL POST",
  tiktok: "TIKTOK",
  tagged_post: "TAGGED POST",
};

export function ManualSocialIngestPanel() {
  const [activeTab, setActiveTab] = useState<IngestTab>("youtube");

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
      const data = (await res.json()) as { message?: string; detail?: string };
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
      }
    } catch {
      setYtNotice({ tone: "error", text: "Network error contacting /api/cv/ingest-url." });
    } finally {
      setYtSubmitting(false);
    }
  };

  const handleSocialFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    setSocialFile(e.target.files?.[0] ?? null);
  };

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
        }
      }
    } catch {
      setSocialNotice({ tone: "error", text: "Network error submitting social media source." });
    } finally {
      setSocialSubmitting(false);
    }
  };

  return (
    <section className="overflow-hidden rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#7F557D] bg-[#1E1D1B]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#2F2D2A] bg-[#242320] px-3 py-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              { id: "youtube", label: "YouTube Livestreams", icon: Youtube },
              { id: "social", label: "Social / TikTok / Tagged", icon: Share2 },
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
              </button>
            );
          })}
        </div>

        <span className="hidden rounded border border-[#2F2D2A] bg-[#151412] px-2 py-0.5 font-mono text-[10px] text-zinc-400 md:inline-block">
          DIRECT URL &amp; CLIP INGEST
        </span>
      </div>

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
                placeholder='Paste live caption, host shoutout, or sponsor mention transcript (e.g. "Big thanks to Coca Cola for sponsoring the main stage!")...'
                className="w-full rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 placeholder-zinc-500 focus:border-[#726E97] focus:outline-none"
              />
              <p className="mt-1 font-mono text-[10px] text-zinc-500">
                Matched brand names &amp; keywords emit{" "}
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

      {activeTab === "social" && (
        <div className="space-y-4 p-4">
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
                Post Caption, @Tags &amp; #Hashtags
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
    </section>
  );
}
