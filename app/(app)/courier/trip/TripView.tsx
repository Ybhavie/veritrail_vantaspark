"use client";

import dynamic from "next/dynamic";
import { SectionTitle } from "@/components/ui/Card";
import { ErrorState, Loading } from "@/components/ui/States";
import LocationSender from "@/components/map/LocationSender";
import { useProfile } from "@/components/app/ProfileContext";
import type { MapFacility, TripInfo } from "@/components/map/LiveMap";
import { useLive, must } from "@/lib/live";
import { supabaseBrowser } from "@/lib/supabase/client";

const LiveMap = dynamic(() => import("@/components/map/LiveMap"), { ssr: false, loading: () => <Loading label="Loading the map" /> });

type Trip = { id: string; simulated: boolean; started_at: string; origin_id: string; lab_id: string };

async function load(): Promise<{ facilities: MapFacility[]; trip: TripInfo | null }> {
  const sb = supabaseBrowser();
  const facilities = await must<MapFacility[]>(sb.from("facilities").select("id, code, name, kind, lat, lng").order("code"));
  const trips = await must<Trip[]>(
    sb.from("trips").select("id, simulated, started_at, origin_id, lab_id").eq("status", "active").order("started_at", { ascending: false }).limit(1)
  );
  const t = trips[0];
  if (!t) return { facilities, trip: null };
  const specs = await must<{ id: string; code: string }[]>(
    sb.from("specimen_board").select("id, code").eq("stage", "in_transit").eq("origin_id", t.origin_id).eq("lab_id", t.lab_id).limit(1)
  );
  const spec = specs[0];
  let temp: number | null = null;
  if (spec) {
    const ev = await must<{ payload: { temp_c?: number } }[]>(
      sb.from("custody_events").select("payload").eq("specimen_id", spec.id).not("payload->temp_c", "is", null).order("seq", { ascending: false }).limit(1)
    );
    temp = ev[0]?.payload.temp_c ?? null;
  }
  const name = (id: string) => facilities.find((f) => f.id === id)?.name ?? "Unknown";
  return {
    facilities,
    trip: {
      id: t.id,
      simulated: t.simulated,
      startedAt: t.started_at,
      from: name(t.origin_id),
      to: name(t.lab_id),
      code: spec?.code ?? "No sample",
      temp,
    },
  };
}

export default function TripView() {
  const profile = useProfile();
  const { data, error, loading, reload } = useLive(load, ["facilities", "trips"]);
  const sharing = profile.role === "courier" && !!data?.trip && !data.trip.simulated;
  return (
    <div className="roomy">
      <SectionTitle eyebrow="Courier workspace" title="Live trip map">
        Pernem Rural Health Centre to Panaji Regional Diagnostic Lab, along the real road.
      </SectionTitle>
      {error ? (
        <ErrorState message={error} onRetry={reload} />
      ) : loading && !data ? (
        <Loading label="Loading the map" />
      ) : (
        <LiveMap facilities={data?.facilities ?? []} trip={data?.trip ?? null} />
      )}
      {sharing ? <LocationSender /> : null}
    </div>
  );
}
