import BrandMark from "./BrandMark";
import type { ReactNode } from "react";

export function LabelPill({ children, mark = false }: { children: ReactNode; mark?: boolean }) {
  return (
    <span className="label-mono glass inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-soft">
      {mark ? <BrandMark height={16} decorative /> : <span className="h-1.5 w-1.5 rounded-full bg-pink" />}
      {children}
    </span>
  );
}

export type Tone = "verified" | "waiting" | "problem" | "neutral" | "info";

const tones: Record<Tone, string> = {
  verified: "bg-mint/15 text-mint border-mint/40",
  waiting: "bg-amber/15 text-amber border-amber/40",
  problem: "bg-rose/15 text-[#ff8fa3] border-rose/45",
  neutral: "bg-white/10 text-soft border-white/20",
  info: "bg-iris/20 text-[#d1b3ff] border-iris/45",
};

const iconTone: Record<Tone, string> = {
  verified: "text-mint",
  waiting: "text-amber",
  problem: "text-rose",
  neutral: "text-soft",
  info: "text-[#d1b3ff]",
};

/** A shape for each status, so status never depends on colour alone. */
export function StatusIcon({ tone, size = 14, inherit = false }: { tone: Tone; size?: number; inherit?: boolean }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={`shrink-0 ${inherit ? "" : iconTone[tone]}`}
    >
      {tone === "verified" ? (
        <>
          <circle cx="8" cy="8" r="6.5" />
          <path d="M5 8.3l2 2 4-4.3" />
        </>
      ) : tone === "waiting" ? (
        <>
          <circle cx="8" cy="8" r="6.5" />
          <path d="M8 4.8V8l2.2 1.4" />
        </>
      ) : tone === "problem" ? (
        <>
          <path d="M8 2l6.3 11.2H1.7z" />
          <path d="M8 6.4v3.1" />
          <path d="M8 11.4v.1" />
        </>
      ) : tone === "info" ? (
        <>
          <circle cx="8" cy="8" r="6.5" />
          <path d="M8 7.3v3.6M8 5.1v.1" />
        </>
      ) : (
        <circle cx="8" cy="8" r="3" />
      )}
    </svg>
  );
}

const dots: Record<Tone, string> = {
  verified: "bg-mint",
  waiting: "bg-amber",
  problem: "bg-rose",
  neutral: "bg-white/60",
  info: "bg-iris",
};

export function StatusPill({ tone, children, pulse = false }: { tone: Tone; children: ReactNode; pulse?: boolean }) {
  return (
    <span className={`label-mono inline-flex items-center gap-2 rounded-full border px-3 py-1 ${tones[tone]} ${tone === "problem" ? "chip-pulse" : ""}`}>
      <span className={`inline-flex rounded-full ${pulse ? "pulse-dot" : ""}`}>
        <StatusIcon tone={tone} inherit />
      </span>
      {children}
    </span>
  );
}

export function Dot({ tone }: { tone: Tone }) {
  return <StatusIcon tone={tone} size={16} />;
}

// Kept for any screen that still wants a plain colour dot next to a text label.
export function ColourDot({ tone }: { tone: Tone }) {
  return <span aria-hidden className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${dots[tone]}`} />;
}
