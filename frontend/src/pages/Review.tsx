import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import type { PointerEvent as ReactPointerEvent, ReactNode } from "react";
import { ArrowLeft, ArrowRight, Check, Eye, Heart, X } from "lucide-react";
import { useStore } from "../data/store";
import { MediaImage } from "../components/MediaImage";
import { request } from "../data/backend";
import { CAMERAS } from "../data/mock";
import type { SocialPost } from "../data/media";
import { fmtShort, PlatformBadge, SOURCE_LABEL } from "./Social";
import { assetById, fmtDate, zoneById } from "../lib/kpi";
import { BrandMark, cx, Empty, Frame, PageHeader, Stat } from "../components/ui";

/** How far (px) a card has to be dragged before letting go counts as an answer. */
const THRESHOLD = 110;
/** How long the fly-away animation takes (ms). */
const FLY_MS = 260;

type Dir = "left" | "right";
type Detection = ReturnType<typeof useStore>["review"][number];
/** One card in the queue: a camera detection or a social post. */
type Item = { id: string; source: "camera"; det: Detection } | { id: string; source: "social"; post: SocialPost };
type Source = "all" | "camera" | "social";

/** Camera detections and social posts, taken in turn so both move. */
function interleave(a: Item[], b: Item[]) {
  const out: Item[] = [];
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if (a[i]) out.push(a[i]);
    if (b[i]) out.push(b[i]);
  }
  return out;
}

const brandOf = (it: Item) => (it.source === "camera" ? it.det.guessPartnerId : it.post.brands[0]);

/**
 * Review, Tinder style: one detection per card.
 * Swipe or drag right (or press →) = yes, it is that brand. Left (or ←) = no.
 */
export function Review() {
  const { review, pendingPosts, reviewed, partner, resolveReview, resolvePost, partners, notify, live, demo, saving } = useStore();
  const [params, setParams] = useSearchParams();
  const source: Source = params.get("source") === "camera" ? "camera" : params.get("source") === "social" ? "social" : "all";
  const cams = useMemo<Item[]>(() => review.map((det) => ({ id: det.id, source: "camera", det })), [review]);
  const posts = useMemo<Item[]>(() => pendingPosts.map((post) => ({ id: post.id, source: "social", post })), [pendingPosts]);
  const queue = source === "camera" ? cams : source === "social" ? posts : interleave(cams, posts);
  const setSource = (s: Source) => setParams(s === "all" ? {} : { source: s }, { replace: true });
  const [other, setOther] = useState(false);
  const [drag, setDrag] = useState({ x: 0, y: 0, active: false });
  const [leaving, setLeaving] = useState<Dir | null>(null);
  const start = useRef<{ x: number; y: number; id: number } | null>(null);

  const swipeTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(swipeTimer.current), []);
  const item = queue[0];
  const accuracy = Math.round((reviewed.accepted / Math.max(1, reviewed.accepted + reviewed.rejected)) * 100);
  const reduceMotion = typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /** Throw the top card off screen, then record the answer. */
  const swipe = useCallback(
    (dir: Dir) => {
      if (!item || leaving || saving) return;
      setLeaving(dir);
      setOther(false);
      swipeTimer.current = window.setTimeout(async () => {
        if (item.source === "camera") await resolveReview(item.id, dir === "right" ? "yes" : "no");
        else resolvePost(item.id, dir === "right" ? "yes" : "no");
        setLeaving(null);
        setDrag({ x: 0, y: 0, active: false });
      }, reduceMotion ? 0 : FLY_MS);
    },
    [item, leaving, saving, resolveReview, resolvePost, reduceMotion],
  );

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "SELECT" || tag === "TEXTAREA") return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "ArrowRight" || e.key === "y") { e.preventDefault(); swipe("right"); }
      if (e.key === "ArrowLeft" || e.key === "n") { e.preventDefault(); swipe("left"); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [item, swipe]);

  const onDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (leaving || e.button !== 0) return;
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pointer already gone */ }
    start.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
    setDrag({ x: 0, y: 0, active: true });
  };
  const onMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!start.current || start.current.id !== e.pointerId) return;
    setDrag({ x: e.clientX - start.current.x, y: (e.clientY - start.current.y) * 0.4, active: true });
  };
  const onUp = () => {
    if (!start.current) return;
    start.current = null;
    if (drag.x > THRESHOLD) swipe("right");
    else if (drag.x < -THRESHOLD) swipe("left");
    else setDrag({ x: 0, y: 0, active: false });
  };

  // 0..1: how close the card is to counting as an answer. Drives the stamps and the card behind.
  const pull = leaving ? 1 : Math.min(1, Math.abs(drag.x) / THRESHOLD);
  const lean: Dir | null = leaving ?? (drag.x > 8 ? "right" : drag.x < -8 ? "left" : null);

  const topTransform = leaving
    ? `translate(${leaving === "right" ? 140 : -140}vw, ${drag.y}px) rotate(${leaving === "right" ? 28 : -28}deg)`
    : `translate(${drag.x}px, ${drag.y}px) rotate(${drag.x / 16}deg)`;

  const p = item ? partner(brandOf(item)) : undefined;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader title="Review" subtitle="One queue for everything the AI was not sure about: camera detections and social posts. Swipe right if it got it right, left if not. Each answer is added to the counts and teaches it for next time." />
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Stat label="Waiting" value={cams.length + posts.length} note={`${cams.length} from cameras, ${posts.length} social posts`} />
        <Stat label="AI was right" value={`${accuracy}%`} note={`${reviewed.accepted + reviewed.rejected} answers so far`} />
        <Stat label="Learned this season" value={demo ? 12 : (live.snapshot?.learning?.templates_learned ?? 0) + (live.snapshot?.learning?.positive_keywords_learned ?? 0) + (live.snapshot?.learning?.negative_rules_learned ?? 0)} note="Logo variants and look-alikes" />
      </div>

      <div role="tablist" aria-label="What to review" className="flex self-start rounded-md border border-line bg-surface-2 p-0.5">
        {([["all", "All", cams.length + posts.length], ["camera", "Cameras", cams.length], ["social", "Social posts", posts.length]] as const).map(([id, label, n]) => (
          <button key={id} role="tab" type="button" aria-selected={source === id} onClick={() => setSource(id)} className={cx("flex h-7 items-center gap-1.5 rounded-[5px] px-3 text-[12.5px] font-medium transition-colors", source === id ? "bg-surface text-ink shadow-[0_1px_2px_rgb(0_0_0/0.08)] ring-1 ring-line" : "text-muted hover:text-ink")}>
            {label} <span className="font-mono text-[11px] text-muted tabular-nums">{n}</span>
          </button>
        ))}
      </div>

      {!item || !p ? (
        <Empty title="All caught up">{source === "social" ? "New social posts the AI is not sure about will show up here." : source === "camera" ? "New uncertain camera detections will show up here during the evening." : "New uncertain detections and posts will show up here during the evening."}</Empty>
      ) : (
        <div className="mx-auto flex w-full max-w-[460px] flex-col items-center gap-5 pt-1">
          {/* The stack: two cards peek out behind the top one. */}
          <div className="relative w-full">
            {queue.slice(1, 3).reverse().map((r, i, arr) => {
              const depth = arr.length - i; // 1 = right behind the top card
              const grow = depth === 1 ? pull : 0;
              return (
                <div
                  key={r.id}
                  aria-hidden="true"
                  className="absolute inset-0 transition-transform duration-200"
                  style={{ transform: `translateY(${(depth - grow) * 14}px) scale(${1 - (depth - grow) * 0.04})` }}
                >
                  <SwipeCard item={r} dim />
                </div>
              );
            })}

            <div
              key={item.id}
              role="group"
              aria-label={`Is this ${p.name}? Right arrow for yes, left arrow for no.`}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              className={cx(
                "relative cursor-grab touch-none select-none active:cursor-grabbing",
                !drag.active && !reduceMotion && "transition-transform ease-out",
              )}
              style={{ transform: topTransform, transitionDuration: `${FLY_MS}ms` }}
            >
              <SwipeCard item={item} />
              <Stamp show={lean === "right" ? pull : 0} side="right" />
              <Stamp show={lean === "left" ? pull : 0} side="left" />
            </div>
          </div>

          {/* Big round buttons, like the dating apps. */}
          <div className="flex items-center gap-8">
            <RoundButton label="No" hint="←" tone="no" onClick={() => swipe("left")} active={lean === "left"} />
            <RoundButton label="Yes" hint="→" tone="yes" onClick={() => swipe("right")} active={lean === "right"} />
          </div>

          <div className="flex flex-col items-center gap-3">
            <button type="button" onClick={() => setOther((o) => !o)} className="text-[13.5px] font-medium text-muted underline-offset-4 hover:text-ink hover:underline">
              It’s another brand
            </button>
            {other && (
              <div className="flex flex-wrap justify-center gap-2">
                {partners.filter(q => q.id !== p.id).map(q => {
                  return (
                    <button key={q.id} type="button" disabled={saving} onClick={async () => {
                      if (item.source === "camera" && !await resolveReview(item.id, q.id)) return;
                      if (item.source === "social") resolvePost(item.id, "yes");
                      setOther(false);
                      notify("Counted for " + q.name);
                    }} className="flex items-center gap-2 rounded-full border border-ink/[0.12] px-3 py-1.5 text-[13.5px] hover:border-accent">
                      <BrandMark partner={q} size={20} /> {q.name}
                    </button>
                  );
                })}
              </div>
            )}
            <p className="flex items-center gap-1.5 text-[12.5px] text-muted">
              Drag the card, or use <Kbd><ArrowLeft className="h-3 w-3" /></Kbd> <Kbd><ArrowRight className="h-3 w-3" /></Kbd> on your keyboard
            </p>
          </div>
        </div>
      )}
      {!demo && <details className="rounded-xl border border-line bg-surface p-4 text-sm">
        <summary className="cursor-pointer">Negative rules ({live.snapshot?.rules.length})</summary>
        {live.snapshot?.rules.map(rule => <div key={rule.id} className="flex items-center gap-4 border-t border-line py-3">
          <span>{rule.brand_name ?? partner(rule.brand_id).name} · {rule.rule_type === "negative_keyword" ? "Keyword" : "Image hash"}</span>
          <span className="flex-1 break-all text-muted">{rule.value}</span>
          <button onClick={async () => {
            try { await request("/api/learning/rules/" + encodeURIComponent(rule.id), "DELETE"); await live.refresh(); }
            catch { notify("Could not remove rule"); }
          }}>Remove</button>
        </div>)}
      </details>}
    </div>
  );
}

function SwipeCard({ item, dim }: { item: Item; dim?: boolean }) {
  return item.source === "camera" ? <CameraCard item={item.det} dim={dim} /> : <PostCard post={item.post} dim={dim} />;
}

function PostCard({ post, dim }: { post: SocialPost; dim?: boolean }) {
  const { partner } = useStore();
  const p = partner(post.brands[0]);
  return (
    <div className={cx("flex flex-col gap-4 rounded-3xl border border-ink/[0.06] bg-surface p-4 shadow-lift", dim && "pointer-events-none")}>
      <div className="relative aspect-[16/10] overflow-hidden rounded-2xl" style={{ background: `linear-gradient(140deg, hsl(${post.hue} 45% 62%), hsl(${(post.hue + 50) % 360} 55% 28%))` }}>
        <span className="absolute inset-0" style={{ backgroundImage: "radial-gradient(circle at 70% 25%, rgb(255 255 255 / 0.35), transparent 40%)" }} />
        <span className="absolute top-3 left-3 flex items-center gap-1.5"><PlatformBadge p={post.platform} /><span className="rounded-[5px] bg-black/55 px-1.5 py-px text-[11px] text-white">{post.format}</span></span>
        <span className="absolute top-[34%] left-[38%] h-[30%] w-[26%] rounded-sm border-2 border-[#e5007d] shadow-[0_0_0_1px_rgb(0_0_0/0.25)]" />
        <span className="absolute inset-x-0 bottom-0 flex items-center gap-3 bg-gradient-to-t from-black/70 to-transparent px-3 pt-8 pb-2.5 font-mono text-[11px] text-white">
          <span className="truncate">{post.account}</span>
          <span className="ml-auto inline-flex items-center gap-1"><Eye className="h-3 w-3" />{fmtShort(post.views)}</span>
          <span className="inline-flex items-center gap-1"><Heart className="h-3 w-3" />{fmtShort(post.likes)}</span>
        </span>
      </div>
      <div className={cx("flex flex-col gap-1 px-1 pb-1", dim && "opacity-0")}>
        <span className="text-[13px] text-muted">
          Social post · {SOURCE_LABEL[post.source]} · AI is {Math.round((post.confidence ?? 0) * 100)}% sure
        </span>
        <h2 className="flex flex-wrap items-center gap-2.5 text-[22px] font-semibold tracking-[-0.02em]">
          Is this <BrandMark partner={p} size={34} /> {p.name}?
        </h2>
        <span className="line-clamp-1 text-[13.5px] text-muted">“{post.caption}” · {fmtDate(post.at.slice(0, 10))} {post.at.slice(11)}</span>
      </div>
    </div>
  );
}

function CameraCard({ item, dim }: { item: Detection; dim?: boolean }) {
  const { partner } = useStore();
  const cam = CAMERAS.find((c) => c.id === item.cameraId);
  const p = partner(item.guessPartnerId);
  return (
    <div className={cx("flex flex-col gap-4 rounded-3xl border border-ink/[0.06] bg-surface p-4 shadow-lift", dim && "pointer-events-none")}>
      {item.detection ? <div className="grid aspect-video place-items-center overflow-hidden rounded-2xl bg-surface-2">
        <MediaImage url={item.detection.crop_url || item.detection.evidence_url} alt={item.detection.matched_text || "Evidence unavailable"} className="h-full w-full object-contain" />
      </div> : <Frame hue={item.hue + 200} label={`${cam?.name} · ${item.at}`} className="rounded-2xl" />}
      <div className={cx("flex flex-col gap-1 px-1 pb-1", dim && "opacity-0")}>
        <span className="text-[13px] text-muted">
          {item.detection ? item.detection.kind.replaceAll("_", " ") : item.kind === "stand_visitors" ? "Camera · visitor at a stand" : "Camera · logo sighting"} · AI is {Math.round(item.confidence * 100)}% sure
        </span>
        <h2 className="flex flex-wrap items-center gap-2.5 text-[22px] font-semibold tracking-[-0.02em]">
          Is this <BrandMark partner={p} size={34} /> {p.name}?
        </h2>
        <span className="text-[13.5px] text-muted">{item.detection ? [item.detection.source_name, item.detection.method, item.at].join(" · ") : <>{zoneById(cam?.zoneId)?.name} · {assetById(cam?.assetId)?.name}</>}</span>
      </div>
    </div>
  );
}

function Stamp({ show, side }: { show: number; side: Dir }) {
  const yes = side === "right";
  return (
    <span
      aria-hidden="true"
      className={cx(
        "pointer-events-none absolute top-8 rounded-md border-2 px-3 py-1 font-mono text-[22px] font-semibold tracking-widest uppercase",
        yes ? "left-8 -rotate-12 border-success text-success" : "right-8 rotate-12 border-danger text-danger",
      )}
      style={{ opacity: show, background: "color-mix(in oklab, var(--ss-surface) 70%, transparent)" }}
    >
      {yes ? "Yes" : "No"}
    </span>
  );
}

function RoundButton({ label, hint, tone, onClick, active }: { label: string; hint: string; tone: "yes" | "no"; onClick: () => void; active: boolean }) {
  const yes = tone === "yes";
  return (
    <div className="flex flex-col items-center gap-1.5">
      <button
        type="button"
        onClick={onClick}
        aria-label={`${label} (${hint === "→" ? "right" : "left"} arrow)`}
        className={cx(
          "grid h-16 w-16 place-items-center rounded-full border-2 bg-surface shadow-card transition-[transform,background-color,border-color] duration-150 hover:scale-105 active:scale-95",
          yes ? "border-success/40 text-success hover:bg-success/10" : "border-danger/40 text-danger hover:bg-danger/10",
          active && (yes ? "scale-110 bg-success/10" : "scale-110 bg-danger/10"),
        )}
      >
        {yes ? <Check className="h-7 w-7" strokeWidth={2.6} /> : <X className="h-7 w-7" strokeWidth={2.6} />}
      </button>
      <span className="text-[12px] font-medium text-muted">{label} <span className="opacity-70">{hint}</span></span>
    </div>
  );
}

function Kbd({ children }: { children: ReactNode }) {
  return <kbd className="inline-grid h-5 min-w-5 place-items-center rounded border border-ink/[0.15] bg-surface-2 px-1">{children}</kbd>;
}
