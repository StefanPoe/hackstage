import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Check, ChevronDown } from "lucide-react";
import { cx } from "./ui";

export interface SelectOption {
  value: string;
  label: string;
  /** Small coloured dot in front, e.g. a festival's colour. */
  dot?: string;
  /** Muted text after the label, e.g. "(booked)". */
  note?: string;
  icon?: ReactNode;
}

/**
 * A dropdown drawn in the site's own style, in place of the browser's native <select>.
 * Keyboard: ↑ ↓ Home End to move, Enter or Space to pick, Esc to close, a letter to jump.
 * variant "pill": round, for filters in page headers. "field": like the text inputs in forms.
 */
export function Select({
  value, onChange, options, id, ariaLabel, ariaLabelledBy, variant = "field", size = "md", className, menuMinWidth,
}: {
  value: string;
  onChange: (v: string) => void;
  options: SelectOption[];
  id?: string;
  ariaLabel?: string;
  ariaLabelledBy?: string;
  variant?: "pill" | "field";
  size?: "sm" | "md";
  className?: string;
  menuMinWidth?: number;
}) {
  const auto = useId();
  const btnId = id ?? auto;
  const listId = `${btnId}-list`;
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState<CSSProperties | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const current = options.find((o) => o.value === value);

  const openMenu = () => {
    setActive(Math.max(0, options.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const pick = (i: number) => {
    const o = options[i];
    if (o) onChange(o.value);
    setOpen(false);
  };

  // Close when clicking anywhere else.
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!wrap.current?.contains(t) && !list.current?.contains(t)) setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);

  // The menu is drawn on top of the page (a portal), so a dialog or a scrolling panel can't cut it off.
  // It opens downwards; only when there is really no room below does it open upwards.
  useLayoutEffect(() => {
    if (!open || !wrap.current) { setPos(null); return; }
    const place = () => {
      const r = wrap.current!.getBoundingClientRect();
      const below = window.innerHeight - r.bottom - 12;
      const above = r.top - 12;
      const up = below < 160 && above > below;
      const room = Math.min(288, Math.max(120, up ? above : below));
      setPos({
        position: "fixed",
        left: r.left,
        minWidth: Math.max(r.width, menuMinWidth ?? 0),
        maxHeight: room,
        ...(up ? { bottom: window.innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
      });
    };
    place();
    const onScroll = (e: Event) => { if (!list.current?.contains(e.target as Node)) place(); };
    window.addEventListener("resize", place);
    window.addEventListener("scroll", onScroll, true);
    return () => { window.removeEventListener("resize", place); window.removeEventListener("scroll", onScroll, true); };
  }, [open, menuMinWidth]);
  useEffect(() => {
    if (open) list.current?.querySelector<HTMLElement>(`[data-i="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  const onKey = (e: KeyboardEvent<HTMLButtonElement>) => {
    const last = options.length - 1;
    if (!open) {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(last, a + 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(0, a - 1)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(last); }
    else if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(active); }
    else if (e.key === "Escape") { e.preventDefault(); setOpen(false); }
    else if (e.key === "Tab") setOpen(false);
    else if (e.key.length === 1) {
      const k = e.key.toLowerCase();
      const from = options.findIndex((o, i) => i > active && o.label.toLowerCase().startsWith(k));
      const i = from >= 0 ? from : options.findIndex((o) => o.label.toLowerCase().startsWith(k));
      if (i >= 0) setActive(i);
    }
  };

  const pill = variant === "pill";
  return (
    <div ref={wrap} className={cx("relative", pill ? "inline-block" : "w-full", className)}>
      <button
        id={btnId}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${btnId}-o${active}` : undefined}
        aria-label={ariaLabel}
        aria-labelledby={ariaLabelledBy ? `${ariaLabelledBy} ${btnId}` : undefined}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={onKey}
        className={cx(
          "flex w-full items-center gap-2 border bg-surface text-left text-ink transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent",
          pill ? "rounded-md font-medium shadow-[0_1px_1px_rgb(0_0_0/0.03)]" : "rounded-md shadow-[0_1px_1px_rgb(0_0_0/0.03)]",
          size === "sm" ? "h-8 px-2.5 text-[13px]" : pill ? "h-8 px-2.5 text-[13px]" : "h-9 px-3 text-[13.5px]",
          open ? "border-accent shadow-[0_0_0_3px_color-mix(in_oklab,var(--ss-accent)_18%,transparent)]" : "border-line hover:border-ink/20",
        )}
      >
        {current?.dot && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: current.dot }} aria-hidden="true" />}
        {current?.icon}
        <span className="min-w-0 flex-1 truncate">{current?.label ?? ""}</span>
        <ChevronDown className={cx("h-3.5 w-3.5 shrink-0 text-muted transition-transform", open && "rotate-180")} aria-hidden="true" />
      </button>
      {open && pos && createPortal(
        <ul
          ref={list}
          id={listId}
          role="listbox"
          aria-labelledby={ariaLabelledBy}
          aria-label={ariaLabelledBy ? undefined : ariaLabel}
          className={cx(
            "z-[70] overflow-y-auto rounded-lg border border-line bg-surface p-1 shadow-lift",
            pos.bottom !== undefined ? "anim-drop-up" : "anim-drop",
          )}
          style={pos}
        >
          {options.map((o, i) => {
            const sel = o.value === value;
            return (
              <li
                key={o.value}
                id={`${btnId}-o${i}`}
                data-i={i}
                role="option"
                aria-selected={sel}
                onPointerEnter={() => setActive(i)}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => pick(i)}
                className={cx(
                  "flex cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-[13px] whitespace-nowrap",
                  i === active ? "bg-ink/[0.06]" : "",
                  sel ? "font-medium text-ink" : "text-ink/85",
                )}
              >
                {o.dot && <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: o.dot }} aria-hidden="true" />}
                {o.icon}
                <span className="flex-1">
                  {o.label}
                  {o.note && <span className="ml-1.5 font-normal text-muted">{o.note}</span>}
                </span>
                <Check className={cx("h-4 w-4 shrink-0 text-accent", sel ? "opacity-100" : "opacity-0")} aria-hidden="true" />
              </li>
            );
          })}
        </ul>,
        document.body,
      )}
    </div>
  );
}
