"use client";

import { supabaseBrowser } from "./supabase/client";
import { must } from "./live";
import type { SpecimenRow } from "./types";

export type Handoff = { specimen_id: string; leg: "centre_to_courier" | "courier_to_lab"; sender_event_id: string | null; receiver_event_id: string | null; confirmed: boolean; confirmed_at?: string | null };

export async function loadBoard(): Promise<SpecimenRow[]> {
  return must(supabaseBrowser().from("specimen_board").select("*").order("created_at", { ascending: false }));
}

export async function loadBoardWithHandoffs(): Promise<{ rows: SpecimenRow[]; handoffs: Record<string, { c2c?: Handoff; c2l?: Handoff }> }> {
  const sb = supabaseBrowser();
  const [rows, hs] = await Promise.all([loadBoard(), must<Handoff[]>(sb.from("handoffs").select("*"))]);
  const handoffs: Record<string, { c2c?: Handoff; c2l?: Handoff }> = {};
  for (const h of hs) {
    handoffs[h.specimen_id] ??= {};
    if (h.leg === "centre_to_courier") handoffs[h.specimen_id].c2c = h;
    else handoffs[h.specimen_id].c2l = h;
  }
  return { rows, handoffs };
}

export const LIVE_TABLES = ["specimens", "handoffs", "exceptions", "conflicts", "event_state"];
