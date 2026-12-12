import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  AlertTriangle,
  ArrowLeft,
  BellRing,
  Check,
  ImagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import type {
  AlertNotification,
  AlertSeverity,
  BrandCreatePayload,
  BrandHealth,
  BrandProgress,
  ContractObligationInput,
  DetectionKind,
  FeedbackEntry,
} from "../types/contracts";

/* ------------------------------------------------------------------ */
/* constants & helpers                                                 */
/* ------------------------------------------------------------------ */

const KIND_DEFAULTS: Record<DetectionKind, { label: string; unit: string; short: string }> = {
  logo_screentime: { label: "Logo Screentime", unit: "sec", short: "Logo screentime" },
  audio_shoutout: { label: "Audio Shoutouts", unit: "shoutouts", short: "Audio shoutouts" },
  stand_people: { label: "Stand Visitors", unit: "people", short: "Stand people" },
  social_mention: { label: "Social Mentions", unit: "mentions", short: "Social mentions" },
};
const KIND_ORDER: DetectionKind[] = [
  "logo_screentime",
  "audio_shoutout",
  "stand_people",
  "social_mention",
];
const TIERS = ["title", "gold", "silver", "bronze", "partner"];

const HEALTH_STYLE: Record<BrandHealth, { label: string; cls: string; dot: string }> = {
  completed: {
    label: "Completed",
    cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    dot: "bg-emerald-400",
  },
  on_track: {
    label: "On track",
    cls: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    dot: "bg-emerald-500",
  },
  at_risk: {
    label: "At risk",
    cls: "border-amber-500/40 bg-amber-500/15 text-amber-300",
    dot: "bg-amber-400",
  },
  behind: {
    label: "Behind",
    cls: "border-rose-500/40 bg-rose-500/15 text-rose-300",
    dot: "bg-rose-400",
  },
};

const SEVERITY_STYLE: Record<AlertSeverity, { label: string; cls: string }> = {
  info: { label: "Info", cls: "border-[#2F2D2A] bg-[#151412] text-zinc-400" },
  warning: { label: "Warning", cls: "border-amber-500/40 bg-amber-500/15 text-amber-300" },
  critical: { label: "Critical", cls: "border-rose-500/40 bg-rose-500/15 text-rose-300" },
};

const inputCls =
  "w-full rounded-md border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-[#7F557D] focus:outline-none";

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init);
  if (!res.ok) {
    let detail = `Request failed (${res.status})`;
    try {
      const body = (await res.json()) as { detail?: unknown };
      if (typeof body.detail === "string") {
        detail = body.detail;
      } else if (Array.isArray(body.detail)) {
        detail = body.detail
          .map((d: { msg?: string }) => d.msg ?? "invalid input")
          .join("; ");
      }
    } catch {
      /* keep default */
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

function fmtNum(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}

function fmtTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "--:--:--";
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function pct(current: number, target: number): number {
  if (target <= 0) return 0;
  return Math.max(0, Math.min(100, (current / target) * 100));
}

function errMsg(e: unknown): string {
  return e instanceof Error ? e.message : "Something went wrong";
}

/* ------------------------------------------------------------------ */
/* small presentational pieces                                         */
/* ------------------------------------------------------------------ */

function Panel({
  title,
  icon,
  right,
  children,
  accent = "#7F557D",
}: {
  title: string;
  icon: ReactNode;
  right?: ReactNode;
  children: ReactNode;
  accent?: string;
}) {
  return (
    <section
      className="flex flex-col overflow-hidden rounded-lg border border-[#2F2D2A] border-t-2 bg-[#1E1D1B]"
      style={{ borderTopColor: accent }}
    >
      <div className="flex items-center justify-between gap-3 border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
        <div className="flex items-center gap-2 text-xs font-medium text-zinc-100">
          {icon}
          {title}
        </div>
        {right}
      </div>
      {children}
    </section>
  );
}

function BrandAvatar({ brand }: { brand: BrandProgress }) {
  if (brand.logo_url) {
    return (
      <img
        src={brand.logo_url}
        alt={`${brand.name} logo`}
        className="h-10 w-10 shrink-0 rounded-md border border-[#2F2D2A] bg-[#151412] object-contain"
      />
    );
  }
  return (
    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[#2F2D2A] bg-[#151412] font-mono text-sm font-semibold text-zinc-100">
      {brand.name.slice(0, 1).toUpperCase()}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2">
      <div className="font-mono text-[11px] text-zinc-500">{label}</div>
      <div className="mt-1 font-mono text-sm font-semibold text-zinc-100 tabular-nums">{value}</div>
    </div>
  );
}

function BrandCard({
  brand,
  onEdit,
  onDelete,
}: {
  brand: BrandProgress;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const health = HEALTH_STYLE[brand.health];

  return (
    <article className="flex flex-col overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B]">
      <div className="flex items-start justify-between gap-3 border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <BrandAvatar brand={brand} />
          <div className="min-w-0">
            <div className="truncate text-sm font-semibold text-zinc-100">{brand.name}</div>
            <div className="mt-1 flex items-center gap-2">
              <span className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-400">
                {brand.tier}
              </span>
              <span
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[11px] ${health.cls}`}
              >
                <span className={`h-1.5 w-1.5 rounded-full ${health.dot}`} />
                {health.label}
              </span>
            </div>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="font-mono text-[11px] text-zinc-500">Exposure</div>
          <div className="font-mono text-2xl font-semibold leading-none text-zinc-100 tabular-nums">
            {Math.round(brand.exposure_score)}
          </div>
        </div>
      </div>

      <div className="space-y-3 p-4">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Logo sec" value={fmtNum(brand.logo_screentime_sec)} />
          <Metric label="Shoutouts" value={String(brand.audio_shoutouts)} />
          <Metric label="Stand ppl" value={String(brand.stand_people_count)} />
          <Metric label="Social" value={String(brand.social_mentions)} />
        </div>

        <div>
          <div className="mb-1 flex items-center justify-between font-mono text-[11px] text-zinc-400">
            <span>Contract completion</span>
            <span className="text-zinc-100 tabular-nums">{fmtNum(brand.contract_completion_pct)}%</span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-[#151412]">
            <div
              className="h-full rounded-full bg-[#7F557D] transition-colors"
              style={{ width: `${brand.contract_completion_pct}%` }}
            />
          </div>
        </div>

        {brand.obligations.length === 0 ? (
          <p className="rounded border border-dashed border-[#2F2D2A] px-3 py-2 text-[11px] text-zinc-500">
            No contract obligations set. Edit this brand to add deliverables.
          </p>
        ) : (
          <ul className="space-y-2">
            {brand.obligations.map((o) => (
              <li key={o.id}>
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-zinc-100">{o.label}</span>
                  <span className="font-mono text-zinc-400 tabular-nums">
                    {fmtNum(o.current_value)} / {fmtNum(o.target_value)} {o.unit}
                  </span>
                </div>
                <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-[#151412]">
                  <div
                    className="h-full rounded-full bg-[#726E97] transition-colors"
                    style={{ width: `${pct(o.current_value, o.target_value)}%` }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}

        {brand.keywords.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {brand.keywords.map((k) => (
              <span
                key={k}
                className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-400"
              >
                {k}
              </span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-auto flex items-center justify-end gap-2 border-t border-[#2F2D2A] bg-[#151412] px-4 py-2">
        {confirming ? (
          <>
            <span className="mr-auto text-[11px] text-zinc-400">Delete {brand.name} and its data?</span>
            <button
              type="button"
              onClick={onDelete}
              className="rounded-none border border-rose-500/40 bg-rose-500/15 px-3 py-1 font-mono text-[11px] text-rose-300 transition-colors hover:bg-rose-500/25"
            >
              Confirm
            </button>
            <button
              type="button"
              onClick={() => setConfirming(false)}
              className="rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-1 font-mono text-[11px] text-zinc-100 transition-colors hover:bg-[#363430]"
            >
              Cancel
            </button>
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={onEdit}
              className="inline-flex items-center gap-1 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-1 font-mono text-[11px] text-zinc-100 transition-colors hover:bg-[#363430]"
            >
              <Pencil className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
              Edit
            </button>
            <button
              type="button"
              onClick={() => setConfirming(true)}
              className="inline-flex items-center gap-1 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-1 font-mono text-[11px] text-zinc-100 transition-colors hover:bg-[#363430]"
            >
              <Trash2 className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
              Delete
            </button>
          </>
        )}
      </div>
    </article>
  );
}

/* ------------------------------------------------------------------ */
/* Add / Edit brand modal                                              */
/* ------------------------------------------------------------------ */

interface ObligationDraft {
  kind: DetectionKind;
  enabled: boolean;
  label: string;
  target: string;
  unit: string;
}

function draftsFor(brand: BrandProgress | null): ObligationDraft[] {
  return KIND_ORDER.map((kind) => {
    const existing = brand?.obligations.find((o) => o.metric_kind === kind);
    return {
      kind,
      enabled: Boolean(existing),
      label: existing?.label ?? KIND_DEFAULTS[kind].label,
      target: existing ? String(existing.target_value) : "",
      unit: existing?.unit ?? KIND_DEFAULTS[kind].unit,
    };
  });
}

function BrandModal({
  brand,
  onClose,
  onSaved,
}: {
  brand: BrandProgress | null;
  onClose: () => void;
  onSaved: (saved: BrandProgress) => void;
}) {
  const [name, setName] = useState(brand?.name ?? "");
  const [tier, setTier] = useState(brand?.tier ?? "partner");
  const [keywords, setKeywords] = useState(brand?.keywords.join(", ") ?? "");
  const [drafts, setDrafts] = useState<ObligationDraft[]>(() => draftsFor(brand));
  const [logo, setLogo] = useState<File | null>(null);
  const [logoPreview, setLogoPreview] = useState<string | null>(brand?.logo_url ?? null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  useEffect(() => {
    if (!logo) return;
    const url = URL.createObjectURL(logo);
    setLogoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [logo]);

  function patchDraft(kind: DetectionKind, patch: Partial<ObligationDraft>) {
    setDrafts((prev) => prev.map((d) => (d.kind === kind ? { ...d, ...patch } : d)));
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Brand name is required.");
      return;
    }
    const obligations: ContractObligationInput[] = [];
    for (const d of drafts) {
      if (!d.enabled) continue;
      const target = parseFloat(d.target);
      if (!Number.isFinite(target) || target <= 0) {
        setError(`Enter a target greater than 0 for ${KIND_DEFAULTS[d.kind].short}.`);
        return;
      }
      obligations.push({
        metric_kind: d.kind,
        label: d.label.trim() || KIND_DEFAULTS[d.kind].label,
        target_value: target,
        unit: d.unit.trim() || KIND_DEFAULTS[d.kind].unit,
      });
    }
    const payload: BrandCreatePayload = {
      name: trimmed,
      tier,
      keywords: keywords
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean),
      obligations,
    };

    setSaving(true);
    try {
      let saved = brand
        ? await api<BrandProgress>(`/api/status/brands/${brand.id}`, jsonInit("PATCH", payload))
        : await api<BrandProgress>("/api/status/brands", jsonInit("POST", payload));
      if (logo) {
        const form = new FormData();
        form.append("file", logo);
        try {
          saved = await api<BrandProgress>(`/api/status/brands/${saved.id}/logo`, {
            method: "POST",
            body: form,
          });
        } catch (logoErr) {
          onSaved(saved);
          setError(`Brand saved, but logo upload failed: ${errMsg(logoErr)}`);
          setSaving(false);
          return;
        }
      }
      onSaved(saved);
      onClose();
    } catch (err) {
      setError(errMsg(err));
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto bg-black/70 p-4 backdrop-blur-sm"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={submit}
        className="my-6 w-full max-w-xl overflow-hidden rounded-lg border border-[#2F2D2A] border-t-2 border-t-[#7F557D] bg-[#1E1D1B]"
      >
        <div className="flex items-center justify-between border-b border-[#2F2D2A] bg-[#242320] px-4 py-3">
          <span className="text-sm font-semibold text-zinc-100">
            {brand ? `Edit ${brand.name}` : "Add Brand"}
          </span>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="rounded-none p-1 text-zinc-400 transition-colors hover:bg-[#2A2926] hover:text-zinc-100"
          >
            <X className="h-4 w-4" strokeWidth={1.5} />
          </button>
        </div>

        <div className="space-y-4 p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="sm:col-span-2">
              <span className="mb-1 block font-mono text-[11px] text-zinc-400">
                Brand name
              </span>
              <input
                className={inputCls}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Acme Energy"
                autoFocus
              />
            </label>
            <label>
              <span className="mb-1 block font-mono text-[11px] text-zinc-400">
                Tier
              </span>
              <select className={inputCls} value={tier} onChange={(e) => setTier(e.target.value)}>
                {(TIERS.includes(tier) ? TIERS : [...TIERS, tier]).map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <label className="block">
            <span className="mb-1 block font-mono text-[11px] text-zinc-400">
              Keywords (comma separated)
            </span>
            <input
              className={inputCls}
              value={keywords}
              onChange={(e) => setKeywords(e.target.value)}
              placeholder="acme, acme energy, #acme"
            />
          </label>

          <div>
            <span className="mb-1 block font-mono text-[11px] text-zinc-400">
              Logo (optional)
            </span>
            <div className="flex items-center gap-3">
              {logoPreview ? (
                <img
                  src={logoPreview}
                  alt="Logo preview"
                  className="h-12 w-12 rounded-md border border-[#2F2D2A] bg-[#151412] object-contain"
                />
              ) : (
                <div className="flex h-12 w-12 items-center justify-center rounded-md border border-dashed border-[#2F2D2A] text-zinc-500">
                  <ImagePlus className="h-4 w-4" strokeWidth={1.5} />
                </div>
              )}
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.gif,.svg,image/*"
                onChange={(e) => setLogo(e.target.files?.[0] ?? null)}
                className="text-xs text-zinc-400 file:mr-3 file:cursor-pointer file:rounded-none file:border file:border-[#3F3D38] file:bg-[#2A2926] file:px-3 file:py-1 file:font-mono file:text-[11px] file:text-zinc-100"
              />
            </div>
          </div>

          <div>
            <span className="mb-2 block font-mono text-[11px] text-zinc-400">
              Contract obligations
            </span>
            <div className="space-y-2">
              {drafts.map((d) => (
                <div
                  key={d.kind}
                  className={`rounded-md border px-3 py-2 ${
                    d.enabled ? "border-[#7F557D]/60 bg-[#242320]" : "border-[#2F2D2A] bg-[#151412]"
                  }`}
                >
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-zinc-100">
                    <input
                      type="checkbox"
                      checked={d.enabled}
                      onChange={(e) => patchDraft(d.kind, { enabled: e.target.checked })}
                      className="accent-[#7F557D]"
                    />
                    {KIND_DEFAULTS[d.kind].short}
                  </label>
                  {d.enabled && (
                    <div className="mt-2 grid grid-cols-6 gap-2">
                      <input
                        className={`${inputCls} col-span-3`}
                        value={d.label}
                        onChange={(e) => patchDraft(d.kind, { label: e.target.value })}
                        placeholder="Label"
                        aria-label="Obligation label"
                      />
                      <input
                        className={`${inputCls} col-span-2`}
                        value={d.target}
                        onChange={(e) => patchDraft(d.kind, { target: e.target.value })}
                        placeholder="Target"
                        inputMode="decimal"
                        aria-label="Target value"
                      />
                      <input
                        className={inputCls}
                        value={d.unit}
                        onChange={(e) => patchDraft(d.kind, { unit: e.target.value })}
                        placeholder="Unit"
                        aria-label="Unit"
                      />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {error && (
            <div className="rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#2F2D2A] bg-[#151412] px-4 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-2 font-mono text-xs text-zinc-100 transition-colors hover:bg-[#363430]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-none bg-[#7F557D] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#8E628C] disabled:opacity-60"
          >
            <Check className="h-3.5 w-3.5 text-white" strokeWidth={1.5} />
            {saving ? "Saving…" : brand ? "Save changes" : "Add brand"}
          </button>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* page                                                                */
/* ------------------------------------------------------------------ */

export function StatusPage() {
  const [brands, setBrands] = useState<BrandProgress[]>([]);
  const [feedback, setFeedback] = useState<FeedbackEntry[]>([]);
  const [alerts, setAlerts] = useState<AlertNotification[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [wsOnline, setWsOnline] = useState(false);
  const [modal, setModal] = useState<{ brand: BrandProgress | null } | null>(null);
  const [note, setNote] = useState("");
  const [noteBrand, setNoteBrand] = useState("");
  const [noteBusy, setNoteBusy] = useState(false);
  const [checking, setChecking] = useState(false);
  const [checkMsg, setCheckMsg] = useState<string | null>(null);
  const [showAcked, setShowAcked] = useState(false);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    try {
      const [b, f, a] = await Promise.all([
        api<BrandProgress[]>("/api/status/brands"),
        api<FeedbackEntry[]>("/api/status/feedback?limit=100"),
        api<AlertNotification[]>("/api/status/alerts?limit=100"),
      ]);
      if (!mounted.current) return;
      setBrands(b);
      setFeedback(f);
      setAlerts(a);
      setApiError(null);
    } catch (e) {
      if (mounted.current) setApiError(errMsg(e));
    } finally {
      if (mounted.current) setLoaded(true);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void refresh();
    const timer = window.setInterval(() => void refresh(), 15000);
    return () => {
      mounted.current = false;
      window.clearInterval(timer);
    };
  }, [refresh]);

  // Live updates over /ws/events
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnect: number | null = null;
    let disposed = false;

    function connect() {
      if (disposed) return;
      const proto = window.location.protocol === "https:" ? "wss:" : "ws:";
      ws = new WebSocket(`${proto}//${window.location.host}/ws/events`);
      ws.onopen = () => {
        if (disposed) return;
        setWsOnline(true);
        void refresh();
      };
      ws.onmessage = (ev) => {
        if (disposed) return;
        let msg: { type?: string; payload?: Record<string, unknown> };
        try {
          msg = JSON.parse(ev.data as string) as typeof msg;
        } catch {
          return;
        }
        const payload = msg.payload ?? {};
        if (msg.type === "status.brand_updated") {
          const action = payload.action as string | undefined;
          const brandId = payload.brand_id as string | undefined;
          const brand = payload.brand as BrandProgress | null | undefined;
          if (action === "deleted" && brandId) {
            setBrands((prev) => prev.filter((b) => b.id !== brandId));
          } else if (brand) {
            setBrands((prev) =>
              prev.some((b) => b.id === brand.id)
                ? prev.map((b) => (b.id === brand.id ? brand : b))
                : [...prev, brand],
            );
          }
        } else if (msg.type === "status.feedback") {
          const entry = payload.entry as FeedbackEntry | undefined;
          if (entry) {
            setFeedback((prev) =>
              prev.some((f) => f.id === entry.id) ? prev : [entry, ...prev].slice(0, 200),
            );
          }
        } else if (msg.type === "status.alert") {
          const alert = payload.alert as AlertNotification | undefined;
          if (alert) {
            setAlerts((prev) =>
              prev.some((a) => a.id === alert.id)
                ? prev.map((a) => (a.id === alert.id ? alert : a))
                : [alert, ...prev].slice(0, 200),
            );
          }
        }
      };
      ws.onclose = () => {
        if (disposed) return;
        setWsOnline(false);
        reconnect = window.setTimeout(connect, 4000);
      };
      ws.onerror = () => ws?.close();
    }

    connect();
    return () => {
      disposed = true;
      if (reconnect) window.clearTimeout(reconnect);
      ws?.close();
    };
  }, [refresh]);

  function upsertBrand(saved: BrandProgress) {
    setBrands((prev) =>
      prev.some((b) => b.id === saved.id)
        ? prev.map((b) => (b.id === saved.id ? saved : b))
        : [...prev, saved],
    );
    void refresh();
  }

  async function deleteBrand(id: string) {
    try {
      await api<{ deleted: boolean }>(`/api/status/brands/${id}`, { method: "DELETE" });
      setBrands((prev) => prev.filter((b) => b.id !== id));
      void refresh();
    } catch (e) {
      setApiError(errMsg(e));
    }
  }

  async function submitNote(e: FormEvent) {
    e.preventDefault();
    const message = note.trim();
    if (!message) return;
    setNoteBusy(true);
    try {
      const entry = await api<FeedbackEntry>(
        "/api/status/feedback",
        jsonInit("POST", {
          brand_id: noteBrand || null,
          source_module: "status",
          category: "note",
          message,
        }),
      );
      setFeedback((prev) => (prev.some((f) => f.id === entry.id) ? prev : [entry, ...prev]));
      setNote("");
      setApiError(null);
    } catch (err) {
      setApiError(errMsg(err));
    } finally {
      setNoteBusy(false);
    }
  }

  async function runCheck() {
    setChecking(true);
    setCheckMsg(null);
    try {
      const created = await api<AlertNotification[]>("/api/status/alerts/evaluate", {
        method: "POST",
      });
      setAlerts((prev) => {
        const known = new Set(prev.map((a) => a.id));
        return [...created.filter((a) => !known.has(a.id)), ...prev];
      });
      setCheckMsg(
        brands.length === 0
          ? "Add a brand first - nothing to evaluate yet."
          : created.length > 0
            ? `${created.length} new alert${created.length === 1 ? "" : "s"} generated.`
            : "All obligations on pace - no new alerts.",
      );
      void refresh();
    } catch (e) {
      setCheckMsg(errMsg(e));
    } finally {
      setChecking(false);
    }
  }

  async function ack(id: string) {
    try {
      const updated = await api<AlertNotification>(`/api/status/alerts/${id}/ack`, {
        method: "PATCH",
      });
      setAlerts((prev) => prev.map((a) => (a.id === id ? updated : a)));
    } catch (e) {
      setApiError(errMsg(e));
    }
  }

  const openAlerts = useMemo(() => alerts.filter((a) => !a.acknowledged), [alerts]);
  const visibleAlerts = showAcked ? alerts : openAlerts;
  const avgCompletion = useMemo(
    () =>
      brands.length === 0
        ? null
        : brands.reduce((s, b) => s + b.contract_completion_pct, 0) / brands.length,
    [brands],
  );
  const atRisk = brands.filter((b) => b.health === "at_risk" || b.health === "behind").length;

  const kpis = [
    { label: "Partner brands", value: String(brands.length), dot: "bg-[#7F557D]" },
    {
      label: "Avg contract progress",
      value: avgCompletion === null ? "--" : `${Math.round(avgCompletion)}%`,
      dot: "bg-[#7F557D]",
    },
    { label: "Brands needing attention", value: String(atRisk), dot: "bg-zinc-400" },
    { label: "Open alerts", value: String(openAlerts.length), dot: "bg-zinc-400" },
  ];

  return (
    <div className="space-y-6">
      {/* header */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#2F2D2A] pb-4">
        <div className="flex items-center gap-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[#2F2D2A] bg-[#151412] text-zinc-400">
            <ShieldCheck className="h-4 w-4" strokeWidth={1.5} />
          </div>
          <div>
            <h1 className="text-lg font-semibold tracking-tight text-zinc-100">Brands</h1>
            <p className="text-xs text-zinc-400">
              Brand obligations, live feedback, and AI alert engine.
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span className="flex items-center gap-2 rounded border border-[#2F2D2A] bg-[#1E1D1B] px-2 py-1 font-mono text-[11px] text-zinc-400">
            <span className={`h-1.5 w-1.5 rounded-full ${wsOnline ? "bg-[#7F557D]" : "bg-zinc-500"}`} />
            {wsOnline ? "Live" : "Offline"}
          </span>
          <button
            type="button"
            onClick={() => setModal({ brand: null })}
            className="inline-flex items-center gap-2 rounded-none bg-[#7F557D] px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-[#8E628C]"
          >
            <Plus className="h-3.5 w-3.5 text-white" strokeWidth={1.5} />
            Add Brand
          </button>
          <Link
            to="/"
            className="inline-flex items-center gap-2 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-2 font-mono text-xs text-zinc-100 transition-colors hover:bg-[#363430]"
          >
            <ArrowLeft className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.5} />
            Main Dash
          </Link>
        </div>
      </div>

      {apiError && (
        <div className="flex items-start justify-between gap-3 rounded-md border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
          <span>{apiError}</span>
          <button type="button" onClick={() => setApiError(null)} aria-label="Dismiss">
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}

      {/* KPI strip */}
      <section className="grid grid-cols-2 divide-y divide-[#2F2D2A] overflow-hidden rounded-lg border border-[#2F2D2A] bg-[#1E1D1B] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        {kpis.map((k) => (
          <div key={k.label} className="p-4">
            <span className="flex items-center gap-2 font-mono text-[11px] text-zinc-400">
              <span className={`h-1.5 w-1.5 rounded-full ${k.dot}`} />
              {k.label}
            </span>
            <div className="mt-2 font-mono text-2xl font-semibold text-zinc-100 tabular-nums">
              {k.value}
            </div>
          </div>
        ))}
      </section>

      {/* brand progress */}
      <Panel
        title="Brand Progress"
        icon={<ShieldCheck className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />}
        right={
          <button
            type="button"
            onClick={() => void refresh()}
            className="inline-flex items-center gap-1 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-1 font-mono text-[11px] text-zinc-100 transition-colors hover:bg-[#363430]"
          >
            <RefreshCw className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
            Refresh
          </button>
        }
      >
        {!loaded ? (
          <div className="px-4 py-10 text-center font-mono text-xs text-zinc-500">Loading…</div>
        ) : brands.length === 0 ? (
          <div className="flex flex-col items-center gap-3 px-4 py-12 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-md border border-[#2F2D2A] bg-[#151412] text-zinc-400">
              <ShieldCheck className="h-5 w-5" strokeWidth={1.5} />
            </div>
            <div>
              <div className="text-sm font-medium text-zinc-100">No sponsor brands yet</div>
              <p className="mt-1 max-w-md text-xs text-zinc-400">
                Add a partner brand with its contract obligations. Exposure, completion and
                health will update live as the Computer Vision module reports detections.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setModal({ brand: null })}
              className="inline-flex items-center gap-2 rounded-none bg-[#7F557D] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#8E628C]"
            >
              <Plus className="h-3.5 w-3.5 text-white" strokeWidth={1.5} />
              Add your first brand
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 p-4 xl:grid-cols-2">
            {brands.map((b) => (
              <BrandCard
                key={b.id}
                brand={b}
                onEdit={() => setModal({ brand: b })}
                onDelete={() => void deleteBrand(b.id)}
              />
            ))}
          </div>
        )}
      </Panel>

      {/* logs */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel
          title="Live Feedback Log"
          icon={<Send className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />}
          right={
            <span className="font-mono text-[11px] text-zinc-500 tabular-nums">{feedback.length} entries</span>
          }
        >
          <form
            onSubmit={(e) => void submitNote(e)}
            className="flex flex-wrap gap-2 border-b border-[#2F2D2A] px-4 py-3"
          >
            <select
              className={`${inputCls} w-auto`}
              value={noteBrand}
              onChange={(e) => setNoteBrand(e.target.value)}
              aria-label="Brand for note"
            >
              <option value="">General</option>
              {brands.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <input
              className={`${inputCls} min-w-0 flex-1`}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Log a manual floor note…"
            />
            <button
              type="submit"
              disabled={noteBusy || !note.trim()}
              className="inline-flex items-center gap-1 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-2 font-mono text-xs text-zinc-100 transition-colors hover:bg-[#363430] disabled:opacity-50"
            >
              <Plus className="h-3.5 w-3.5 text-zinc-400" strokeWidth={1.5} />
              Add
            </button>
          </form>
          <div className="max-h-96 divide-y divide-[#2F2D2A] overflow-y-auto">
            {feedback.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-zinc-500">
                No feedback yet. Detections and notes will stream in here live.
              </div>
            ) : (
              feedback.map((f) => (
                <div key={f.id} className="flex gap-3 px-4 py-3 text-xs">
                  <span className="shrink-0 font-mono text-[11px] text-zinc-500 tabular-nums">
                    {fmtTime(f.created_at)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-400">
                        {f.source_module}
                      </span>
                      <span className="font-mono text-[11px] text-zinc-500">{f.category}</span>
                      {f.brand_name && (
                        <span className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-100">
                          {f.brand_name}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 text-zinc-100">{f.message}</p>
                  </div>
                </div>
              ))
            )}
          </div>
        </Panel>

        <Panel
          title="Alert & AI Suggestions Log"
          icon={<BellRing className="h-4 w-4 text-zinc-400" strokeWidth={1.5} />}
          right={
            <button
              type="button"
              onClick={() => void runCheck()}
              disabled={checking}
              className="inline-flex items-center gap-2 rounded-none bg-[#7F557D] px-3 py-1 font-mono text-[11px] font-medium text-white transition-colors hover:bg-[#8E628C] disabled:opacity-60"
            >
              <Sparkles className="h-3.5 w-3.5 text-white" strokeWidth={1.5} />
              {checking ? "Checking…" : "Run AI Check"}
            </button>
          }
        >
          <div className="flex items-center justify-between gap-3 border-b border-[#2F2D2A] px-4 py-2 text-[11px] text-zinc-400 tabular-nums">
            <span>{checkMsg ?? `${openAlerts.length} open alert${openAlerts.length === 1 ? "" : "s"}`}</span>
            <label className="flex cursor-pointer items-center gap-2 font-mono text-[11px] text-zinc-400">
              <input
                type="checkbox"
                checked={showAcked}
                onChange={(e) => setShowAcked(e.target.checked)}
                className="accent-[#7F557D]"
              />
              Show acknowledged
            </label>
          </div>
          <div className="max-h-96 divide-y divide-[#2F2D2A] overflow-y-auto">
            {visibleAlerts.length === 0 ? (
              <div className="px-4 py-8 text-center text-xs text-zinc-500">
                No open alerts. Run an AI check to compare progress against contract pace.
              </div>
            ) : (
              visibleAlerts.map((a) => {
                const sev = SEVERITY_STYLE[a.severity];
                return (
                  <div key={a.id} className={`px-4 py-3 text-xs ${a.acknowledged ? "opacity-55" : ""}`}>
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded border px-2 py-1 font-mono text-[11px] ${sev.cls}`}
                          >
                            {sev.label}
                          </span>
                          <span className="font-medium text-zinc-100">{a.title}</span>
                          {a.brand_name && (
                            <span className="rounded border border-[#2F2D2A] bg-[#151412] px-2 py-1 font-mono text-[11px] text-zinc-100">
                              {a.brand_name}
                            </span>
                          )}
                        </div>
                        <p className="mt-1 text-zinc-400">{a.message}</p>
                      </div>
                      <span className="shrink-0 font-mono text-[11px] text-zinc-500 tabular-nums">
                        {fmtTime(a.created_at)}
                      </span>
                    </div>
                    {a.suggestion && (
                      <div className="mt-2 flex gap-2 rounded border border-[#2F2D2A] bg-[#151412] px-3 py-2 text-zinc-100">
                        <Sparkles className="mt-1 h-3.5 w-3.5 shrink-0 text-zinc-400" strokeWidth={1.5} />
                        <span>{a.suggestion}</span>
                      </div>
                    )}
                    {!a.acknowledged && (
                      <div className="mt-2 flex justify-end">
                        <button
                          type="button"
                          onClick={() => void ack(a.id)}
                          className="inline-flex items-center gap-1 rounded-none border border-[#3F3D38] bg-[#2A2926] px-3 py-1 font-mono text-[11px] text-zinc-100 transition-colors hover:bg-[#363430]"
                        >
                          <Check className="h-3 w-3 text-zinc-400" strokeWidth={1.5} />
                          Acknowledge
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
          <div className="mt-auto flex items-center gap-2 border-t border-[#2F2D2A] bg-[#151412] px-4 py-2 font-mono text-[11px] text-zinc-500">
            <AlertTriangle className="h-3.5 w-3.5" strokeWidth={1.5} />
            Suggestions are generated from CV detections vs. contract pace.
          </div>
        </Panel>
      </div>

      {modal && (
        <BrandModal
          key={modal.brand?.id ?? "new"}
          brand={modal.brand}
          onClose={() => setModal(null)}
          onSaved={upsertBrand}
        />
      )}
    </div>
  );
}
