import type { Tier } from "../data/types";
import { cx } from "./ui";

/** Partner tiers, highest first. One tier per deal. */
export const TIERS: Tier[] = ["platinum", "gold", "silver", "bronze"];

export const TIER_LABEL: Record<Tier, string> = {
  platinum: "Platinum",
  gold: "Gold",
  silver: "Silver",
  bronze: "Bronze",
};

/** What each tier usually means at NIBIRU. */
export const TIER_ROLE: Record<Tier, string> = {
  platinum: "Presenting partner, one per season",
  gold: "Official partner, category exclusivity",
  silver: "Festival partner, priced per festival",
  bronze: "Supplier, partly paid in product",
};

/** Metal swatch for the badge dot (works on light and dark). */
export const TIER_SWATCH: Record<Tier, string> = {
  platinum: "linear-gradient(135deg,#eef1f5 0%,#9aa6b8 55%,#dfe5ee 100%)",
  gold: "linear-gradient(135deg,#ffe48a 0%,#c99a1e 55%,#f5d469 100%)",
  silver: "linear-gradient(135deg,#f4f5f7 0%,#a9aeb6 55%,#e3e5e9 100%)",
  bronze: "linear-gradient(135deg,#f0b27a 0%,#a8622c 55%,#d9945c 100%)",
};

export function TierDot({ tier, size = 9 }: { tier: Tier; size?: number }) {
  return <span aria-hidden className="inline-block shrink-0 rounded-full ring-1 ring-ink/15" style={{ width: size, height: size, background: TIER_SWATCH[tier] }} />;
}

/** Small tier label with its metal dot. */
export function TierBadge({ tier, className }: { tier: Tier; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-1.5 rounded-[5px] bg-ink/[0.05] px-1.5 py-px text-[11.5px] font-medium whitespace-nowrap text-ink/85", className)}>
      <TierDot tier={tier} size={8} />
      {TIER_LABEL[tier]}
    </span>
  );
}

export const tierOptions = () => TIERS.map((t) => ({ value: t, label: TIER_LABEL[t], note: TIER_ROLE[t].split(",")[0] }));
