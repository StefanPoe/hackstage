import symbolUrl from "../assets/brand/symbol.png";
import wordmarkUrl from "../assets/brand/wordmark.png";
import { cx } from "./ui";

// The SponSURF logo (V1): a wave inside camera-viewfinder brackets, plus the lowercase "sponsurf" wordmark.
// The source files are black on white; the PNGs here keep only the ink, used as a mask
// so the logo takes the current text colour and works in light and dark.
const WORD_RATIO = 1200 / 268;

function Masked({ src, w, h, className, label }: { src: string; w: number; h: number; className?: string; label?: string }) {
  return (
    <span
      role={label ? "img" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
      className={cx("inline-block shrink-0 bg-current", className)}
      style={{ width: w, height: h, WebkitMaskImage: `url(${src})`, maskImage: `url(${src})`, WebkitMaskSize: "contain", maskSize: "contain", WebkitMaskRepeat: "no-repeat", maskRepeat: "no-repeat", WebkitMaskPosition: "center", maskPosition: "center" }}
    />
  );
}

export function BrandSymbol({ size = 22, className, label }: { size?: number; className?: string; label?: string }) {
  return <Masked src={symbolUrl} w={size} h={size} className={className} label={label} />;
}

export function BrandWordmark({ height = 16, className, label }: { height?: number; className?: string; label?: string }) {
  return <Masked src={wordmarkUrl} w={Math.round(height * WORD_RATIO)} h={height} className={className} label={label} />;
}

/** Symbol + wordmark, as in the sidebar and on reports. */
export function BrandLockup({ size = 22, className }: { size?: number; className?: string }) {
  return (
    <span className={cx("inline-flex items-center gap-2 text-ink", className)} role="img" aria-label="SponSURF">
      <BrandSymbol size={size} />
      <BrandWordmark height={Math.round(size * 0.62)} className="mt-[2px]" />
    </span>
  );
}
