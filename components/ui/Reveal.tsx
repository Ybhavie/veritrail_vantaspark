"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Calls onSeen once, when the element first scrolls into view. Returns a cleanup.
function whenSeen(el: Element, onSeen: () => void) {
  const io = new IntersectionObserver((entries) => {
    if (entries.some((e) => e.isIntersecting)) { io.disconnect(); onSeen(); }
  }, { threshold: 0.12 });
  io.observe(el);
  return () => io.disconnect();
}

// The content is visible in the page as sent. Only a section still below the screen is hidden, then faded up.
// With cards set, each child marked reveal-card fades in by itself instead of the whole block.
export function Reveal({ children, cards }: { children: ReactNode; cards?: boolean }) {
  const ref = useRef<HTMLDivElement>(null);
  const [waiting, setWaiting] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || still() || el.getBoundingClientRect().top < window.innerHeight) return;
    setWaiting(true);
    return whenSeen(el, () => setWaiting(false));
  }, []);
  return <div ref={ref} className={`${cards ? "" : "reveal"} ${waiting ? (cards ? "cards-wait" : "reveal-wait") : ""}`}>{children}</div>;
}

export function CountOnView({ to, decimals = 0 }: { to: number; decimals?: number }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [v, setV] = useState(to);
  useEffect(() => {
    const el = ref.current;
    if (!el || still() || el.getBoundingClientRect().top < window.innerHeight) return;
    setV(0);
    let raf = 0;
    const stop = whenSeen(el, () => {
      const start = performance.now();
      const step = (t: number) => {
        const k = Math.min(1, Math.max(0, (t - start) / 900));
        setV(to * (1 - Math.pow(1 - k, 3)));
        if (k < 1) raf = requestAnimationFrame(step);
      };
      raf = requestAnimationFrame(step);
    });
    return () => { stop(); cancelAnimationFrame(raf); };
  }, [to]);
  return <span ref={ref} className="tabular-nums">{v.toFixed(decimals)}</span>;
}
