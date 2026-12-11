import L from "leaflet";
import type { LatLng } from "@/lib/route";

const TRAIL = 9;

// The courier dot with ripple rings, a heading arrow and a short fading trail.
export function createCourier(map: L.Map, start: LatLng, reduce: boolean) {
  const icon = L.divIcon({
    className: "",
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    html: `<div class="vt-courier${reduce ? " vt-still" : ""}">
      <span class="vt-ring"></span><span class="vt-ring vt-ring-2"></span>
      <span class="vt-arrow"><svg width="44" height="44" viewBox="0 0 44 44" aria-hidden="true"><path d="M22 2 L27 11 L22 9 L17 11 Z" fill="#fff"/></svg></span>
      <span class="vt-dot"></span>
    </div>`,
  });
  const marker = L.marker(start, { icon, interactive: false, keyboard: false, zIndexOffset: 1000 }).addTo(map);
  const trail = reduce
    ? []
    : Array.from({ length: TRAIL }, (_, i) =>
        L.circleMarker(start, {
          radius: 6 - (i * 4) / TRAIL,
          stroke: false,
          fillColor: "#ed249d",
          fillOpacity: 0.45 * (1 - i / TRAIL),
          interactive: false,
        }).addTo(map)
      );
  const history: LatLng[] = [];
  let lastSample = 0;
  let arrow: HTMLElement | null = null;

  return {
    marker,
    move(at: LatLng, heading: number, now: number) {
      marker.setLatLng(at);
      arrow ??= marker.getElement()?.querySelector(".vt-arrow") ?? null;
      if (arrow) arrow.style.transform = `rotate(${heading}deg)`;
      if (trail.length && now - lastSample > 70) {
        lastSample = now;
        history.unshift(at);
        if (history.length > TRAIL) history.length = TRAIL;
        trail.forEach((c, i) => c.setLatLng(history[i] ?? at));
      }
    },
    element: () => marker.getElement() ?? null,
    remove() {
      marker.remove();
      trail.forEach((c) => c.remove());
    },
  };
}
