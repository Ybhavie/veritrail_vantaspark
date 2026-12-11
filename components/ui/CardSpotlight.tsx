"use client";

import { useEffect } from "react";

const CARDS = ".glass, .role-card";

// Tracks the pointer over glass cards so CSS can light the border near it.
export default function CardSpotlight() {
  useEffect(() => {
    const ok = window.matchMedia("(hover: hover) and (pointer: fine) and (min-width: 768px) and (prefers-reduced-motion: no-preference)");
    if (!ok.matches) return;
    let frame = 0;
    let last: { el: HTMLElement; x: number; y: number } | null = null;

    const apply = () => {
      frame = 0;
      if (!last) return;
      const r = last.el.getBoundingClientRect();
      last.el.style.setProperty("--mx", `${last.x - r.left}px`);
      last.el.style.setProperty("--my", `${last.y - r.top}px`);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !ok.matches) return;
      const el = e.target instanceof Element ? (e.target.closest(CARDS) as HTMLElement | null) : null;
      if (!el) return;
      if (!el.dataset.spot) {
        el.dataset.spot = "1";
        if (getComputedStyle(el).position === "static") el.style.position = "relative";
      }
      last = { el, x: e.clientX, y: e.clientY };
      if (!frame) frame = requestAnimationFrame(apply);
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("pointermove", onMove);
    };
  }, []);
  return null;
}
