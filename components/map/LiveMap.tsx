"use client";

import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import route from "@/data/route-pernem-panaji.json";
import { easeInOut, makeRoute, pointAt, project, travelled } from "@/lib/route";
import { supabaseBrowser } from "@/lib/supabase/client";
import { createCourier } from "./courier";

export type TripInfo = { id: string; simulated: boolean; startedAt: string; from: string; to: string; code: string; temp: number | null };

type Live = { left: number; progress: number; etaMin: number; lastSeen: number | null };
type Ping = { lat: number; lng: number; recorded_at: string };

export type MapFacility = { id: string; code: string; name: string; kind: "centre" | "lab"; lat: number; lng: number };

// Free dark base map with no key. Labels come from a matching reference layer.
const TILES = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}";
const BLANK = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const LABELS = "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}";
const ATTRIBUTION = 'Tiles &copy; <a href="https://www.esri.com">Esri</a>, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors. Route via OSRM';

export const ROUTE_POINTS = route.points as [number, number][];
const ROUTE = makeRoute(ROUTE_POINTS);
// One simulated run from centre to lab, then it starts again.
const RUN_MS = 210_000;

function pin(kind: MapFacility["kind"]) {
  return L.divIcon({ className: "", html: `<span class="vt-pin vt-pin-${kind}"></span>`, iconSize: [20, 20], iconAnchor: [10, 10] });
}

// Average speed of the real route, used for the ETA.
const SPEED = route.distance_m / route.duration_s;
// In the simulation a GPS ping arrives every 15 seconds of trip time.
const PING_MS = 15_000;

function ago(ms: number | null) {
  if (ms == null) return "no location yet";
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `last seen ${s} second${s === 1 ? "" : "s"} ago`;
  const m = Math.round(s / 60);
  return `last seen ${m} minute${m === 1 ? "" : "s"} ago`;
}

export default function LiveMap({ facilities, trip }: { facilities: MapFacility[]; trip: TripInfo | null }) {
  const el = useRef<HTMLDivElement>(null);
  const mapRef = useRef<L.Map | null>(null);
  const followRef = useRef(true);
  const [follow, setFollow] = useState(true);
  const [live, setLive] = useState<Live>({ left: route.distance_m, progress: 0, etaMin: Math.round(route.duration_s / 60), lastSeen: 0 });
  const tempOk = trip?.temp == null || (trip.temp >= 2 && trip.temp <= 8);

  useEffect(() => {
    followRef.current = follow;
  }, [follow]);

  useEffect(() => {
    if (!el.current) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const bounds = L.latLngBounds(ROUTE_POINTS);
    const map = L.map(el.current, { zoomControl: false, attributionControl: true, zoomSnap: 0.25 });
    map.attributionControl.setPrefix(false);
    map.setView(bounds.getCenter(), 9);
    // A tile the server lacks is drawn as a clear square instead of a broken image.
    L.tileLayer(TILES, { attribution: ATTRIBUTION, maxZoom: 16, maxNativeZoom: 16, errorTileUrl: BLANK }).addTo(map);
    L.tileLayer(LABELS, { maxZoom: 16, maxNativeZoom: 16, errorTileUrl: BLANK, pane: "overlayPane", className: "vt-labels", opacity: 0.8 }).addTo(map);

    // Soft glow: a wide faint band, a violet halo, then a thin bright line.
    L.polyline(ROUTE_POINTS, { color: "#ed249d", weight: 18, opacity: 0.14, interactive: false, className: "vt-route-glow" }).addTo(map);
    L.polyline(ROUTE_POINTS, { color: "#9039e5", weight: 7, opacity: 0.3, interactive: false }).addTo(map);
    // The road still ahead: dim, with dashes flowing toward the lab.
    L.polyline(ROUTE_POINTS, { color: "#c4a6ff", weight: 3, opacity: 0.55, dashArray: "2 10", lineCap: "round", interactive: false, className: reduce ? "" : "vt-route-ahead" }).addTo(map);
    // The road already travelled: bright pink.
    const done = L.polyline([ROUTE_POINTS[0]], { color: "#ff4fb8", weight: 4, opacity: 1, interactive: false }).addTo(map);
    const courier = createCourier(map, ROUTE_POINTS[0], reduce);
    const label = L.tooltip({ permanent: true, direction: "right", offset: [18, 0], className: `vt-courier-tip${tempOk ? "" : " vt-warm"}` });
    const labelHtml = (seen: number | null) =>
      `<b>${trip?.code ?? "Courier"}</b><span class="vt-temp">${trip?.temp != null ? `${trip.temp.toFixed(1)} C` : "No reading"}</span><br><span class="vt-seen">${ago(seen)}</span>`;
    courier.marker.bindTooltip(label).setTooltipContent(labelHtml(0)).openTooltip();
    if (!tempOk) courier.element()?.classList.add("vt-warm");

    // Stop following as soon as the person drags the map themselves.
    let panning = false;
    map.on("dragstart", () => {
      followRef.current = false;
      setFollow(false);
    });
    map.on("movestart", () => (panning = true));
    map.on("moveend", () => (panning = false));

    for (const f of facilities) {
      const m = L.marker([f.lat, f.lng], { icon: pin(f.kind), title: f.name, keyboard: true, riseOnHover: true })
        .bindTooltip(f.name, { direction: "top", offset: [0, -12], className: "vt-tip" })
        .addTo(map);
      m.on("click", () => m.openTooltip());
    }

    const t = window.setTimeout(() => map.flyToBounds(bounds, { padding: [56, 56], duration: reduce ? 0 : 1.4, easeLinearity: 0.2 }), 150);
    const simulated = !!trip?.simulated;
    // Real mode: each GPS ping starts a glide from where the marker is now to the new
    // point on the road, spread over the time since the previous ping. Never a jump.
    let fromD = 0;
    let toD = 0;
    let segStart = performance.now();
    let segDur = 1;
    let latestAt: number | null = null;
    let prevAt: number | null = null;
    let curD = 0;
    const onPing = (ping: Ping, glide: boolean) => {
      const at = new Date(ping.recorded_at).getTime();
      if (latestAt != null && at <= latestAt) return;
      prevAt = latestAt;
      latestAt = at;
      const target = project(ROUTE, [ping.lat, ping.lng]).along;
      fromD = glide ? curD : target;
      toD = target;
      segStart = performance.now();
      segDur = prevAt == null ? 1 : Math.min(60_000, Math.max(2_000, at - prevAt));
    };
    let channel: ReturnType<ReturnType<typeof supabaseBrowser>["channel"]> | null = null;
    if (!simulated && trip) {
      const sb = supabaseBrowser();
      sb.from("courier_locations")
        .select("lat, lng, recorded_at")
        .eq("trip_id", trip.id)
        .order("recorded_at", { ascending: false })
        .limit(2)
        .then(({ data }: { data: Ping[] | null }) => {
          const pings = (data ?? []).reverse();
          pings.forEach((pg, i) => onPing(pg, i > 0));
        });
      channel = sb
        .channel(`trip-${trip.id}`)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "courier_locations", filter: `trip_id=eq.${trip.id}` }, (msg: { new: Ping }) =>
          onPing(msg.new, true)
        )
        .subscribe();
    }

    // Simulation clock. It only moves while the tab is visible, so the courier never jumps.
    let clock = 0;
    let last = performance.now();
    let frame = 0;
    let lastPath = 0;
    let lastUi = 0;
    let lastFollow = 0;
    let lastPing = performance.now();
    let lastPingClock = 0;
    const tick = (now: number) => {
      clock += Math.min(now - last, 100);
      last = now;
      let d: number;
      if (simulated) {
        const t = (clock % RUN_MS) / RUN_MS;
        d = ROUTE.total * (reduce ? t : easeInOut(t));
      } else {
        const k = Math.min(1, (now - segStart) / segDur);
        d = fromD + (toD - fromD) * (reduce ? k : easeInOut(k));
      }
      curD = d;
      const p = pointAt(ROUTE, d);
      courier.move(p.at, p.heading, now);
      if (now - lastPath > 120) {
        lastPath = now;
        done.setLatLngs(travelled(ROUTE, d));
      }
      if (clock - lastPingClock >= PING_MS || clock < lastPingClock) {
        lastPingClock = clock;
        lastPing = now;
      }
      if (now - lastUi > 250) {
        lastUi = now;
        const left = ROUTE.total - d;
        const seen = simulated ? now - lastPing : latestAt == null ? null : Date.now() - latestAt;
        label.setContent(labelHtml(seen));
        setLive({ left, progress: d / ROUTE.total, etaMin: Math.max(0, Math.ceil(left / SPEED / 60)), lastSeen: seen });
      }
      if (followRef.current && !panning && now - lastFollow > 500) {
        lastFollow = now;
        const inner = map.getBounds().pad(-0.25);
        if (!inner.contains(p.at)) map.panTo(p.at, { animate: !reduce, duration: 0.9, easeLinearity: 0.25 });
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
      if (channel) supabaseBrowser().removeChannel(channel);
      document.removeEventListener("visibilitychange", onVis);
      courier.remove();
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
    // The trip only changes on reload; temperature colour is read once here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [facilities, trip?.id]);

  const pct = Math.round(live.progress * 100);
  return (
    <div className="relative">
      <div className="vt-map relative h-[62vh] min-h-[420px] w-full overflow-hidden rounded-[24px] border border-white/10 bg-navy">
        <div ref={el} className="h-full w-full" aria-label="Live trip map from Pernem to Panaji" role="region" />
        {trip ? (
          <span
            className={`label-mono absolute left-3 top-3 z-[500] inline-flex items-center gap-2 rounded-full border bg-base/80 px-3 py-1 backdrop-blur ${
              trip.simulated ? "border-pink/40 text-pink" : "border-mint/40 text-mint"
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${trip.simulated ? "bg-pink" : "bg-mint"}`} />
            {trip.simulated ? "Simulation" : "Live GPS"}
          </span>
        ) : null}
        <div className="absolute right-3 top-3 z-[500] flex flex-col gap-2">
          <button type="button" aria-label="Zoom in" onClick={() => mapRef.current?.zoomIn()} className="vt-map-btn">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
          <button type="button" aria-label="Zoom out" onClick={() => mapRef.current?.zoomOut()} className="vt-map-btn">
            <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden><path d="M3 8h10" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" /></svg>
          </button>
          <button
            type="button"
            aria-pressed={follow}
            aria-label="Follow courier"
            title="Follow courier"
            onClick={() => setFollow((f) => !f)}
            className={`vt-map-btn ${follow ? "!border-pink/70 !bg-pink/25" : ""}`}
          >
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
              <circle cx="9" cy="9" r="3" />
              <path d="M9 1.5v3M9 13.5v3M1.5 9h3M13.5 9h3" />
            </svg>
          </button>
        </div>
      </div>

      {trip ? (
        <section
          aria-label="Trip"
          className="glass mt-4 rounded-[20px] p-5 md:absolute md:bottom-10 md:left-4 md:z-[500] md:mt-0 md:w-80 md:bg-base/70"
        >
          <div className="flex items-start justify-between gap-3">
            <p className="label-mono text-pink">On the road</p>
            <span className={`label-mono rounded-full px-2.5 py-0.5 ${tempOk ? "bg-mint/15 text-mint" : "bg-coral/30 text-[#ffb3c0]"}`}>
              {trip.temp != null ? `${trip.temp.toFixed(1)} C` : "No reading"}
            </span>
          </div>
          <dl className="mt-3 space-y-2 text-sm">
            <div className="flex gap-3">
              <dt className="w-10 shrink-0 text-faint">From</dt>
              <dd className="font-semibold">{trip.from}</dd>
            </div>
            <div className="flex gap-3">
              <dt className="w-10 shrink-0 text-faint">To</dt>
              <dd className="font-semibold">{trip.to}</dd>
            </div>
          </dl>
          <div className="mt-4 grid grid-cols-2 gap-3">
            <div>
              <p className="label-mono text-faint">ETA</p>
              <p className="font-display text-2xl font-bold" aria-live="off">
                {live.etaMin} min
              </p>
            </div>
            <div>
              <p className="label-mono text-faint">Distance left</p>
              <p className="font-display text-2xl font-bold">{(live.left / 1000).toFixed(1)} km</p>
            </div>
          </div>
          <div className="mt-4 h-2 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Trip progress">
            <div className="bg-accent h-full rounded-full" style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-3 text-sm text-soft">
            {trip.code}, {ago(live.lastSeen)}
          </p>
        </section>
      ) : null}
    </div>
  );
}
