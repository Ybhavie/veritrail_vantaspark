"use client";

import { useEffect, useState } from "react";
import { supabaseBrowser } from "./supabase/client";

export type TestProfile = {
  test_type: string;
  tube_type: string;
  cap_colour: string;
  min_volume_ml: number;
  temp_min: number;
  temp_max: number;
  cold_store: boolean;
  max_hours: number;
  same_day: boolean;
  fasting: boolean;
  params: { name: string; unit: string }[];
  updated_at?: string;
};

export const PROFILE_NOTE = "Demo values only. A clinician must validate the real values for each test before use.";

// Every test's tube, cap, limits and result fields. Loaded once per screen.
export function useProfiles() {
  const [profiles, setProfiles] = useState<Record<string, TestProfile> | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    supabaseBrowser()
      .from("test_profiles")
      .select("*")
      .then(({ data, error: e }: { data: unknown; error: unknown }) => {
        if (!live) return;
        if (e) setError("Test profiles could not be loaded.");
        else setProfiles(Object.fromEntries(((data ?? []) as TestProfile[]).map((p) => [p.test_type, p])));
      });
    return () => {
      live = false;
    };
  }, [tick]);
  return { profiles, error, reload: () => setTick((t) => t + 1) };
}
