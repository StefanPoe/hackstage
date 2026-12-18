import { Mic } from "lucide-react";
import type { Deliverable } from "../data/types";
import { fmtNum, pace, PACE_LABEL, type PaceStatus } from "../lib/kpi";
import { cx } from "./ui";

/**
 * Stage shoutouts (MC mentions) are rare, so they never get their own card or column.
 * They show as one small extra line under screen time.
 */
export function StageExtra({ items, className, compact }: { items: Deliverable[]; className?: string; compact?: boolean }) {
  const mc = items.filter((x) => x.kind === "shoutouts");
  if (mc.length === 0) return null;
  const cur = mc.reduce((s, x) => s + x.current, 0);
  const tgt = mc.reduce((s, x) => s + x.target, 0);
  const st = worstOf(mc.map(pace));
  return (
    <span className={cx("flex items-center gap-1.5 text-[12.5px] text-muted", className)}>
      <Mic aria-label="MC mentions on stage" className="h-3.5 w-3.5 shrink-0" />
      <span className="tabular-nums">{compact ? `+${fmtNum(cur)} of ${fmtNum(tgt)} mentions` : `Plus ${fmtNum(cur)} of ${fmtNum(tgt)} MC mentions on stage`}</span>
      <span aria-hidden className={cx("h-1.5 w-1.5 shrink-0 rounded-full", DOT[st])} title={PACE_LABEL[st]} />
    </span>
  );
}

const RANK: PaceStatus[] = ["missed", "behind", "slipping", "on_pace", "met", "upcoming"];
const worstOf = (a: PaceStatus[]) => RANK.find((r) => a.includes(r)) ?? "upcoming";
const DOT: Record<PaceStatus, string> = {
  met: "bg-success", on_pace: "bg-success", slipping: "bg-warning", behind: "bg-danger", missed: "bg-danger", upcoming: "bg-ink/25",
};
