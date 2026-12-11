import type { Role } from "./demo";

export type Profile = { id: string; full_name: string; role: Role; facility_id: string | null; facility_name?: string | null };

export type Stage = "registered" | "in_transit" | "at_lab" | "accepted" | "rejected" | "tested" | "authorised" | "reassigned" | "duplicate";

export type SpecimenRow = {
  id: string;
  code: string;
  patient_code: string;
  test_type: string;
  volume_ml: number | null;
  collected_at: string;
  origin_id: string;
  lab_id: string;
  courier_id: string | null;
  stage: Stage;
  has_conflict: boolean;
  result_text: string | null;
  duplicate_of: string | null;
  parent_id: string | null;
  link_kind: "recollection" | "reassignment" | null;
  superseded_by: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  origin_name: string;
  origin_code: string;
  lab_name: string;
  lab_code: string;
  status_label: "Verified" | "Waiting" | "Problem";
  status_reason: string;
  open_alerts: number;
  open_conflicts: number;
  duplicate_of_code: string | null;
  parent_code: string | null;
  superseded_by_code: string | null;
};

export type EventRow = {
  id: string;
  specimen_id: string;
  seq: number;
  event_type: string;
  step: number | null;
  actor_id: string | null;
  actor_role: string;
  device_time: string;
  server_time: string;
  payload: Record<string, unknown>;
  prev_hash: string;
  hash: string;
};

export type EventState = { event_id: string; state: "applied" | "waiting" | "disputed" | "superseded" | "refused" | "info"; note: string | null };

export type Facility = { id: string; code: string; name: string; kind: "centre" | "lab"; town: string; lat: number; lng: number };

export const TESTS = [
  "Complete blood count",
  "Malaria smear",
  "Fasting blood sugar",
  "HIV screening",
  "Widal test",
  "TB sputum test",
  "Haemoglobin",
  "Blood glucose",
  "Dengue NS1",
  "TB sputum",
] as const;

export const EVENT_LABEL: Record<string, string> = {
  registered: "Registered at centre",
  dispatched: "Sent by centre",
  picked_up: "Picked up by courier",
  delivered: "Handed over by courier",
  received: "Received by lab",
  accepted: "Accepted by lab",
  rejected: "Rejected by lab",
  result_recorded: "Result recorded",
  report_authorised: "Report authorised",
  report_blocked: "Report blocked",
  conflict_resolved: "Conflict resolved",
  exception_resolved: "Alert closed",
  reassigned: "Reassigned",
  duplicate_linked: "Linked as duplicate",
  recollection_requested: "Recollection requested",
  recollected: "Collected again",
};

export const STAGE_LABEL: Record<Stage, string> = {
  registered: "Registered",
  in_transit: "In transit",
  at_lab: "At lab",
  accepted: "Accepted",
  rejected: "Rejected",
  tested: "Tested",
  authorised: "Authorised",
  reassigned: "Reassigned",
  duplicate: "Duplicate",
};

export function toneOf(label: string): "verified" | "waiting" | "problem" {
  return label === "Verified" ? "verified" : label === "Problem" ? "problem" : "waiting";
}

export function timeAgo(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return "never";
  const m = Math.round((now - new Date(iso).getTime()) / 60000);
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} h ${m % 60} min ago`;
  return `${Math.floor(h / 24)} d ago`;
}

export function clock(iso: string) {
  return new Date(iso).toLocaleString("en-IN", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });
}
