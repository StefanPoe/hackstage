import { cx } from "./ui";
import { numLocale } from "../lib/prefs";

/** Simple vertical bar chart. Values of 0 after the current hour show as "still to come". */
export function Bars({ values, labels, height = 160, nowIndex, unit = "" }: { values: number[]; labels: string[]; height?: number; nowIndex?: number; unit?: string }) {
  const max = Math.max(1, ...values);
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-end gap-1.5 sm:gap-2" style={{ height }} role="img" aria-label={`Bar chart: ${values.map((v, i) => `${labels[i]} ${v}${unit}`).join(", ")}`}>
        {values.map((v, i) => {
          const future = nowIndex !== undefined && i > nowIndex;
          return (
            <div key={i} className="group relative flex h-full flex-1 flex-col justify-end">
              <div
                className={cx("rounded-t-[3px] transition-[background-color,height] duration-300", future ? "border border-dashed border-ink/15 bg-transparent" : i === nowIndex ? "bg-accent" : "bg-ink/[0.13] group-hover:bg-ink/30")}
                style={{ height: future ? "12%" : `${Math.max(2, (v / max) * 100)}%` }}
              />
              {!future && (
                <span className="pointer-events-none absolute -top-7 left-1/2 hidden -translate-x-1/2 rounded-md bg-ink px-1.5 py-0.5 text-[11px] whitespace-nowrap text-bg group-hover:block">
                  {v.toLocaleString(numLocale())}{unit}
                </span>
              )}
            </div>
          );
        })}
      </div>
      <div className="flex gap-1.5 font-mono text-[10.5px] text-muted sm:gap-2">
        {labels.map((l, i) => (
          <span key={i} className="flex-1 text-center">{l}</span>
        ))}
      </div>
    </div>
  );
}

/** Horizontal stacked share bar with a legend. */
export function ShareBar({ parts }: { parts: { label: string; value: number; color: string }[] }) {
  const total = parts.reduce((s, p) => s + p.value, 0) || 1;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex h-2 gap-px overflow-hidden rounded-full">
        {parts.map((p) => (
          <div key={p.label} style={{ width: `${(p.value / total) * 100}%`, background: p.color }} title={p.label} />
        ))}
      </div>
      <ul className="flex flex-col gap-1.5 text-[13px]">
        {parts.map((p) => (
          <li key={p.label} className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: p.color }} />
            <span className="flex-1">{p.label}</span>
            <span className="font-mono text-[12px] text-muted tabular-nums">{Math.round((p.value / total) * 100)}%</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
