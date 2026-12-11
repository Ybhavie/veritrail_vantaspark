// One time: fetch the real driving route from Pernem Rural Health Centre to
// Panaji Regional Diagnostic Lab from the public OSRM server and save it.
// The app reads data/route-pernem-panaji.json and never calls OSRM itself.
import { setDefaultResultOrder } from "node:dns";
import { writeFileSync } from "node:fs";

// Some networks stall on IPv6, so try IPv4 first.
setDefaultResultOrder("ipv4first");

const from = { code: "CEN-PERNEM", name: "Pernem Rural Health Centre", lat: 15.7186, lng: 73.7975 };
const to = { code: "LAB-PANAJI", name: "Panaji Regional Diagnostic Lab", lat: 15.4989, lng: 73.8278 };

async function main() {
  const url = `https://router.project-osrm.org/route/v1/driving/${from.lng},${from.lat};${to.lng},${to.lat}?overview=full&geometries=geojson`;
  const res = await fetch(url, { headers: { "User-Agent": "veritrail-route-builder" } });
  if (!res.ok) throw new Error(`OSRM answered ${res.status}`);
  const body = (await res.json()) as { code: string; routes: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[] };
  if (body.code !== "Ok" || !body.routes[0]) throw new Error(`OSRM could not route: ${body.code}`);
  const r = body.routes[0];
  // Store as [lat, lng] rounded to about 1 metre.
  const points = r.geometry.coordinates.map(([lng, lat]) => [Math.round(lat * 1e5) / 1e5, Math.round(lng * 1e5) / 1e5]);
  const out = {
    from,
    to,
    distance_m: Math.round(r.distance),
    duration_s: Math.round(r.duration),
    source: "Route data from OpenStreetMap contributors via OSRM",
    points,
  };
  writeFileSync("data/route-pernem-panaji.json", JSON.stringify(out));
  console.log(`Saved ${points.length} points, ${(r.distance / 1000).toFixed(1)} km, about ${Math.round(r.duration / 60)} minutes`);
}

main().catch((e) => {
  console.error("Route build failed:", e.message ?? e);
  process.exit(1);
});
