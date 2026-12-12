import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Check, FlaskConical, RefreshCw, Trash2, X } from "lucide-react";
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

function Thumb({ src, label, onOpen }: { src?: string | null; label: string; onOpen: (u: string) => void }) {
  return (
    <div className="min-w-0 flex-1">
      <div className="mb-1 font-mono text-[9px] tracking-wider text-zinc-500">{label}</div>
      {src ? (
        <button
          type="button"
          onClick={() => onOpen(src)}
          className="block h-28 w-full overflow-hidden rounded-md border border-[#2F2D2A] bg-[#171614] transition hover:border-[#726E97]"
        >
          <img src={src} alt={label} className="h-full w-full object-contain" />
        </button>
      ) : (
        <div className="flex h-28 items-center justify-center rounded-md border border-dashed border-[#2F2D2A] bg-[#171614] font-mono text-[10px] text-zinc-600">
          no image
        </div>
      )}
    </div>
  );
}

function ReviewCard({
  review,
  brands,
  onOpen,
  onDone,
}: {
  review: PendingReview;
  brands: BrandProgress[];
  onOpen: (u: string) => void;
  onDone: () => void;
}) {
  const [brandId, setBrandId] = useState(review.brand_id);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const conf = pct(review.confidence);

  const act = async (kind: "accept" | "deny") => {
    setBusy(true);
    try {
      const res =
        kind === "accept"
          ? await api<{ message?: string }>(
              `/api/learning/reviews/${review.id}/accept`,
              jsonPost({ brand_id: brandId }),
            )
          : await api<{ message?: string }>(`/api/learning/reviews/${review.id}/deny`, jsonPost());
      setMsg({
        ok: true,
        text: res?.message ?? (kind === "accept" ? "Accepted and learned." : "Denied and suppressed."),
      });
      window.setTimeout(onDone, 1400);
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : "Action failed" });
      setBusy(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
      <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-4 py-2.5">
        <span className="truncate text-sm font-medium text-zinc-100">{review.brand_name}</span>
        <span className="rounded border border-[#726E97]/50 bg-[#726E97]/15 px-2 py-0.5 font-mono text-[10px] uppercase text-[#B4B0D6]">
          {review.method}
        </span>
      </div>
      <div className="space-y-3 p-4">
        <div className="flex gap-3">
          <Thumb src={review.crop_url} label="CROP" onOpen={onOpen} />
          <Thumb src={review.evidence_url} label="EVIDENCE" onOpen={onOpen} />
        </div>

        <div>
          <div className="flex items-center justify-between font-mono text-[10px] text-zinc-400">
            <span>CONFIDENCE</span>
            <span className="text-zinc-100">{conf.toFixed(0)}%</span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#171614]">
            <div className="h-full rounded-full bg-[#726E97]" style={{ width: `${conf}%` }} />
          </div>
        </div>

        {review.matched_text && (
          <div className="font-mono text-[11px] text-zinc-400">
            matched: <span className="text-[#C9A0C7]">"{review.matched_text}"</span>
          </div>
        )}
        <div className="flex items-center justify-between font-mono text-[10px] text-zinc-500">
          <span className="truncate">{review.source_name}</span>
          <span>{fmtDate(review.created_at)}</span>
        </div>

        {brands.length > 0 && (
          <label className="block">
            <span className="font-mono text-[10px] tracking-wider text-zinc-500">REASSIGN BRAND</span>
            <select
              value={brandId}
              onChange={(e) => setBrandId(e.target.value)}
              disabled={busy}
              className="mt-1 w-full rounded-md border border-[#2F2D2A] bg-[#171614] px-2 py-1.5 text-xs text-zinc-200 outline-none focus:border-[#726E97]"
            >
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {msg && (
          <div
            className={`rounded-md border px-3 py-2 text-xs ${
              msg.ok
                ? "border-[#726E97]/50 bg-[#726E97]/10 text-[#B4B0D6]"
                : "border-rose-500/40 bg-rose-500/10 text-rose-300"
            }`}
          >
            {msg.text}
          </div>
        )}

        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void act("accept")}
            className="btn-chrome-indigo flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" /> Accept &amp; Learn
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void act("deny")}
            className="btn-chrome-plum flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-2 text-xs font-medium text-[#EED7ED] disabled:opacity-50"
          >
            <X className="h-3.5 w-3.5" /> Deny &amp; Suppress
          </button>
        </div>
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

  const load = useCallback(async () => {
    try {
      const [s, p, h, r] = await Promise.all([
        api<LearningSummary>("/api/learning/summary"),
        api<PendingReview[]>("/api/learning/reviews?status=pending"),
        api<PendingReview[]>("/api/learning/reviews?status=all"),
        api<BrandLearningRule[]>("/api/learning/rules"),
      ]);
      setSummary(s);
      setPending(p);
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

  const kpis = [
    { label: "PENDING REVIEW", value: summary ? String(summary.pending_count) : "--", sub: "awaiting human", dot: "bg-[#7F557D]" },
    {
      label: "ACCEPTANCE RATE",
      value: summary && summary.accuracy_pct !== null ? `${summary.accuracy_pct.toFixed(0)}%` : "--",
      sub: summary ? `${summary.accepted_count} accepted / ${summary.denied_count} denied` : "accepted vs denied",
      dot: "bg-[#726E97]",
    },
    { label: "LEARNED TEMPLATES", value: summary ? String(summary.templates_learned) : "--", sub: "positive visual templates", dot: "bg-[#726E97]" },
    { label: "BLOCKED FALSE POSITIVES", value: summary ? String(summary.negative_rules_learned) : "--", sub: "suppression rules", dot: "bg-zinc-400" },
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
          <Link to="/" className="btn-chrome flex items-center gap-1.5 rounded-md px-3 py-2 text-xs text-zinc-100">
            <ArrowLeft className="h-3.5 w-3.5" /> Back to Main Dash
          </Link>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void simulate()}
              className="btn-chrome-plum flex items-center gap-1.5 rounded-md px-3 py-2 text-xs text-[#EED7ED]"
            >
              <FlaskConical className="h-3.5 w-3.5" /> Test Uncertain Match
            </button>
            <button
              type="button"
              onClick={() => void load()}
              className="btn-chrome flex items-center gap-1.5 rounded-md px-3 py-2 text-xs text-zinc-100"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Refresh
            </button>
          </div>
        </div>
        <div className="mt-4 text-center">
          <h1 className="text-2xl font-semibold tracking-tight text-white">Self-Improvement</h1>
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
        <div className="flex items-center justify-between rounded-md border border-[#726E97]/50 bg-[#726E97]/10 px-3 py-2 text-xs text-[#B4B0D6]">
          {notice}
          <button type="button" onClick={() => setNotice(null)}>
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <section className="grid grid-cols-2 divide-y divide-[#2F2D2A] overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {kpis.map((cell) => (
          <div key={cell.label} className="px-4 py-3.5">
            <span className="flex items-center gap-1.5 font-mono text-[10px] tracking-wider text-zinc-300">
              <span className={`h-1.5 w-1.5 rounded-full ${cell.dot}`} />
              {cell.label}
            </span>
            <div className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">{cell.value}</div>
            <div className="mt-0.5 font-mono text-[10px] text-zinc-500">{cell.sub}</div>
          </div>
        ))}
      </section>

      <section className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
        <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
          <span className="font-mono text-[11px] tracking-wider text-zinc-200">PENDING UNCERTAIN RECOGNITIONS</span>
          <span className="font-mono text-[10px] text-zinc-500">{pending.length} pending</span>
        </div>
        {pending.length === 0 ? (
          <div className="px-4 py-10 text-center text-xs text-zinc-500">
            No uncertain detections awaiting review. Use "Test Uncertain Match" to simulate one.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 p-4 md:grid-cols-2 xl:grid-cols-3">
            {pending.map((r) => (
              <ReviewCard key={r.id} review={r} brands={brands} onOpen={setLightbox} onDone={() => void load()} />
            ))}
          </div>
        )}
      </section>

      <section className="overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
        <div className="flex flex-wrap items-center gap-2 border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
          <span className="mr-3 font-mono text-[11px] tracking-wider text-zinc-200">LEARNED KNOWLEDGE BANK</span>
          {tabs.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`${tab === t.id ? "btn-chrome-indigo" : "btn-chrome"} rounded-md px-3 py-1.5 text-[11px]`}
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
                  <div key={r.id} className="overflow-hidden rounded-md border border-[#2F2D2A] bg-[#171614]">
                    <button type="button" onClick={() => setLightbox(r.value)} className="block h-24 w-full">
                      <img src={r.value} alt={r.brand_name ?? r.brand_id} className="h-full w-full object-contain" />
                    </button>
                    <div className="flex items-center justify-between gap-1 border-t border-[#2F2D2A] px-2 py-1.5">
                      <span className="truncate text-[11px] text-[#B4B0D6]">{r.brand_name ?? r.brand_id}</span>
                      <button
                        type="button"
                        onClick={() => void deleteRule(r.id)}
                        className="text-zinc-500 hover:text-[#C9A0C7]"
                        aria-label="Delete template"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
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
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] ${
                          positive
                            ? "border-[#726E97]/50 bg-[#726E97]/15 text-[#B4B0D6]"
                            : "border-[#7F557D]/50 bg-[#7F557D]/15 text-[#C9A0C7]"
                        }`}
                      >
                        {r.rule_type}
                      </span>
                      <span className="min-w-0 flex-1 truncate font-mono text-xs text-zinc-200">{r.value}</span>
                      <span className="hidden text-[11px] text-zinc-500 sm:inline">{r.brand_name ?? r.brand_id}</span>
                      <span className="hidden font-mono text-[10px] text-zinc-600 md:inline">{fmtDate(r.created_at)}</span>
                      <button
                        type="button"
                        onClick={() => void deleteRule(r.id)}
                        className="text-zinc-500 hover:text-[#C9A0C7]"
                        aria-label="Delete rule"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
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
                      className={`rounded border px-2 py-0.5 font-mono text-[10px] uppercase ${
                        r.status === "accepted"
                          ? "border-[#726E97]/50 bg-[#726E97]/15 text-[#B4B0D6]"
                          : "border-[#7F557D]/50 bg-[#7F557D]/15 text-[#C9A0C7]"
                      }`}
                    >
                      {r.status}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-zinc-200">
                      {r.brand_name} <span className="text-zinc-500">· {r.method} · {pct(r.confidence).toFixed(0)}%</span>
                    </span>
                    <span className="hidden text-[11px] text-zinc-500 sm:inline">{r.source_name}</span>
                    <span className="font-mono text-[10px] text-zinc-600">{fmtDate(r.resolved_at ?? r.created_at)}</span>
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
