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

const dots: Record<Tone, string> = {
  verified: "bg-mint",
  waiting: "bg-amber",
  problem: "bg-rose",
  neutral: "bg-white/60",
  info: "bg-iris",
};

export function StatusPill({ tone, children, pulse = false }: { tone: Tone; children: ReactNode; pulse?: boolean }) {
  return (
    <span className={`label-mono inline-flex items-center gap-2 rounded-full border px-3 py-1 ${tones[tone]}`}>
      <span className={`h-2 w-2 rounded-full ${dots[tone]} ${pulse ? "pulse-dot" : ""}`} />
      {children}
    </span>
  );
}

export function Dot({ tone }: { tone: Tone }) {
  return <span aria-hidden className={`inline-block h-2.5 w-2.5 shrink-0 rounded-full ${dots[tone]}`} />;
}
