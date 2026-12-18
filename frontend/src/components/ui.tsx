import { useEffect, useId, useRef, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { X } from "lucide-react";
import { EVENTS } from "../data/mock";
import type { Partner } from "../data/types";
import { PACE_LABEL, PACE_STYLE, type PaceStatus, type Scope } from "../lib/kpi";
import { useStore } from "../data/store";
import { MediaImage } from "./MediaImage";
import { LOGOS } from "../data/logos";
import { Select } from "./Select";

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(" ");
}

export function Card({ children, className, pad = true }: { children: ReactNode; className?: string; pad?: boolean }) {
  return (
    <div className={cx("rounded-lg border border-line bg-surface", pad && "p-4 sm:p-5", className)}>
      {children}
    </div>
  );
}

export function PageHeader({
  title, subtitle, actions, crumbs,
}: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; crumbs?: { to?: string; label: string }[] }) {
  return (
    <div className="flex flex-col gap-2.5">
      {crumbs && (
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-1.5 text-[12.5px] text-muted">
          {crumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1.5">
              {i > 0 && <span aria-hidden="true" className="text-ink/25">/</span>}
              {c.to ? <Link to={c.to} className="hover:text-ink">{c.label}</Link> : <span className="text-ink">{c.label}</span>}
            </span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-5">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="text-[22px] leading-[1.2] font-semibold tracking-[-0.025em] sm:text-[24px]">{title}</h1>
          {subtitle && <p className="max-w-[72ch] text-[13.5px] text-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </div>
  );
}

export function SectionTitle({ title, sub, action }: { title: ReactNode; sub?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em]">{title}</h2>
        {sub && <p className="text-[12.5px] text-muted">{sub}</p>}
      </div>
      {action}
    </div>
  );
}

type BtnVariant = "primary" | "secondary" | "ghost" | "danger";
const BTN: Record<BtnVariant, string> = {
  primary: "bg-ink text-bg hover:bg-ink/85",
  secondary: "border border-line bg-surface text-ink shadow-[0_1px_1px_rgb(0_0_0/0.03)] hover:border-ink/20 hover:bg-surface-2",
  ghost: "text-muted hover:bg-ink/[0.05] hover:text-ink",
  danger: "border border-danger/25 bg-surface text-danger hover:bg-danger/[0.06]",
};

export function Button({
  children, variant = "secondary", onClick, to, type = "button", disabled, className, size = "md",
}: {
  children: ReactNode; variant?: BtnVariant; onClick?: () => void; to?: string; type?: "button" | "submit";
  disabled?: boolean; className?: string; size?: "sm" | "md";
}) {
  const cls = cx(
    "inline-flex items-center justify-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed disabled:opacity-50 [&_svg]:h-[15px] [&_svg]:w-[15px]",
    size === "sm" ? "h-7 px-2.5 text-[12.5px]" : "h-8 px-3 text-[13px]",
    BTN[variant],
    className,
  );
  if (to) return <Link to={to} className={cls}>{children}</Link>;
  return <button type={type} onClick={onClick} disabled={disabled} className={cls}>{children}</button>;
}

export function PacePill({ status, label }: { status: PaceStatus; label?: string }) {
  const s = PACE_STYLE[status];
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-[5px] px-1.5 py-px text-[11.5px] font-medium whitespace-nowrap", s.bg, s.fg)}>
      <span className={cx("h-1.5 w-1.5 rounded-full", s.bar)} />
      {label ?? PACE_LABEL[status]}
    </span>
  );
}

export function Pill({ children, tone = "neutral" }: { children: ReactNode; tone?: "neutral" | "accent" | "hl" | "success" | "danger" | "warning" }) {
  const t = {
    neutral: "bg-ink/[0.05] text-ink/80",
    accent: "bg-accent-soft text-accent-strong",
    hl: "bg-hl/15 text-ink",
    success: "bg-success/12 text-success",
    danger: "bg-danger/12 text-danger",
    warning: "bg-warning/14 text-warning",
  }[tone];
  return <span className={cx("inline-flex items-center rounded-[5px] px-1.5 py-px text-[11.5px] font-medium whitespace-nowrap", t)}>{children}</span>;
}

/** Progress bar; the dark tick marks where the value should be by now. */
export function PaceBar({ value, status, marker, height = 6, label }: { value: number; status?: PaceStatus; marker?: number; height?: number; label?: string }) {
  const color = status ? PACE_STYLE[status].bar : "bg-accent";
  return (
    <div
      className="relative rounded-full bg-ink/[0.06]"
      style={{ height }}
      role="progressbar"
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div className={cx("anim-bar h-full rounded-full transition-[width] duration-500 ease-out", color)} style={{ width: `${Math.max(value > 0 ? 2 : 0, Math.min(100, value))}%` }} />
      {marker !== undefined && marker > 0 && marker < 100 && (
        <div className="absolute -top-[3px] -bottom-[3px] w-[1.5px] rounded bg-ink/80" style={{ left: `${marker}%` }} title="Where it should be by now" />
      )}
    </div>
  );
}

export function Stat({ label, value, unit, note, tone, to }: { label: string; value: ReactNode; unit?: string; note?: ReactNode; tone?: "good" | "bad" | "warn"; to?: string }) {
  const inner = (
    <>
      <span className="text-[12.5px] text-muted">{label}</span>
      <span className="flex items-baseline gap-1.5">
        <span className="text-[26px] leading-none font-semibold tracking-[-0.03em] tabular-nums">{value}</span>
        {unit && <span className="text-[13px] text-muted">{unit}</span>}
      </span>
      {note && (
        <span className={cx("text-[12px]", tone === "good" ? "text-success" : tone === "bad" ? "text-danger" : tone === "warn" ? "text-warning" : "text-muted")}>
          {note}
        </span>
      )}
    </>
  );
  const cls = "flex flex-col gap-2 rounded-lg border border-line bg-surface p-4";
  return to ? <Link to={to} className={cx(cls, "transition-colors hover:border-ink/25")}>{inner}</Link> : <div className={cls}>{inner}</div>;
}

/**
 * A brand's mark: its real logo on a white tile when we have one, else its initials on its colour.
 * Wide wordmarks get a wider tile (up to 2.2 × the height) so they stay readable.
 */
export function BrandMark({ partner, size = 40 }: { partner: Partner; size?: number }) {
  if (partner.logo) return (
    <span aria-hidden="true" className="inline-flex shrink-0 items-center justify-center rounded-lg bg-white p-1 ring-1 ring-black/[0.06]" style={{ width: size, height: size }}>
      <MediaImage url={partner.logo} alt={partner.initials} className="h-full w-full object-contain" />
    </span>
  );
  const logo = LOGOS[partner.artworkId ?? partner.id];
  if (logo) {
    const pad = Math.max(2, Math.round(size * 0.12));
    const inner = size - pad * 2;
    const width = Math.round(Math.min(size * 2.2, Math.max(size, logo.aspect * inner + pad * 2)));
    return (
      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center rounded-xl ring-1 ring-black/[0.06]"
        style={{ width, height: size, padding: pad, borderRadius: Math.min(8, size * 0.2), background: logo.onDark ? partner.color : "#fff" }}
      >
        <img src={logo.src} alt="" draggable={false} className="h-full w-full object-contain" />
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center font-semibold text-white"
      style={{ width: size, height: size, borderRadius: Math.min(8, size * 0.2), background: partner.color, fontSize: size * 0.36 }}
    >
      {partner.initials}
    </span>
  );
}

export function Tabs<T extends string>({ tabs, value, onChange, label }: { tabs: { id: T; label: ReactNode }[]; value: T; onChange: (v: T) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="-mb-px flex gap-1 overflow-x-auto border-b border-line [scrollbar-width:none]">
      {tabs.map((t) => (
        <button
          key={t.id}
          role="tab"
          type="button"
          aria-selected={value === t.id}
          onClick={() => onChange(t.id)}
          className={cx(
            "relative shrink-0 px-2.5 pt-1 pb-2.5 text-[13.5px] whitespace-nowrap transition-colors",
            "after:absolute after:inset-x-2 after:-bottom-px after:h-[2px] after:rounded-full",
            value === t.id ? "font-medium text-ink after:bg-ink" : "text-muted hover:text-ink after:bg-transparent",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** A festival's own colour, used everywhere a festival is named or picked. */
export const festivalColor = (id: string) => EVENTS.find((e) => e.id === id)?.color ?? "var(--ss-muted)";

export function FestivalDot({ id, size = 8 }: { id: string; size?: number }) {
  return <span aria-hidden="true" className="inline-block shrink-0 rounded-full" style={{ width: size, height: size, background: festivalColor(id) }} />;
}

/** Festival names with their colour dots: "● Beach, Please!  ● Galaxia". */
export function FestivalTags({ ids, className }: { ids: string[]; className?: string }) {
  return (
    <span className={cx("inline-flex flex-wrap items-center gap-x-2.5 gap-y-0.5", className)}>
      {ids.map((id) => (
        <span key={id} className="inline-flex items-center gap-1.5 whitespace-nowrap"><FestivalDot id={id} />{EVENTS.find((e) => e.id === id)?.short ?? id}</span>
      ))}
    </span>
  );
}

export function ScopePicker({ value, onChange, includeSeason = true }: { value: Scope; onChange: (s: Scope) => void; includeSeason?: boolean }) {
  const id = useId();
  return (
    <div className="flex items-center gap-2 text-[13px] text-muted">
      <span id={`${id}-l`}>Showing</span>
      <Select
        variant="pill"
        ariaLabelledBy={`${id}-l`}
        value={value}
        onChange={onChange}
        menuMinWidth={240}
        options={[
          ...(includeSeason ? [{ value: "season", label: "Whole season 2026" }] : []),
          ...EVENTS.map((e) => ({ value: e.id, label: e.name, dot: e.color })),
        ]}
      />
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={id} className="text-[13px] font-medium">{label}</label>
      {children(id)}
      {hint && <span className="text-[12px] text-muted">{hint}</span>}
    </div>
  );
}

export const inputCls =
  "h-9 w-full rounded-md border border-line bg-surface px-3 text-[13.5px] text-ink shadow-[0_1px_1px_rgb(0_0_0/0.03)] placeholder:text-muted/80 hover:border-ink/20 focus:border-accent focus:ring-[3px] focus:ring-accent/15 focus:outline-none";

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-1.5 rounded-lg border border-dashed border-ink/[0.14] px-6 py-10 text-center">
      <p className="text-[14.5px] font-semibold">{title}</p>
      {children && <p className="max-w-[48ch] text-[13px] text-muted">{children}</p>}
      {action && <div className="mt-3">{action}</div>}
    </div>
  );
}

export function Modal({ title, open, onClose, children, footer }: { title: string; open: boolean; onClose: () => void; children: ReactNode; footer?: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => document.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="anim-fade fixed inset-0 z-50 flex items-end justify-center overscroll-contain bg-black/30 p-0 backdrop-blur-[2px] sm:items-center sm:p-6" onMouseDown={onClose}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        className="anim-pop flex max-h-[90vh] w-full max-w-[560px] flex-col overflow-hidden rounded-t-xl border border-line bg-surface shadow-lift outline-none sm:rounded-xl"
      >
        <div className="flex items-center justify-between gap-4 border-b border-line px-5 py-3">
          <h2 className="text-[15px] font-semibold">{title}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1.5 text-muted hover:bg-ink/[0.06] hover:text-ink">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line bg-surface-2 px-5 py-3">{footer}</div>}
      </div>
    </div>
  );
}

export function Toast() {
  const { toast } = useStore();
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4">
      {toast && <div key={toast} className="anim-pop rounded-lg bg-ink px-4 py-2.5 text-[13px] font-medium text-bg shadow-lift">{toast}</div>}
    </div>
  );
}

/** Dark "camera frame" placeholder with a detection box. */
export function Frame({ hue = 260, label, box = true, live, className }: { hue?: number; label?: string; box?: boolean; live?: boolean; className?: string }) {
  return (
    <div
      className={cx("relative aspect-video overflow-hidden rounded-md", className)}
      style={{ background: `linear-gradient(135deg, hsl(${hue} 30% 18%), hsl(${(hue + 40) % 360} 35% 10%))` }}
    >
      <div className="absolute inset-0 opacity-30" style={{ backgroundImage: "radial-gradient(circle at 30% 70%, rgba(255,255,255,0.25), transparent 40%), radial-gradient(circle at 75% 35%, rgba(255,255,255,0.18), transparent 35%)" }} />
      {box && <div className="absolute top-[28%] left-[38%] h-[38%] w-[26%] rounded-md border-2 border-hl shadow-[0_0_0_1px_rgba(0,0,0,0.3)]" />}
      {live && (
        <span className="absolute top-2 left-2 inline-flex items-center gap-1.5 rounded-full bg-black/55 px-2 py-0.5 text-[11px] font-semibold text-white">
          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-danger" /> Live
        </span>
      )}
      {label && <span className="absolute right-2 bottom-2 rounded-md bg-black/55 px-2 py-0.5 text-[11px] text-white">{label}</span>}
    </div>
  );
}
