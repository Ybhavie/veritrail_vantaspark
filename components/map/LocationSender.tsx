"use client";

import { useEffect, useRef, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

// One location update at most every 15 seconds, so the battery and data last the whole trip.
const EVERY_MS = 15_000;

type State = { on: boolean; sent: number; lastAt: number | null; error: string | null };

function geoError(e: GeolocationPositionError) {
  if (e.code === e.PERMISSION_DENIED) return "Location is blocked. Allow location for this site in the browser settings.";
  if (e.code === e.POSITION_UNAVAILABLE) return "The phone cannot find its position right now. It will keep trying.";
  return "Finding the position took too long. It will keep trying.";
}

export default function LocationSender() {
  const [state, setState] = useState<State>({ on: false, sent: 0, lastAt: null, error: null });
  const watchRef = useRef<number | null>(null);
  const lastSent = useRef(0);
  const [, tick] = useState(0);

  useEffect(() => {
    const t = window.setInterval(() => tick((n) => n + 1), 5000);
    return () => {
      window.clearInterval(t);
      if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
    };
  }, []);

  function stop() {
    if (watchRef.current != null) navigator.geolocation.clearWatch(watchRef.current);
    watchRef.current = null;
    setState((s) => ({ ...s, on: false }));
  }

  function start() {
    if (!("geolocation" in navigator)) {
      setState((s) => ({ ...s, error: "This browser cannot share location." }));
      return;
    }
    setState((s) => ({ ...s, on: true, error: null }));
    lastSent.current = 0;
    watchRef.current = navigator.geolocation.watchPosition(
      async (pos) => {
        const now = Date.now();
        if (now - lastSent.current < EVERY_MS) return;
        lastSent.current = now;
        const { error } = await supabaseBrowser().rpc("record_location", {
          p_lat: pos.coords.latitude,
          p_lng: pos.coords.longitude,
          p_accuracy: pos.coords.accuracy,
          p_idempotency_key: crypto.randomUUID(),
        });
        if (error) {
          lastSent.current = 0;
          setState((s) => ({ ...s, error: error.message || "The update did not save. It will try again." }));
        } else {
          setState((s) => ({ ...s, sent: s.sent + 1, lastAt: now, error: null }));
        }
      },
      (e) => setState((s) => ({ ...s, error: geoError(e) })),
      { enableHighAccuracy: true, maximumAge: 10_000, timeout: 20_000 }
    );
  }

  const ago = state.lastAt == null ? null : Math.round((Date.now() - state.lastAt) / 1000);

  return (
    <div className="glass mt-4 flex flex-col gap-3 rounded-[20px] p-4 sm:flex-row sm:items-center sm:justify-between">
      <div>
        <p className="font-semibold">{state.on ? "Sharing your location" : "Location sharing is off"}</p>
        <p className="text-sm text-soft" aria-live="polite">
          {state.error ??
            (state.on
              ? ago == null
                ? "Waiting for the first position."
                : `${state.sent} update${state.sent === 1 ? "" : "s"} sent, last one ${ago} seconds ago.`
              : "Turn it on so the supervisor can follow the trip. Updates go out every 15 seconds.")}
        </p>
      </div>
      <button
        type="button"
        onClick={state.on ? stop : start}
        className={`min-h-12 rounded-full px-6 font-semibold ${state.on ? "border border-white/20 text-soft" : "bg-accent text-white"}`}
      >
        {state.on ? "Stop sharing" : "Share my location"}
      </button>
    </div>
  );
}
