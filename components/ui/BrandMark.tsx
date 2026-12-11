/* eslint-disable @next/next/no-img-element */
// The VeriTrail mark, used as provided in public/brand. Width follows the 140 by 105 artwork.
export default function BrandMark({ height = 28, decorative = false, className = "" }: { height?: number; decorative?: boolean; className?: string }) {
  return (
    <img
      src="/brand/veritrail-mark.svg"
      alt={decorative ? "" : "VeriTrail"}
      aria-hidden={decorative || undefined}
      width={Math.round((height * 140) / 105)}
      height={height}
      className={`shrink-0 ${className}`}
      style={{ height, width: "auto" }}
    />
  );
}
