import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Check, FlaskConical, ImageOff, RefreshCw, Trash2, X } from "lucide-react";
import type {
  BrandLearningRule,
  BrandProgress,
  LearningSummary,
  PendingReview,
} from "../types/contracts";

type Tab = "templates" | "keywords" | "history";

async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { detail?: string; message?: string };
      detail = body.detail ?? body.message ?? detail;
    } catch {
      /* ignore */
    }
    throw new Error(detail);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

function jsonPost(body?: unknown): RequestInit {
  return {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  };
}

function fmtDate(s?: string | null): string {
  if (!s) return "--";
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? s : d.toLocaleString();
}

function pct(c: number): number {
  const v = c <= 1 ? c * 100 : c;
  return Math.max(0, Math.min(100, v));
}

function Thumb({
  src,
  label,
  fallbackSrc,
  failedImages,
  onImageError,
  onOpen,
  emptyLabel = "No image",
}: {
  src?: string | null;
  label: string;
  fallbackSrc?: string | null;
  failedImages: Set<string>;
  onImageError: (url: string) => void;
  onOpen: (u: string) => void;
  emptyLabel?: string;
}) {
  const primaryOk = Boolean(src) && !failedImages.has(src as string);
  const fallbackOk = !primaryOk && Boolean(fallbackSrc) && !failedImages.has(fallbackSrc as string);
  const displaySrc = primaryOk ? (src as string) : fallbackOk ? (fallbackSrc as string) : null;

  return (
    <div className="min-w-0 flex-1">
      <div className="mb-1 font-mono text-[11px] text-zinc-500">{label}</div>
      {displaySrc ? (
        <button
          type="button"
          onClick={() => onOpen(displaySrc)}
          className="relative block h-28 w-full overflow-hidden rounded-md border border-[#2F2D2A] bg-[#151412] transition-colors hover:border-[#726E97]"
        >
          <img
            src={displaySrc}
            alt={label}
            draggable={false}
            onError={() => onImageError(displaySrc)}
            className="h-full w-full select-none object-contain"
          />
          {fallbackOk && (
            <span className="pointer-events-none absolute inset-x-0 bottom-0 bg-[#151412]/85 px-1.5 py-0.5 text-center font-mono text-[10px] text-zinc-400">
              Zoomed crop
            </span>
          )}
        </button>
      ) : (
        <div className="flex h-28 flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-[#2F2D2A] bg-[#151412] px-2 text-center font-mono text-[11px] text-zinc-500">
          <ImageOff className="h-4 w-4 text-zinc-500" strokeWidth={1.5} />
          <span>{emptyLabel}</span>
        </div>
      )}
    </div>
  );
}

interface CardSnapshotProps {
  review: PendingReview;
  brands: BrandProgress[];
  brandId: string;
  onBrandChange: (brandId: string) => void;
  onOpen: (u: string) => void;
  failedImages: Set<string>;
  onImageError: (url: string) => void;
  disabled: boolean;
  stampDir: "left" | "right" | null;
  stampOpacity: number;
}

function ReviewCardSnapshot({
  review,
  brands,
  brandId,
  onBrandChange,
  onOpen,
  failedImages,
  onImageError,
  disabled,
  stampDir,
  stampOpacity,
}: CardSnapshotProps) {
  const conf = pct(review.confidence);
  const borderClass =
    stampDir === "right"
      ? "border-emerald-500/60"
      : stampDir === "left"
        ? "border-rose-500/60"
        : "border-[#2F2D2A]";

  return (
    <div className={`overflow-hidden rounded-lg border bg-[#1E1D1B] shadow-xl transition-colors ${borderClass}`}>
      <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
        <span className="truncate text-sm font-medium text-zinc-100">{review.brand_name}</span>
        <span className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-400">
          {review.method}
        </span>
      </div>
      <div className="space-y-3 p-4">
        <div className="relative flex gap-3">
          <Thumb
            src={review.crop_url}
            label="Crop"
            failedImages={failedImages}
            onImageError={onImageError}
            onOpen={onOpen}
            emptyLabel="Crop unavailable"
          />
          <Thumb
            src={review.evidence_url}
            label="Evidence"
            fallbackSrc={review.crop_url}
            failedImages={failedImages}
            onImageError={onImageError}
            onOpen={onOpen}
            emptyLabel="Full frame archived"
          />

          {stampDir === "right" && (
            <div
              style={{ opacity: stampOpacity }}
              className="pointer-events-none absolute top-2 left-2 z-20 -rotate-12 select-none border-2 border-emerald-400 bg-emerald-950/80 px-3 py-1 font-mono text-sm font-bold tracking-wider text-emerald-300 uppercase"
            >
              APPROVE
            </div>
          )}
          {stampDir === "left" && (
            <div
              style={{ opacity: stampOpacity }}
              className="pointer-events-none absolute top-2 right-2 z-20 rotate-12 select-none border-2 border-rose-400 bg-rose-950/80 px-3 py-1 font-mono text-sm font-bold tracking-wider text-rose-300 uppercase"
            >
              DENY
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between font-mono text-[11px] text-zinc-400">
            <span>Confidence</span>
            <span className="text-zinc-100 tabular-nums">{conf.toFixed(0)}%</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#171614]">
            <div className="h-full rounded-full bg-[#726E97]" style={{ width: `${conf}%` }} />
          </div>
        </div>

        {review.matched_text && (
          <div className="font-mono text-[11px] text-zinc-400">
            Matched: <span className="text-zinc-100">&quot;{review.matched_text}&quot;</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-zinc-500">
          <span className="truncate">{review.source_name}</span>
          <span className="shrink-0 tabular-nums">{fmtDate(review.created_at)}</span>
        </div>

        {brands.length > 0 && (
          <label className="block">
            <span className="font-mono text-[11px] text-zinc-500">Reassign brand</span>
            <select
              value={brandId}
              onChange={(e) => onBrandChange(e.target.value)}
              disabled={disabled}
              className="mt-1 w-full rounded border border-[#2F2D2A] bg-[#151412] px-2 py-2 text-xs text-zinc-100 outline-none focus:border-[#726E97]"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
    </div>
  );
}

export function SelfImprovementPage() {
  const [summary, setSummary] = useState<LearningSummary | null>(null);
  const [pending, setPending] = useState<PendingReview[]>([]);
  const [history, setHistory] = useState<PendingReview[]>([]);
  const [rules, setRules] = useState<BrandLearningRule[]>([]);
  const [brands, setBrands] = useState<BrandProgress[]>([]);
  const [tab, setTab] = useState<Tab>("templates");
  const [lightbox, setLightbox] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [brandOverrides, setBrandOverrides] = useState<Record<string, string>>({});
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [exitingDir, setExitingDir] = useState<"left" | "right" | null>(null);
  const [deckBusy, setDeckBusy] = useState(false);
  const pointerStartRef = useRef<{
    id: number;
    x: number;
    y: number;
    lastX: number;
    lastTime: number;
    vx: number;
  } | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const pendingDragRef = useRef<{ x: number; y: number } | null>(null);
  const pendingOptimisticIdsRef = useRef<Set<string>>(new Set());
  const didDragRef = useRef(false);

  const markImageFailed = useCallback((url: string) => {
    setFailedImages((prev) => {
      if (prev.has(url)) return prev;
      const next = new Set(prev);
      next.add(url);
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    try {
      const [s, p, h, r] = await Promise.all([
        api<LearningSummary>("/api/learning/summary"),
        api<PendingReview[]>("/api/learning/reviews?status=pending"),
        api<PendingReview[]>("/api/learning/reviews?status=all"),
        api<BrandLearningRule[]>("/api/learning/rules"),
      ]);
      setSummary(s);
      setPending(p.filter((item) => !pendingOptimisticIdsRef.current.has(item.id)));
      setHistory(h.filter((x) => x.status !== "pending"));
      setRules(r);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load learning data");
    }
  }, []);

  useEffect(() => {
    api<BrandProgress[]>("/api/status/brands")
      .then(setBrands)
      .catch(() => setBrands([]));
  }, []);

  useEffect(() => {
    void load();
    let ws: WebSocket | null = null;
    try {
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);
      ws.onmessage = (ev) => {
        try {
          const data = JSON.parse(String(ev.data)) as { type?: string; event?: string };
          const t = data.type ?? data.event;
          if (t === "learning.review_needed" || t === "learning.review_resolved") void load();
        } catch {
          /* ignore non-JSON */
        }
      };
    } catch {
      ws = null;
    }
    return () => ws?.close();
  }, [load]);

  useEffect(() => {
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
    };
  }, []);

  const simulate = async () => {
    try {
      await api("/api/learning/reviews/simulate", jsonPost());
      setNotice("Simulated uncertain match queued.");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Simulation failed");
    }
  };

  const deleteRule = async (id: string) => {
    try {
      await api(`/api/learning/rules/${id}`, { method: "DELETE" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const triggerSwipe = useCallback(
    async (dir: "left" | "right") => {
      const top = pending[0];
      if (!top || deckBusy || exitingDir !== null) return;

      const selectedBrandId = brandOverrides[top.id] ?? top.brand_id;
      pendingOptimisticIdsRef.current.add(top.id);
      setDeckBusy(true);
      setIsDragging(false);
      setExitingDir(dir);
      pointerStartRef.current = null;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      pendingDragRef.current = null;

      const apiPromise =
        dir === "right"
          ? api<{ message?: string }>(
              `/api/learning/reviews/${top.id}/accept`,
              jsonPost({ brand_id: selectedBrandId }),
            )
          : api<{ message?: string }>(`/api/learning/reviews/${top.id}/deny`, jsonPost());

      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 260);
      });

      setPending((prev) => prev.filter((r) => r.id !== top.id));
      setExitingDir(null);
      setDragOffset({ x: 0, y: 0 });
      setDeckBusy(false);

      try {
        await apiPromise;
        pendingOptimisticIdsRef.current.delete(top.id);
        void load();
      } catch (e) {
        pendingOptimisticIdsRef.current.delete(top.id);
        setError(e instanceof Error ? e.message : "Review action failed");
        void load();
      }
    },
    [pending, deckBusy, exitingDir, brandOverrides, load],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pending.length === 0 || deckBusy || exitingDir !== null || lightbox !== null) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        void triggerSwipe("left");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        void triggerSwipe("right");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pending.length, deckBusy, exitingDir, lightbox, triggerSwipe]);

  const kpis = [
    { label: "Pending review", value: summary ? String(summary.pending_count) : "--", sub: "awaiting human", dot: "bg-[#7F557D]" },
    {
      label: "Acceptance rate",
      value: summary && summary.accuracy_pct !== null ? `${summary.accuracy_pct.toFixed(0)}%` : "--",
      sub: summary ? `${summary.accepted_count} accepted / ${summary.denied_count} denied` : "accepted vs denied",
      dot: "bg-[#726E97]",
    },
    { label: "Learned templates", value: summary ? String(summary.templates_learned) : "--", sub: "positive visual templates", dot: "bg-[#726E97]" },
    { label: "Blocked false positives", value: summary ? String(summary.negative_rules_learned) : "--", sub: "suppression rules", dot: "bg-zinc-400" },
  ];

  const templates = rules.filter((r) => r.rule_type === "positive_template");
  const kwRules = rules.filter((r) => r.rule_type !== "positive_template");

  const tabs: { id: Tab; label: string }[] = [
    { id: "templates", label: `Learned Templates (${templates.length})` },
    { id: "keywords", label: `Keywords & Suppressions (${kwRules.length})` },
    { id: "history", label: `Review History (${history.length})` },
  ];

  return (
    <div className="space-y-6">
      <div className="border-b border-[#2F2D2A] pb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-[#363430]"
          >
            <ArrowLeft className="h-4 w-4 text-zinc-400" strokeWidth={1.5} /> Back to Main Dash
          </Link>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void simulate()}
              className="inline-flex items-center gap-2 rounded-none bg-[#7F557D] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#8E628C]"
            >
              <FlaskConical className="h-4 w-4" strokeWidth={1.5} /> Test Uncertain Match
            </button>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-2 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-2 text-xs font-medium text-zinc-100 transition-colors hover:bg-[#363430]"
            >
              <RefreshCw className="h-4 w-4 text-zinc-400" strokeWidth={1.5} /> Refresh
            </button>
          </div>
        </div>
        <div className="mt-4 text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-100">Self-Improvement</h1>
          <p className="mx-auto mt-1 max-w-2xl text-xs text-zinc-400">
            Human-in-the-loop review of uncertain detections. Accept to teach the system new templates and keywords;
            deny to suppress recurring false positives.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">{error}</div>
      )}
      {notice && (
        <div className="flex items-center justify-between rounded-md border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100">
          {notice}
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-zinc-400 transition-colors hover:text-zinc-100"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
      )}

      <section className="grid grid-cols-2 divide-y divide-[#2F2D2A] overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {kpis.map((cell) => (
          <div key={cell.label} className="p-4">
            <span className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
              <span className={`h-2 w-2 rounded-full ${cell.dot}`} />
              {cell.label}
            </span>
            <div className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">{cell.value}</div>
            <div className="mt-1 font-mono text-[11px] text-zinc-500">{cell.sub}</div>
          </div>
        ))}
      </section>

      <section className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
        <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
          <span className="text-xs font-medium text-zinc-100">Pending uncertain recognitions</span>
          <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{pending.length} pending</span>
        </div>
        {pending.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <div className="mx-auto mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-300">
              <Check className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div className="text-sm font-medium text-zinc-100">All caught up</div>
            <p className="mt-1 text-xs text-zinc-500">
              No uncertain detections awaiting review. Use &quot;Test Uncertain Match&quot; to simulate one.
            </p>
          </div>
        ) : (
          <div className="px-4 py-6">
            <div className="relative mx-auto min-h-[520px] w-full max-w-md overflow-visible">
              {pending
                .slice(0, 3)
                .map((r, index) => {
                  const isTop = index === 0;
                  const cardBrandId = brandOverrides[r.id] ?? r.brand_id;
                  const swipeProgress = exitingDir ? 1 : Math.min(1, Math.abs(dragOffset.x) / 140);

                  if (!isTop) {
                    const scale = index === 1 ? 0.95 + 0.05 * swipeProgress : 0.9 + 0.05 * swipeProgress;
                    const translateY = index === 1 ? 14 * (1 - swipeProgress) : 28 - 14 * swipeProgress;
                    const opacity = index === 1 ? 0.8 + 0.2 * swipeProgress : 0.5 + 0.3 * swipeProgress;
                    const bgTransitionClass =
                      isDragging && !exitingDir
                        ? "transition-none will-change-transform"
                        : "transition-[transform,opacity] duration-200 ease-out";

                    return (
                      <div
                        key={r.id}
                        style={{
                          transform: `translate3d(0, ${translateY}px, 0) scale(${scale})`,
                          opacity,
                        }}
                        className={`pointer-events-none absolute inset-x-0 top-0 ${
                          index === 1 ? "z-20" : "z-10"
                        } ${bgTransitionClass}`}
                      >
                        <ReviewCardSnapshot
                          review={r}
                          brands={brands}
                          brandId={cardBrandId}
                          onBrandChange={() => undefined}
                          onOpen={() => undefined}
                          failedImages={failedImages}
                          onImageError={markImageFailed}
                          disabled
                          stampDir={null}
                          stampOpacity={0}
                        />
                      </div>
                    );
                  }

                  const stampDir: "left" | "right" | null =
                    exitingDir === "right" || dragOffset.x > 18
                      ? "right"
                      : exitingDir === "left" || dragOffset.x < -18
                        ? "left"
                        : null;
                  const stampOpacity = exitingDir ? 1 : Math.min(1, Math.abs(dragOffset.x) / 90);

                  const exitY = dragOffset.y * 0.35 + 48;
                  const topTransform =
                    exitingDir === "right"
                      ? `translate3d(680px, ${exitY}px, 0) rotate(24deg)`
                      : exitingDir === "left"
                        ? `translate3d(-680px, ${exitY}px, 0) rotate(-24deg)`
                        : `translate3d(${dragOffset.x}px, ${dragOffset.y * 0.25}px, 0) rotate(${dragOffset.x * 0.045}deg)`;

                  const topTransitionClass = exitingDir
                    ? "transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform"
                    : isDragging
                      ? "transition-none will-change-transform"
                      : "transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]";

                  return (
                    <div
                      key={r.id}
                      onPointerDown={(e) => {
                        if (deckBusy || exitingDir !== null) return;
                        if ((e.target as HTMLElement).closest("select")) return;
                        const now = performance.now();
                        pointerStartRef.current = {
                          id: e.pointerId,
                          x: e.clientX,
                          y: e.clientY,
                          lastX: e.clientX,
                          lastTime: now,
                          vx: 0,
                        };
                        didDragRef.current = false;
                        setIsDragging(true);
                      }}
                      onPointerMove={(e) => {
                        const start = pointerStartRef.current;
                        if (!start || start.id !== e.pointerId || deckBusy || exitingDir !== null) return;
                        const dx = e.clientX - start.x;
                        const dy = e.clientY - start.y;
                        const now = performance.now();
                        const dt = now - start.lastTime;
                        if (dt > 0) {
                          const instVx = (e.clientX - start.lastX) / dt;
                          start.vx = dt > 80 ? instVx : start.vx * 0.35 + instVx * 0.65;
                          start.lastX = e.clientX;
                          start.lastTime = now;
                        }
                        if (!didDragRef.current && Math.hypot(dx, dy) > 5) {
                          didDragRef.current = true;
                          try {
                            e.currentTarget.setPointerCapture(e.pointerId);
                          } catch {
                            /* ignore */
                          }
                        }
                        if (didDragRef.current) {
                          pendingDragRef.current = { x: dx, y: dy };
                          if (rafIdRef.current === null) {
                            rafIdRef.current = window.requestAnimationFrame(() => {
                              rafIdRef.current = null;
                              if (pendingDragRef.current) {
                                setDragOffset(pendingDragRef.current);
                              }
                            });
                          }
                        }
                      }}
                      onPointerUp={(e) => {
                        const start = pointerStartRef.current;
                        if (!start || start.id !== e.pointerId) return;
                        const dx = e.clientX - start.x;
                        const dy = e.clientY - start.y;
                        const vx = performance.now() - start.lastTime > 90 ? 0 : start.vx;
                        pointerStartRef.current = null;
                        if (rafIdRef.current !== null) {
                          window.cancelAnimationFrame(rafIdRef.current);
                          rafIdRef.current = null;
                        }
                        pendingDragRef.current = null;
                        setIsDragging(false);
                        try {
                          if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                            e.currentTarget.releasePointerCapture(e.pointerId);
                          }
                        } catch {
                          /* ignore */
                        }

                        const isRightSwipe = dx >= 110 || (vx > 0.45 && dx > 45);
                        const isLeftSwipe = dx <= -110 || (vx < -0.45 && dx < -45);

                        if (didDragRef.current && isRightSwipe) {
                          setDragOffset({ x: dx, y: dy });
                          void triggerSwipe("right");
                        } else if (didDragRef.current && isLeftSwipe) {
                          setDragOffset({ x: dx, y: dy });
                          void triggerSwipe("left");
                        } else {
                          setDragOffset({ x: 0, y: 0 });
                        }
                        window.setTimeout(() => {
                          didDragRef.current = false;
                        }, 0);
                      }}
                      onPointerCancel={(e) => {
                        const start = pointerStartRef.current;
                        if (!start || start.id !== e.pointerId) return;
                        pointerStartRef.current = null;
                        if (rafIdRef.current !== null) {
                          window.cancelAnimationFrame(rafIdRef.current);
                          rafIdRef.current = null;
                        }
                        pendingDragRef.current = null;
                        didDragRef.current = false;
                        setIsDragging(false);
                        setDragOffset({ x: 0, y: 0 });
                      }}
                      onClickCapture={(e) => {
                        if (didDragRef.current) {
                          e.stopPropagation();
                          e.preventDefault();
                        }
                      }}
                      style={{
                        transform: topTransform,
                        opacity: exitingDir ? 0 : 1,
                      }}
                      className={`absolute inset-x-0 top-0 z-30 touch-none select-none cursor-grab active:cursor-grabbing ${topTransitionClass}`}
                    >
                      <ReviewCardSnapshot
                        review={r}
                        brands={brands}
                        brandId={cardBrandId}
                        onBrandChange={(nextId) => setBrandOverrides((prev) => ({ ...prev, [r.id]: nextId }))}
                        onOpen={setLightbox}
                        failedImages={failedImages}
                        onImageError={markImageFailed}
                        disabled={deckBusy || exitingDir !== null}
                        stampDir={stampDir}
                        stampOpacity={stampOpacity}
                      />
                    </div>
                  );
                })
                .reverse()}
            </div>

            <div className="mx-auto mt-4 flex max-w-md items-center justify-between gap-3">
              <button
                type="button"
                disabled={deckBusy || exitingDir !== null}
                onClick={() => void triggerSwipe("left")}
                className="shrink-0 rounded-none border border-rose-500/40 bg-rose-500/10 px-4 py-2.5 text-xs font-medium text-rose-300 transition-colors hover:bg-rose-500/20 disabled:opacity-50"
              >
                &larr; Deny
              </button>
              <div className="min-w-0 text-center">
                <div className="font-mono text-xs font-medium text-zinc-200 tabular-nums">
                  {pending.length} remaining
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-zinc-500">
                  Swipe right to approve · left to deny · or &larr; / &rarr; keys
                </div>
              </div>
              <button
                type="button"
                disabled={deckBusy || exitingDir !== null}
                onClick={() => void triggerSwipe("right")}
                className="shrink-0 rounded-none border border-emerald-500/40 bg-emerald-500/10 px-4 py-2.5 text-xs font-medium text-emerald-300 transition-colors hover:bg-emerald-500/20 disabled:opacity-50"
              >
                Approve &rarr;
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
        <div className="flex flex-wrap items-center gap-2 border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
          <span className="mr-3 text-xs font-medium text-zinc-100">Learned knowledge bank</span>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-none px-3 py-2 text-xs font-medium transition-colors tabular-nums ${
                tab === t.id
                  ? "bg-[#726E97] text-white hover:bg-[#807CA6]"
                  : "border border-[#3F3D38] bg-[#2A2926] text-zinc-100 hover:bg-[#363430]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-4">
          {tab === "templates" &&
            (templates.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500">No learned templates yet.</div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                {templates.map((r) => (
                  <div key={r.id} className="overflow-hidden rounded-md border border-[#2F2D2A] bg-[#151412]">
                    <button type="button" onClick={() => setLightbox(r.value)} className="block h-24 w-full">
                      <img src={r.value} alt={r.brand_name ?? r.brand_id} className="h-full w-full object-contain" />
                    </button>
                    <div className="flex items-center justify-between gap-1 border-t border-[#2F2D2A] px-2 py-2">
                      <span className="truncate text-[11px] text-zinc-100">{r.brand_name ?? r.brand_id}</span>
                      <button
                        type="button"
                        onClick={() => void deleteRule(r.id)}
                        className="text-zinc-500 transition-colors hover:text-rose-300"
                        aria-label="Delete template"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            ))}

          {tab === "keywords" &&
            (kwRules.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500">No keyword or suppression rules yet.</div>
            ) : (
              <div className="divide-y divide-[#2F2D2A] rounded-md border border-[#2F2D2A]">
                {kwRules.map((r) => {
                  const positive = r.rule_type === "positive_keyword";
                  return (
                    <div key={r.id} className="flex items-center gap-3 px-3 py-2">
                      <span
                        className={`rounded border px-2 py-1 font-mono text-[11px] ${
                          positive
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                            : "border-rose-500/40 bg-rose-500/15 text-rose-300"
                        }`}
                      >
                        {r.rule_type}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono text-xs text-zinc-100">{r.value}</span>
                      <span className="hidden text-[11px] text-zinc-400 sm:inline">{r.brand_name ?? r.brand_id}</span>
                      <span className="hidden font-mono text-[11px] text-zinc-500 tabular-nums md:inline">
                        {fmtDate(r.created_at)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void deleteRule(r.id)}
                        className="text-zinc-500 transition-colors hover:text-rose-300"
                        aria-label="Delete rule"
                      >
                        <Trash2 className="h-4 w-4" strokeWidth={1.5} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))}

          {tab === "history" &&
            (history.length === 0 ? (
              <div className="py-8 text-center text-xs text-zinc-500">No resolved reviews yet.</div>
            ) : (
              <div className="divide-y divide-[#2F2D2A] rounded-md border border-[#2F2D2A]">
                {history.map((r) => (
                  <div key={r.id} className="flex items-center gap-3 px-3 py-2">
                    <span
                      className={`rounded border px-2 py-1 font-mono text-[11px] ${
                        r.status === "accepted"
                          ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                          : "border-rose-500/40 bg-rose-500/15 text-rose-300"
                      }`}
                    >
                      {r.status}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-zinc-100 tabular-nums">
                      {r.brand_name} <span className="text-zinc-400">· {r.method} · {pct(r.confidence).toFixed(0)}%</span>
                    </span>
                    <span className="hidden text-[11px] text-zinc-400 sm:inline">{r.source_name}</span>
                    <span className="font-mono text-[11px] text-zinc-500 tabular-nums">
                      {fmtDate(r.resolved_at ?? r.created_at)}
                    </span>
                  </div>
                ))}
              </div>
            ))}
        </div>
      </section>

      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6"
          onClick={() => setLightbox(null)}
        >
          <img src={lightbox} alt="Preview" className="max-h-full max-w-full rounded-lg border border-[#2F2D2A]" />
        </div>
      )}
    </div>
  );
}

export default SelfImprovementPage;
