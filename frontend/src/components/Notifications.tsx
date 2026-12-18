import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Bell, Check, X } from "lucide-react";
import { useStore } from "../data/store";
import { alertsFor, eventById, expectedNow, fixFor, fmtValue, inScope } from "../lib/kpi";
import { BrandMark, cx, PacePill } from "./ui";

/**
 * Goals that need attention, as a floating button in the bottom-right corner.
 * It opens upwards into a panel; worst goals first, each with a suggested fix.
 */
export function Notifications() {
  const { deals, partner, scope, live, demo, notify } = useStore();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string[]>([]);
  const root = useRef<HTMLDivElement>(null);
  const alerts = demo ? alertsFor(deals).filter((a) => inScope(a.item, scope)) : [];
  const count = live.alerts.length + alerts.length;
  const left = live.alerts.length + alerts.filter((a) => !done.includes(a.deal.id + a.item.id)).length;

  // Close on Escape or a click outside.
  useEffect(() => {
    if (!open) return;
    const key = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    const down = (e: MouseEvent) => root.current && !root.current.contains(e.target as Node) && setOpen(false);
    window.addEventListener("keydown", key);
    window.addEventListener("mousedown", down);
    return () => {
      window.removeEventListener("keydown", key);
      window.removeEventListener("mousedown", down);
    };
  }, [open]);

  return (
    <div ref={root} className="fixed right-6 bottom-6 z-30 flex flex-col items-end gap-3 print:hidden">
      {open && (
        <section
          id="notifications-panel"
          aria-label="Notifications"
          className="flex max-h-[min(70vh,640px)] w-[min(400px,calc(100vw-48px))] flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-lift motion-safe:animate-[cart-in_220ms_ease-out]"
        >
          <header className="flex items-start gap-3 border-b border-line px-4 py-3">
            <div className="flex min-w-0 flex-1 flex-col">
              <h2 className="text-[14px] font-semibold">Needs attention</h2>
              <p className="text-[12.5px] text-muted">{count ? `${left} of ${count} open · worst first` : "All clear"}</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close notifications" className="rounded-md p-1.5 text-muted hover:bg-ink/[0.06] hover:text-ink">
              <X className="h-4 w-4" />
            </button>
          </header>
          <ul className="scroll-quiet flex flex-col divide-y divide-line overflow-y-auto px-4">
            {count === 0 && <li className="py-8 text-center text-[14px] text-muted">All clear.</li>}
            {live.alerts.map(a => (
              <li key={a.id} className="flex flex-col gap-2 py-3.5 text-[13px]">
                <div className="flex items-center gap-2.5">
                  {a.brand_id && <Link to={"/partners/" + a.brand_id}><BrandMark partner={partner(a.brand_id)} size={26} /></Link>}
                  <strong className={a.severity === "critical" ? "text-danger" : "text-warning"}>{a.title}</strong>
                </div>
                <span>{a.message}</span>
                {a.suggestion && <span className="text-muted">{a.suggestion}</span>}
                <button className="inline-flex items-center gap-1.5 self-start rounded-md border border-line px-2 py-1 text-xs"
                  onClick={() => live.acknowledge(a.id).catch(() => notify("Could not acknowledge alert"))}>
                  <Check className="h-3.5 w-3.5" /> Mark as handled
                </button>
              </li>
            ))}
            {alerts.map(({ deal, item, status }) => {
              const p = partner(deal.partnerId);
              const key = deal.id + item.id;
              const isDone = done.includes(key);
              return (
                <li key={key} className={cx("flex flex-col gap-2 py-3.5", isDone && "opacity-50")}>
                  <div className="flex items-center gap-2.5">
                    <BrandMark partner={p} size={26} />
                    <Link to={`/partners/${p.id}`} onClick={() => setOpen(false)} className="text-[13.5px] font-medium hover:underline">{p.name}</Link>
                    <span className="ml-auto"><PacePill status={status} /></span>
                  </div>
                  <span className="text-[13px]">
                    {item.label}: <b className="tabular-nums">{fmtValue(item.current, item.unit)}</b>
                    <span className="text-muted"> of {fmtValue(item.target, item.unit)}{status !== "missed" && `, ${fmtValue(expectedNow(item), item.unit)} expected by now`}</span>
                  </span>
                  <span className="text-[12.5px] text-muted">{status === "missed" ? `Ended short at ${eventById(item.scope)?.name}. Make-good owed: ${deal.makeGood}` : fixFor(item, p.name)}</span>
                  <button
                    type="button"
                    onClick={() => setDone((d) => (isDone ? d.filter((x) => x !== key) : [...d, key]))}
                    className="inline-flex items-center gap-1.5 self-start rounded-md border border-line px-2 py-1 text-[12px] font-medium text-ink hover:bg-surface-2"
                  >
                    <Check className="h-3.5 w-3.5" /> {isDone ? "Marked as handled" : "Mark as handled"}
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="notifications-panel"
        className="inline-flex h-9 items-center gap-2 rounded-lg border border-line bg-surface pr-2 pl-3 text-[13px] font-medium text-ink shadow-lift transition-colors hover:bg-surface-2"
      >
        <Bell className="h-4 w-4 text-muted" />
        Notifications
        {left > 0 ? <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-[5px] bg-danger px-1.5 font-mono text-[11px] font-semibold text-white tabular-nums">{left}</span> : <span className="w-1" />}
      </button>
    </div>
  );
}
