"use client";

import { useEffect, useRef } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import route from "@/data/route-pernem-panaji.json";
import { easeInOut, makeRoute, pointAt, travelled } from "@/lib/route";
import { createCourier } from "./courier";

export type MapFacility = { id: string; code: string; name: string; kind: "centre" | "lab"; lat: number; lng: number };

// Free dark base map with no key. Labels come from a matching reference layer.
const TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}";
const LABELS = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}";
const ATTRIBUTION = 'Tiles &copy; <a href="https://www.esri.com">Esri</a>, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors. Route via OSRM';

export const ROUTE_POINTS = route.points as [number, number][];
const ROUTE = makeRoute(ROUTE_POINTS);
// One simulated run from centre to lab, then it starts again.
const RUN_MS = 210_000;

function pin(kind: MapFacility["kind"]) {
  return L.divIcon({ className: "", html: `<span class="vt-pin vt-pin-${kind}"></span>`, iconSize: [20, 20], iconAnchor: [10, 10] });
}

export default function LiveMap({ facilities }: { facilities: MapFacility[] }) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);

  useEffect(() => {
    if (!el.current) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const bounds = L.latLngBounds(ROUTE_POINTS);
    const map = L.map(el.current, { zoomControl: false, attributionControl: true, zoomSnap: 0.25 });
    map.attributionControl.setPrefix(false);
    map.setView(bounds.getCenter(), 9);
    L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 16 }).addTo(map);
    L.tileLayer(LABELS, { maxZoom: 16, pane: "overlayPane", className: "vt-labels", opacity: 0.8 }).addTo(map);

    // Soft glow: a wide faint band, a violet halo, then a thin bright line.
    L.polyline(ROUTE_POINTS, { color: "#ed249d", weight: 18, opacity: 0.14, interactive: false, className: "vt-route-glow" }).addTo(map);
    L.polyline(ROUTE_POINTS, { color: "#9039e5", weight: 7, opacity: 0.3, interactive: false }).addTo(map);
    // The road still ahead: dim, with dashes flowing toward the lab.
    L.polyline(ROUTE_POINTS, { color: "#c4a6ff", weight: 3, opacity: 0.55, dashArray: "2 10", lineCap: "round", interactive: false, className: reduce ? "" : "vt-route-ahead" }).addTo(map);
    // The road already travelled: bright pink.
    const done = L.polyline([ROUTE_POINTS[0]], { color: "#ff4fb8", weight: 4, opacity: 1, interactive: false }).addTo(map);
    const courier = createCourier(map, ROUTE_POINTS[0], reduce);

    for (const f of facilities) {
      const m = L.marker([f.lat, f.lng], { icon: pin(f.kind), title: f.name, keyboard: true, riseOnHover: true })
        .bindTooltip(f.name, { direction: "top", offset: [0, -12], className: "vt-tip" })
        .addTo(map);
      m.on("click", () => m.openTooltip());
    }

    const t = window.setTimeout(() => map.flyToBounds(bounds, { padding: [56, 56], duration: reduce ? 0 : 1.4, easeLinearity: 0.2 }), 150);
    // Simulation clock. It only moves while the tab is visible, so the courier never jumps.
    let clock = 0;
    let last = performance.now();
    let frame = 0;
    let lastPath = 0;
    const tick = (now: number) => {
      clock += Math.min(now - last, 100);
      last = now;
      const t = (clock % RUN_MS) / RUN_MS;
      const d = ROUTE.total * (reduce ? t : easeInOut(t));
      const p = pointAt(ROUTE, d);
      courier.move(p.at, p.heading, now);
      if (now - lastPath > 120) {
        lastPath = now;
        done.setLatLngs(travelled(ROUTE, d));
      }
      frame = requestAnimationFrame(tick);
    };
    const start = () => {
      cancelAnimationFrame(frame);
      last = performance.now();
      frame = requestAnimationFrame(tick);
    };
    const onVis = () => (document.hidden ? cancelAnimationFrame(frame) : start());
    document.addEventListener("visibilitychange", onVis);
    start();

    const ro = new ResizeObserver(() => map.invalidateSize());
    ro.observe(el.current);
    mapRef.current = map;
    return () => {
      window.clearTimeout(t);
      cancelAnimationFrame(frame);
      document.removeEventListener("visibilitychange", onVis);
      courier.remove();
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, [facilities]);

  return (
    <div className="vt-map relative h-full w-full overflow-hidden rounded-[24px] border border-white/10 bg-navy">
      <div ref={el} className="h-full w-full" aria-label="Live trip map from Pernem to Panaji" role="region" />
      <div className="absolute right-3 top-3 z-[500] flex flex-col gap-2">
        <button type="button" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()} className="vt-map-btn">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </button>
        <button type="button" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()} className="vt-map-btn">
          <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
        </button>
      </div>
    </div>
  );
}
