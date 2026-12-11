import type { ReactNode } from "react";

export const inputClass =
  "min-h-12 w-full rounded-2xl border border-white/15 bg-white/5 px-4 text-white placeholder:text-white/45 focus:border-pink focus:outline-none";

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: string; children: ReactNode; htmlFor: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="label-mono mb-2 block text-soft">
        {label}
      </label>
      {children}
      {hint ? <p className="mt-1.5 text-sm text-soft">{hint}</p> : null}
    </div>
  );
}
