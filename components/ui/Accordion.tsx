"use client";

import { useId, useState, type ReactNode } from "react";
import { Dot, type Tone } from "./Pill";

export function AccordionRow({
  tone,
  title,
  tag,
  meta,
  progress,
  children,
  defaultOpen = false,
}: {
  tone: Tone;
  title: ReactNode;
  tag?: ReactNode;
  meta?: ReactNode;
  progress?: number;
  children?: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className="glass overflow-hidden rounded-2xl">
      <button
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-14 w-full items-center gap-3 px-4 py-3 text-left"
      >
        <Dot tone={tone} />
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{title}</span>
          {meta ? <span className="block truncate text-sm text-soft">{meta}</span> : null}
        </span>
        {tag}
        <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className={`shrink-0 transition ${open ? "rotate-180" : ""}`}>
          <path d="M3 6l5 5 5-5" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" />
        </svg>
      </button>
      {typeof progress === "number" ? (
        <div className="mx-4 mb-3 h-1.5 overflow-hidden rounded-full bg-white/10" aria-hidden>
          <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(4, Math.min(100, progress))}%` }} />
        </div>
      ) : null}
      {open && children ? (
        <div id={id} className="border-t border-white/10 px-4 py-4 text-sm text-soft">
          {children}
        </div>
      ) : null}
    </div>
  );
}
