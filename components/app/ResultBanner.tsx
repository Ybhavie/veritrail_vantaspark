"use client";

import type { Outcome } from "@/lib/actions";

export default function ResultBanner({ outcome, onClose }: { outcome: Outcome | null; onClose?: () => void }) {
  if (!outcome) return null;
  const good = outcome.ok;
  return (
    <div
      role={good ? "status" : "alert"}
      aria-live="polite"
      className={`mt-4 rounded-2xl border p-4 ${good ? "border-mint/40 bg-mint/10" : "border-rose/45 bg-rose/10"}`}
    >
      <div className="flex items-start gap-3">
        <div className="flex-1">
          <p className={`font-semibold ${good ? "text-mint" : "text-[#ffb3c0]"}`}>{outcome.message}</p>
          {outcome.why ? <p className="mt-1 text-sm text-soft">{outcome.why}</p> : null}
          {outcome.next ? <p className="mt-1 text-sm text-white">What to do: {outcome.next}</p> : null}
        </div>
        {onClose ? (
          <button onClick={onClose} aria-label="Dismiss message" className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-white/10">
            <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden>
              <path d="M2 2l10 10M12 2L2 12" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </button>
        ) : null}
      </div>
    </div>
  );
}
