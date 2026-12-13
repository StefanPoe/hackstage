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

type ExitingCard = {
  review: PendingReview;
  brandId: string;
  dir: "left" | "right";
  startX: number;
  startY: number;
  launched: boolean;
};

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
  failedImages,
  onImageError,
  onOpen,
  emptyLabel = "No image",
}: {
  src?: string | null;
  label: string;
  failedImages: Set<string>;
  onImageError: (url: string) => void;
  onOpen: (u: string) => void;
  emptyLabel?: string;
}) {
  const displaySrc = src && !failedImages.has(src) ? src : null;

  return (
    <div className="min-w-0 flex-1">
      <div className="mb-1 font-mono text-[11px] text-[#B8B8BE]">{label}</div>
      {displaySrc ? (
        <button
          type="button"
          onClick={() => onOpen(displaySrc)}
          className="relative block h-28 w-full overflow-hidden rounded-md border border-white/[0.08] bg-[#3D3D41] transition-colors hover:border-[#F5A000]"
        >
          <img
            src={displaySrc}
            alt={label}
            draggable={false}
            onError={() => onImageError(displaySrc)}
            className="h-full w-full select-none object-contain"
          />
        </button>
      ) : (
        <div className="flex h-28 flex-col items-center justify-center gap-1.5 rounded-md border border-dashed border-white/[0.08] bg-[#3D3D41] px-2 text-center font-mono text-[11px] text-[#B8B8BE]">
          <ImageOff className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} />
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
      ? "border-[#22C98B]/70"
      : stampDir === "left"
        ? "border-[#FF5757]/70"
        : "border-white/[0.08] hover:border-white/[0.16]";

  return (
    <div className={`overflow-hidden rounded-lg border bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors ${borderClass}`}>
      <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#303033] px-4 py-3">
        <span className="truncate text-sm font-medium text-[#F8F8F8]">{review.brand_name}</span>
        <span className="rounded border border-[#FFE0A3]/30 bg-[#3D3D41] px-2 py-1 font-mono text-[11px] text-[#FFE0A3] tabular-nums">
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
            failedImages={failedImages}
            onImageError={onImageError}
            onOpen={onOpen}
            emptyLabel="Full snapshot archived"
          />

          {stampDir === "right" && (
            <div
              style={{ opacity: stampOpacity }}
              className="pointer-events-none absolute top-2 left-2 z-20 -rotate-12 select-none border-2 border-[#22C98B] bg-[#303033]/90 px-3 py-1 font-mono text-sm font-bold tracking-wider text-[#22C98B] uppercase"
            >
              APPROVE
            </div>
          )}
          {stampDir === "left" && (
            <div
              style={{ opacity: stampOpacity }}
              className="pointer-events-none absolute top-2 right-2 z-20 rotate-12 select-none border-2 border-[#FF5757] bg-[#303033]/90 px-3 py-1 font-mono text-sm font-bold tracking-wider text-[#FF5757] uppercase"
            >
              DENY
            </div>
          )}
        </div>

        <div>
          <div className="flex items-center justify-between font-mono text-[11px] text-[#B8B8BE]">
            <span>Confidence</span>
            <span className="text-[#F8F8F8] tabular-nums">{conf.toFixed(0)}%</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#3D3D41]">
            <div className="h-full rounded-full bg-[#FFE0A3]" style={{ width: `${conf}%` }} />
          </div>
        </div>

        {review.matched_text && (
          <div className="font-mono text-[11px] text-[#B8B8BE]">
            Matched: <span className="text-[#F8F8F8]">&quot;{review.matched_text}&quot;</span>
          </div>
        )}
        <div className="flex items-center justify-between gap-2 font-mono text-[11px] text-[#B8B8BE]">
          <span className="truncate">{review.source_name}</span>
          <span className="shrink-0 tabular-nums">{fmtDate(review.created_at)}</span>
        </div>

        {brands.length > 0 && (
          <label className="block">
            <span className="font-mono text-[11px] text-[#B8B8BE]">Reassign brand</span>
            <select
              value={brandId}
              onChange={(e) => onBrandChange(e.target.value)}
              disabled={disabled}
              className="mt-1 w-full rounded border border-white/[0.08] bg-[#3D3D41] px-2 py-2 text-xs text-[#F8F8F8] outline-none focus:border-[#F5A000]"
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
  const [exitingCards, setExitingCards] = useState<ExitingCard[]>([]);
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
  const exitTimersRef = useRef<Set<number>>(new Set());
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
    const timers = exitTimersRef.current;
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
      for (const timerId of timers) {
        window.clearTimeout(timerId);
      }
      timers.clear();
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
    (dir: "left" | "right", startX = 0, startY = 0) => {
      const top = pending[0];
      if (!top) return;

      const cardId = top.id;
      const selectedBrandId = brandOverrides[cardId] ?? top.brand_id;
      pendingOptimisticIdsRef.current.add(cardId);
      pointerStartRef.current = null;
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      pendingDragRef.current = null;

      setIsDragging(false);
      setDragOffset({ x: 0, y: 0 });
      setPending((prev) => prev.filter((r) => r.id !== cardId));
      setExitingCards((prev) => [
        ...prev.filter((c) => c.review.id !== cardId),
        { review: top, brandId: selectedBrandId, dir, startX, startY, launched: false },
      ]);

      window.requestAnimationFrame(() => {
        window.requestAnimationFrame(() => {
          setExitingCards((prev) =>
            prev.map((c) => (c.review.id === cardId ? { ...c, launched: true } : c)),
          );
        });
      });

      const timerId = window.setTimeout(() => {
        exitTimersRef.current.delete(timerId);
        setExitingCards((prev) => prev.filter((c) => c.review.id !== cardId));
      }, 340);
      exitTimersRef.current.add(timerId);

      const apiPromise =
        dir === "right"
          ? api<{ message?: string }>(
              `/api/learning/reviews/${cardId}/accept`,
              jsonPost({ brand_id: selectedBrandId }),
            )
          : api<{ message?: string }>(`/api/learning/reviews/${cardId}/deny`, jsonPost());

      void apiPromise
        .then(() => {
          pendingOptimisticIdsRef.current.delete(cardId);
          void load();
        })
        .catch((e: unknown) => {
          pendingOptimisticIdsRef.current.delete(cardId);
          setError(e instanceof Error ? e.message : "Review action failed");
          void load();
        });
    },
    [pending, brandOverrides, load],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pending.length === 0 || lightbox !== null) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "ArrowLeft") {
        e.preventDefault();
        triggerSwipe("left");
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        triggerSwipe("right");
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pending.length, lightbox, triggerSwipe]);

  const kpis = [
    { label: "Pending review", value: summary ? String(summary.pending_count) : "--", sub: "awaiting human", dot: "bg-[#FFE0A3]", hairline: "bg-[#FFE0A3]" },
    {
      label: "Acceptance rate",
      value: summary && summary.accuracy_pct !== null ? `${summary.accuracy_pct.toFixed(0)}%` : "--",
      sub: summary ? `${summary.accepted_count} accepted / ${summary.denied_count} denied` : "accepted vs denied",
      dot: "bg-[#22C98B]",
      hairline: "bg-[#22C98B]",
    },
    { label: "Learned templates", value: summary ? String(summary.templates_learned) : "--", sub: "positive visual templates", dot: "bg-[#F5A000]", hairline: "bg-[#F5A000]" },
    { label: "Blocked false positives", value: summary ? String(summary.negative_rules_learned) : "--", sub: "suppression rules", dot: "bg-[#FF5757]", hairline: "bg-[#FF5757]" },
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
      <div className="border-b border-[#222222]/10 pb-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors hover:bg-[#3D3D41]"
          >
            <ArrowLeft className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} /> Back to Main Dash
          </Link>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void simulate()}
              className="inline-flex items-center gap-2 rounded-none bg-[#F5A000] px-3 py-2 text-xs font-bold text-[#222222] transition-colors hover:bg-[#FFC247]"
            >
              <FlaskConical className="h-4 w-4" strokeWidth={1.5} /> Test Uncertain Match
            </button>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex items-center gap-2 rounded-none border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs font-medium text-[#F8F8F8] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] transition-colors hover:bg-[#3D3D41]"
            >
              <RefreshCw className="h-4 w-4 text-[#B8B8BE]" strokeWidth={1.5} /> Refresh
            </button>
          </div>
        </div>
        <div className="mt-4 text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-[#222222]">Self-Improvement</h1>
          <p className="mx-auto mt-1 max-w-2xl text-xs text-[#55555C]">
            Human-in-the-loop review of uncertain detections. Accept to teach the system new templates and keywords;
            deny to suppress recurring false positives.
          </p>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-[#FF5757]/40 bg-[#303033] px-3 py-2 text-xs text-[#FF5757]">{error}</div>
      )}
      {notice && (
        <div className="flex items-center justify-between rounded-md border border-white/[0.08] bg-[#303033] px-3 py-2 text-xs text-[#F8F8F8]">
          {notice}
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="text-[#B8B8BE] transition-colors hover:text-[#F8F8F8]"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>
      )}

      <section className="grid grid-cols-2 divide-y divide-white/[0.08] overflow-hidden rounded-lg border border-white/[0.08] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {kpis.map((cell) => (
          <div key={cell.label} className="relative p-4">
            <span className="flex items-center gap-2 font-mono text-[11px] text-[#B8B8BE]">
              <span className={`h-2 w-2 rounded-full ${cell.dot}`} />
              {cell.label}
            </span>
            <div className="mt-2 font-mono text-2xl font-semibold text-[#F8F8F8] tabular-nums">{cell.value}</div>
            <div className="mt-1 font-mono text-[11px] text-[#B8B8BE] tabular-nums">{cell.sub}</div>
            <span aria-hidden className={`pointer-events-none absolute inset-x-0 bottom-0 h-[2px] ${cell.hairline}`} />
          </div>
        ))}
      </section>

      <section className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
        <div className="flex items-center justify-between border-b border-white/[0.08] bg-[#303033] px-4 py-3">
          <span className="text-xs font-medium text-[#F8F8F8]">Pending uncertain recognitions</span>
          <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">{pending.length} pending</span>
        </div>
        {pending.length === 0 && exitingCards.length === 0 ? (
          <div className="px-4 py-12 text-center">
            <div className="mx-auto mb-2 inline-flex h-9 w-9 items-center justify-center rounded-full border border-[#22C98B]/30 bg-[#22C98B]/15 text-[#22C98B]">
              <Check className="h-4 w-4" strokeWidth={1.75} />
            </div>
            <div className="text-sm font-medium text-[#F8F8F8]">All caught up</div>
            <p className="mt-1 text-xs text-[#B8B8BE]">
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
                  const swipeProgress = Math.min(1, Math.abs(dragOffset.x) / 140);

                  if (!isTop) {
                    const scale = index === 1 ? 0.94 + 0.06 * swipeProgress : 0.88 + 0.06 * swipeProgress;
                    const translateY = index === 1 ? 16 * (1 - swipeProgress) : 32 - 16 * swipeProgress;
                    const opacity = index === 1 ? 0.78 + 0.22 * swipeProgress : 0.5 + 0.28 * swipeProgress;
                    const bgTransitionClass = isDragging
                      ? "transition-none will-change-transform"
                      : "transition-[transform,opacity] duration-250 ease-out";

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
                    dragOffset.x > 18 ? "right" : dragOffset.x < -18 ? "left" : null;
                  const stampOpacity = Math.min(1, Math.abs(dragOffset.x) / 90);

                  const topTransform = `translate3d(${dragOffset.x}px, ${dragOffset.y * 0.25}px, 0) rotate(${dragOffset.x * 0.045}deg)`;
                  const topTransitionClass = isDragging
                    ? "transition-none will-change-transform"
                    : "transition-[transform,opacity] duration-250 ease-out";

                  return (
                    <div
                      key={r.id}
                      onPointerDown={(e) => {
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
                        if (!start || start.id !== e.pointerId) return;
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
                          triggerSwipe("right", dx, dy);
                        } else if (didDragRef.current && isLeftSwipe) {
                          triggerSwipe("left", dx, dy);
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
                        opacity: 1,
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
                        disabled={false}
                        stampDir={stampDir}
                        stampOpacity={stampOpacity}
                      />
                    </div>
                  );
                })
                .reverse()}

              {exitingCards.map((c) => {
                const transform = c.launched
                  ? `translate3d(${c.dir === "right" ? 680 : -680}px, ${c.startY * 0.35 + 36}px, 0) rotate(${c.dir === "right" ? 24 : -24}deg)`
                  : `translate3d(${c.startX}px, ${c.startY * 0.25}px, 0) rotate(${c.startX * 0.045}deg)`;
                return (
                  <div
                    key={c.review.id}
                    style={{
                      transform,
                      opacity: c.launched ? 0 : 1,
                    }}
                    className="pointer-events-none absolute inset-x-0 top-0 z-40 transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform"
                  >
                    <ReviewCardSnapshot
                      review={c.review}
                      brands={brands}
                      brandId={c.brandId}
                      onBrandChange={() => undefined}
                      onOpen={() => undefined}
                      failedImages={failedImages}
                      onImageError={markImageFailed}
                      disabled
                      stampDir={c.dir}
                      stampOpacity={1}
                    />
                  </div>
                );
              })}
            </div>

            <div className="mx-auto mt-4 flex max-w-md items-center justify-between gap-3">
              <button
                type="button"
                disabled={pending.length === 0}
                onClick={() => triggerSwipe("left")}
                className="shrink-0 rounded-none border border-[#FF5757]/40 bg-[#FF5757]/15 px-4 py-2.5 text-xs font-medium text-[#FF5757] transition-colors hover:bg-[#FF5757]/25 disabled:opacity-50"
              >
                &larr; Deny
              </button>
              <div className="min-w-0 text-center">
                <div className="font-mono text-xs font-medium text-[#F8F8F8] tabular-nums">
                  {pending.length} remaining
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-[#B8B8BE]">
                  Swipe right to approve · left to deny · or &larr; / &rarr; keys
                </div>
              </div>
              <button
                type="button"
                disabled={pending.length === 0}
                onClick={() => triggerSwipe("right")}
                className="shrink-0 rounded-none border border-[#22C98B]/40 bg-[#22C98B]/15 px-4 py-2.5 text-xs font-medium text-[#22C98B] transition-colors hover:bg-[#22C98B]/25 disabled:opacity-50"
              >
                Approve &rarr;
              </button>
            </div>
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-lg border border-white/[0.08] bg-[#303033] shadow-[0_12px_28px_-6px_rgba(34,34,34,0.24),0_4px_10px_-2px_rgba(34,34,34,0.12)]">
        <div className="flex flex-wrap items-center gap-2 border-b border-white/[0.08] bg-[#303033] px-4 py-3">
          <span className="mr-3 text-xs font-medium text-[#F8F8F8]">Learned knowledge bank</span>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`rounded-none px-3 py-2 font-mono text-xs transition-colors tabular-nums ${
                tab === t.id
                  ? "bg-[#F5A000] font-bold text-[#222222] hover:bg-[#FFC247]"
                  : "border border-white/[0.08] bg-[#3D3D41] font-medium text-[#F8F8F8] hover:border-white/[0.16] hover:bg-[#48484D]"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="p-4">
          {tab === "templates" &&
            (templates.length === 0 ? (
              <div className="py-8 text-center text-xs text-[#B8B8BE]">No learned templates yet.</div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
                {templates.map((r) => (
                  <div key={r.id} className="overflow-hidden rounded-md border border-white/[0.08] bg-[#3D3D41] transition-colors hover:border-white/[0.16]">
                    <button type="button" onClick={() => setLightbox(r.value)} className="block h-24 w-full">
                      <img src={r.value} alt={r.brand_name ?? r.brand_id} className="h-full w-full object-contain" />
                    </button>
                    <div className="flex items-center justify-between gap-1 border-t border-white/[0.08] px-2 py-2">
                      <span className="truncate text-[11px] text-[#F8F8F8]">{r.brand_name ?? r.brand_id}</span>
                      <button
                        type="button"
                        onClick={() => void deleteRule(r.id)}
                        className="text-[#B8B8BE] transition-colors hover:text-[#FF5757]"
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
              <div className="py-8 text-center text-xs text-[#B8B8BE]">No keyword or suppression rules yet.</div>
            ) : (
              <div className="divide-y divide-white/[0.08] rounded-md border border-white/[0.08] bg-[#3D3D41]">
                {kwRules.map((r) => {
                  const positive = r.rule_type === "positive_keyword";
                  return (
                    <div key={r.id} className="flex items-center gap-3 px-3 py-2 transition-colors hover:bg-[#303033]/50">
                      <span
                        className={`rounded border px-2 py-1 font-mono text-[11px] tabular-nums ${
                          positive
                            ? "border-[#22C98B]/40 bg-[#22C98B]/15 text-[#22C98B]"
                            : "border-[#FF5757]/40 bg-[#FF5757]/15 text-[#FF5757]"
                        }`}
                      >
                        {r.rule_type}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono text-xs text-[#F8F8F8]">{r.value}</span>
                      <span className="hidden text-[11px] text-[#B8B8BE] sm:inline">{r.brand_name ?? r.brand_id}</span>
                      <span className="hidden font-mono text-[11px] text-[#B8B8BE] tabular-nums md:inline">
                        {fmtDate(r.created_at)}
                      </span>
                      <button
                        type="button"
                        onClick={() => void deleteRule(r.id)}
                        className="text-[#B8B8BE] transition-colors hover:text-[#FF5757]"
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
              <div className="py-8 text-center text-xs text-[#B8B8BE]">No resolved reviews yet.</div>
            ) : (
              <div className="divide-y divide-white/[0.08] rounded-md border border-white/[0.08] bg-[#3D3D41]">
                {history.map((r) => (
                  <div key={r.id} className="flex items-center gap-3 px-3 py-2 transition-colors hover:bg-[#303033]/50">
                    <span
                      className={`rounded border px-2 py-1 font-mono text-[11px] tabular-nums ${
                        r.status === "accepted"
                          ? "border-[#22C98B]/40 bg-[#22C98B]/15 text-[#22C98B]"
                          : "border-[#FF5757]/40 bg-[#FF5757]/15 text-[#FF5757]"
                      }`}
                    >
                      {r.status}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-[#F8F8F8] tabular-nums">
                      {r.brand_name} <span className="font-mono text-[#B8B8BE] tabular-nums">· {r.method} · {pct(r.confidence).toFixed(0)}%</span>
                    </span>
                    <span className="hidden text-[11px] text-[#B8B8BE] sm:inline">{r.source_name}</span>
                    <span className="font-mono text-[11px] text-[#B8B8BE] tabular-nums">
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
          <img src={lightbox} alt="Preview" className="max-h-full max-w-full rounded-lg border border-white/[0.08]" />
        </div>
      )}
    </div>
  );
}

export default SelfImprovementPage;
