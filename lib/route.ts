// Geometry helpers for a route stored as [lat, lng] points.
export type LatLng = [number, number];

const R = 6371000;
const rad = (d: number) => (d * Math.PI) / 180;

export function distance(a: LatLng, b: LatLng) {
  const dLat = rad(b[0] - a[0]);
  const dLng = rad(b[1] - a[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

// Compass bearing in degrees, 0 is north, clockwise.
export function bearing(a: LatLng, b: LatLng) {
  const y = Math.sin(rad(b[1] - a[1])) * Math.cos(rad(b[0]));
  const x = Math.cos(rad(a[0])) * Math.sin(rad(b[0])) - Math.sin(rad(a[0])) * Math.cos(rad(b[0])) * Math.cos(rad(b[1] - a[1]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export type Route = { points: LatLng[]; cum: number[]; total: number };

export function makeRoute(points: LatLng[]): Route {
  const cum = [0];
  for (let i = 1; i < points.length; i++) cum.push(cum[i - 1] + distance(points[i - 1], points[i]));
  return { points, cum, total: cum[cum.length - 1] };
}

// Index of the segment that contains distance d (binary search).
function segmentAt(r: Route, d: number) {
  let lo = 0;
  let hi = r.cum.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (r.cum[mid] <= d) lo = mid;
    else hi = mid;
  }
  return lo;
}

export function pointAt(r: Route, d: number): { at: LatLng; index: number; heading: number } {
  const dd = Math.max(0, Math.min(r.total, d));
  const i = Math.min(segmentAt(r, dd), r.points.length - 2);
  const a = r.points[i];
  const b = r.points[i + 1];
  const len = r.cum[i + 1] - r.cum[i] || 1;
  const t = (dd - r.cum[i]) / len;
  const at: LatLng = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  // Look a little ahead so the arrow does not flicker on tiny segments.
  const ahead = pointAhead(r, dd + 60);
  return { at, index: i, heading: bearing(at, ahead) };
}

function pointAhead(r: Route, d: number): LatLng {
  const dd = Math.min(r.total, d);
  const i = Math.min(segmentAt(r, dd), r.points.length - 2);
  const len = r.cum[i + 1] - r.cum[i] || 1;
  const t = (dd - r.cum[i]) / len;
  const a = r.points[i];
  const b = r.points[i + 1];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

// Points travelled so far, ending exactly at the current position.
export function travelled(r: Route, d: number): LatLng[] {
  const p = pointAt(r, d);
  return [...r.points.slice(0, p.index + 1), p.at];
}

// Nearest distance along the route to a GPS point, used in real mode.
export function project(r: Route, p: LatLng) {
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < r.points.length; i++) {
    const d = distance(r.points[i], p);
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return { along: r.cum[best], off: bestDist };
}

export const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
