"use client";

import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";

// Decorative glow that follows the mouse. Never replaces the cursor and never takes clicks.
export default function CursorGlow() {
  const ref = useRef<HTMLCanvasElement>(null);
  const path = usePathname();
  const strong = path === "/" || path === "/login";

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const fine = window.matchMedia("(pointer: fine) and (min-width: 768px)");
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)");
    if (!fine.matches || calm.matches) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const trailLen = strong ? 9 : 1;
    const radius = strong ? 46 : 26;
    const alpha = strong ? 0.42 : 0.16;
    const points: { x: number; y: number }[] = [];
    let target: { x: number; y: number } | null = null;
    let hidden = false;
    let frame = 0;
    let dpr = 1;

    const resize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();

    const quiet = (el: EventTarget | null) =>
      el instanceof Element && !!el.closest("input, textarea, select, [contenteditable='true'], .leaflet-container");

    const draw = () => {
      frame = 0;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      if (!target || hidden) {
        points.length = 0;
        return;
      }
      points.unshift({ ...target });
      if (points.length > trailLen) points.length = trailLen;
      points.forEach((p, i) => {
        const k = 1 - i / trailLen;
        const r = radius * (0.55 + 0.45 * k);
        const g = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
        g.addColorStop(0, `rgba(237, 36, 157, ${alpha * k})`);
        g.addColorStop(0.55, `rgba(144, 57, 229, ${alpha * 0.55 * k})`);
        g.addColorStop(1, "rgba(144, 57, 229, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(p.x, p.y, r, 0, Math.PI * 2);
        ctx.fill();
      });
      // Keep drawing only while the trail is still settling.
      const last = points[points.length - 1];
      if (points.length > 1 && last && (last.x !== target.x || last.y !== target.y)) frame = requestAnimationFrame(draw);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(draw);
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse") return;
      hidden = quiet(e.target) || !fine.matches;
      target = { x: e.clientX, y: e.clientY };
      schedule();
    };
    const onLeave = () => {
      target = null;
      schedule();
    };

    window.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerleave", onLeave, { passive: true });
    window.addEventListener("blur", onLeave, { passive: true });
    window.addEventListener("resize", resize, { passive: true });
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerleave", onLeave);
      window.removeEventListener("blur", onLeave);
      window.removeEventListener("resize", resize);
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    };
  }, [strong]);

  return <canvas ref={ref} aria-hidden className="no-print pointer-events-none fixed inset-0 z-[5] h-full w-full" />;
}
