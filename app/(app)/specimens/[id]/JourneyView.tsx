"use client";

import Link from "next/link";
import { buttonClass } from "@/components/ui/Button";
import { useState } from "react";
import { useProfile } from "@/components/app/ProfileContext";
import ResultBanner from "@/components/app/ResultBanner";
import { StatusIcon, StatusPill, type Tone } from "@/components/ui/Pill";
import { ErrorState, Loading } from "@/components/ui/States";
import { useAction } from "@/lib/actions";
import { must, useLive } from "@/lib/live";
import { LIVE_TABLES, type Handoff } from "@/lib/queries";
import { supabaseBrowser } from "@/lib/supabase/client";
import { toneOf, type EventRow, type EventState, type SpecimenRow } from "@/lib/types";

type Check = { key: string; label: string; ok: boolean; detail: string | null };
type Gate = { ok: boolean; reasons: string[]; checks: Check[] };
type Chip = { text: string; tone: "ok" | "wait" | "bad" | "muted" };

const STEP: Record<string, string> = {
  registered: "Registered",
  dispatched: "Dispatched",
  picked_up: "Picked up",
  delivered: "Handed over",
  received: "Received",
  accepted: "Accepted",
  rejected: "Rejected",
  result_recorded: "Tested",
  report_authorised: "Report authorised",
  report_blocked: "Report blocked",
  conflict_resolved: "Conflict resolved",
  exception_resolved: "Alert closed",
  reassigned: "Reassigned",
  duplicate_linked: "Linked as duplicate",
  recollection_requested: "Recollection requested",
  recollected: "Collected again",
};

const BLOCK_TITLE: Record<string, string> = {
  live: "this is not the live record",
  handoffs: "a handoff is not confirmed",
  accepted: "the lab has not accepted it",
  result: "no test result yet",
  exceptions: "an alert is still open",
  conflicts: "a conflict needs a decision",
  chain: "the audit chain does not verify",
  patient: "the result names a different patient",
};

type Patient = { code: string; name: string | null; age: number | null; sex: string | null; village: string | null };

const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

async function load(id: string) {
  const sb = supabaseBrowser();
  const [rows, events, states, handoffs, gate, patient] = await Promise.all([
    must<SpecimenRow[]>(sb.from("specimen_board").select("*").eq("id", id).limit(1)),
    must<EventRow[]>(sb.from("custody_events").select("*").eq("specimen_id", id).order("seq")),
    must<(EventState & { specimen_id?: string })[]>(sb.from("event_state").select("event_id, state, note").eq("specimen_id", id)),
    must<Handoff[]>(sb.from("handoffs").select("*").eq("specimen_id", id)),
    sb.rpc("report_gate", { p_specimen: id }),
    sb.rpc("specimen_patient", { p_specimen: id }),
  ]);
  const ids = [...new Set(events.map((e) => e.actor_id).filter(Boolean))] as string[];
  const people = ids.length ? await must<{ id: string; full_name: string; staff_id: string | null }[]>(sb.from("profiles").select("id, full_name, staff_id").in("id", ids)) : [];
  return {
    row: rows[0] ?? null,
    events,
    states: Object.fromEntries(states.map((s) => [s.event_id, s])),
    handoffs,
    gate: (gate.data as Gate | null) ?? null,
    // What this role may see of the patient. Never the phone number.
    patient: (patient.data as Patient | null) ?? null,
    names: Object.fromEntries(people.map((p) => [p.id, p.staff_id ? `${p.full_name}, ${p.staff_id}` : p.full_name])),
  };
}

function chipFor(e: EventRow, state: EventState | undefined, handoffs: Handoff[]): Chip {
  if (state?.state === "waiting") return { text: "Waiting", tone: "wait" };
  if (state?.state === "disputed") return { text: "Conflict", tone: "bad" };
  if (state?.state === "refused") return { text: "Refused", tone: "bad" };
  if (state?.state === "superseded") return { text: "Superseded", tone: "muted" };
  if (e.event_type === "rejected") return { text: "Rejected", tone: "bad" };
  const leg = ["dispatched", "picked_up"].includes(e.event_type) ? "centre_to_courier" : ["delivered", "received"].includes(e.event_type) ? "courier_to_lab" : null;
  if (leg) return handoffs.find((h) => h.leg === leg)?.confirmed ? { text: "Confirmed by both sides", tone: "ok" } : { text: "Unconfirmed", tone: "bad" };
  return { text: "Recorded", tone: "ok" };
}

const CHIP: Record<Chip["tone"], string> = {
  ok: "bg-mint text-[#0b2a1e]",
  wait: "bg-amber text-[#2a1d05]",
  bad: "bg-[#c2185b] text-white",
  muted: "bg-white/15 text-soft",
};

const CHIP_ICON: Record<Chip["tone"], Tone> = { ok: "verified", wait: "waiting", bad: "problem", muted: "neutral" };

function ChipTag({ chip }: { chip: Chip }) {
  return (
    <span className={`label-mono inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs ${CHIP[chip.tone]}`}>
      <StatusIcon tone={CHIP_ICON[chip.tone]} size={12} inherit />
      {chip.text}
    </span>
  );
}

function Tick({ ok }: { ok: boolean }) {
  return (
    <span className={`relative z-10 flex h-5 w-5 items-center justify-center rounded-full ${ok ? "bg-mint" : "bg-[#c2185b]"}`} aria-hidden>
      <svg width="11" height="11" viewBox="0 0 12 12">
        {ok ? <path d="M2.5 6.2l2.3 2.3 4.7-5" fill="none" stroke="#0b2a1e" strokeWidth="1.8" strokeLinecap="round" /> : <path d="M3 3l6 6M9 3l-6 6" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" />}
      </svg>
    </span>
  );
}

function skew(device: string, server: string) {
  const s = Math.round((new Date(server).getTime() - new Date(device).getTime()) / 1000);
  const a = Math.abs(s);
  const t = a < 60 ? `${a} s` : a < 3600 ? `${Math.round(a / 60)} min` : `${Math.round(a / 360) / 10} h`;
  return s < 0 ? `device clock ${t} ahead` : t;
}

function Detail({ e, row, names }: { e: EventRow; row: SpecimenRow; names: Record<string, string> }) {
  const p = e.payload as { temp_c?: number; note?: string; reason_label?: string; result?: string };
  const atLab = ["received", "accepted", "rejected", "result_recorded"].includes(e.event_type);
  const site = e.actor_role === "nurse" ? row.origin_name : atLab ? row.lab_name : e.actor_role === "courier" ? "On the road" : "District health office";
  const who = e.actor_id ? names[e.actor_id] ?? e.actor_role : "System";
  const extra = [p.reason_label && `Reason: ${p.reason_label}.`, p.result && `Result: ${p.result}`, p.note].filter(Boolean).join(" ");
  return (
    <div className="mt-3 border-t border-white/10 pt-3">
      <dl className="hidden gap-4 text-sm sm:grid sm:grid-cols-3">
        <div>
          <dt className="label-mono text-xs text-faint">Site</dt>
          <dd className="mt-1">{site}</dd>
        </div>
        <div>
          <dt className="label-mono text-xs text-faint">Recorded by</dt>
          <dd className="mt-1">{who}</dd>
        </div>
        <div>
          <dt className="label-mono text-xs text-faint">Temperature</dt>
          <dd className="mt-1">{p.temp_c != null ? `${p.temp_c.toFixed(1)} C` : "Not recorded"} · {row.code}</dd>
        </div>
      </dl>
      <p className="text-sm text-soft sm:hidden">
        {[who, /^(On the road|District health office)$/.test(site) ? site.toLowerCase() : site, p.temp_c != null ? `${p.temp_c.toFixed(1)} C` : null]
          .filter(Boolean)
          .join(", ")}
        .
      </p>
      {extra ? <p className="mt-2 text-sm text-soft">{extra}</p> : null}
      <p className="label-mono mt-2 text-xs text-faint">
        Device time {time(e.device_time)} · Server time {time(e.server_time)} · Sync delay {skew(e.device_time, e.server_time)}
      </p>
    </div>
  );
}

function StepRow({ e, chip, open, onToggle, row, names }: { e: EventRow; chip: Chip; open: boolean; onToggle: () => void; row: SpecimenRow; names: Record<string, string> }) {
  const dot = chip.tone === "ok" ? "bg-mint" : chip.tone === "wait" ? "bg-amber" : chip.tone === "bad" ? "bg-rose" : "bg-white/40";
  return (
    <div className="rounded-[18px] border border-white/10 bg-navy/80 px-4 py-3 sm:px-5">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 w-full items-center gap-3 text-left">
        <span className={`hidden h-2 w-2 shrink-0 rounded-full sm:block ${dot}`} aria-hidden />
        <span className="flex flex-1 flex-col gap-1 sm:flex-row sm:items-center sm:gap-2">
          <span className="text-lg font-semibold sm:text-base">
            {STEP[e.event_type] ?? e.event_type}
            <span className="sm:hidden"> · {time(e.device_time)}</span>
          </span>
          <span className="hidden text-sm text-faint sm:inline">{time(e.device_time)}</span>
          <span className="sm:ml-auto">
            <ChipTag chip={chip} />
          </span>
        </span>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={`shrink-0 transition ${open ? "rotate-180" : ""}`}>
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
      {open ? <Detail e={e} row={row} names={names} /> : null}
    </div>
  );
}

function AuthoriseButton({ enabled, busy, onClick, className = "" }: { enabled: boolean; busy?: boolean; onClick?: () => void; className?: string }) {
  return enabled ? (
    <button type="button" onClick={onClick} disabled={busy} className={`bg-accent inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-6 font-semibold text-white ${className}`}>
      <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6">
        <path d="M10 2l2 1.6 2.6-.2.8 2.4 2.2 1.4-.8 2.4.8 2.4-2.2 1.4-.8 2.4-2.6-.2L10 18l-2-1.6-2.6.2-.8-2.4-2.2-1.4.8-2.4-.8-2.4 2.2-1.4.8-2.4 2.6.2z" />
        <path d="M7 10l2 2 4-4" strokeLinecap="round" />
      </svg>
      {busy ? "Authorising" : "Authorise report"}
    </button>
  ) : (
    <button type="button" disabled aria-disabled className={`inline-flex min-h-12 cursor-not-allowed items-center justify-center gap-2 rounded-full border border-white/20 bg-navy/60 px-6 font-semibold text-soft ${className}`}>
      <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8">
        <circle cx="10" cy="10" r="7" />
        <path d="M5 15L15 5" />
      </svg>
      Authorise report
    </button>
  );
}

export default function JourneyView({ id }: { id: string }) {
  const profile = useProfile();
  const { data, error, loading, reload } = useLive(() => load(id), [...LIVE_TABLES, "custody_events", "reports"], [id]);
  const [openId, setOpenId] = useState<string | null>(null);
  const { run, busy, outcome, clear } = useAction("authorise_report");

  if (loading && !data) return <Loading label="Loading the journey" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data?.row) return <ErrorState message="This specimen was not found, or you cannot see it." onRetry={reload} />;

  const { row, events, states, handoffs, gate, names, patient } = data;
  const steps = events.map((e) => ({ e, chip: chipFor(e, states[e.id], handoffs) }));
  // The clinician view: why it was rejected and what happens next, so nobody needs to phone.
  const rej = [...events].reverse().find((e) => e.event_type === "rejected");
  const rejReason = (rej?.payload as { reason_label?: string; reason?: string } | undefined);
  const rejection = row.stage === "rejected" && rej
    ? `Rejected at ${row.lab_name.split(" ")[0]}: ${(rejReason?.reason_label ?? rejReason?.reason ?? "no reason given").replace(/_/g, " ").toLowerCase()}. Recollection requested. ${row.superseded_by_code ? `New sample ${row.superseded_by_code} pending.` : "New sample pending."}`
    : null;
  const confirmed = steps.filter((s) => s.chip.tone === "ok").length;
  const allMatched = handoffs.length === 2 && handoffs.every((h) => h.confirmed);
  const authorised = row.stage === "authorised";
  const failing = (gate?.checks ?? []).filter((c) => !c.ok && c.key !== "fresh");
  const blocked = !authorised && failing.length > 0;
  const rejected = failing.some((c) => c.key === "accepted" && events.some((e) => e.event_type === "rejected"));
  const problem = steps.find((s) => s.chip.tone !== "ok");
  const isSupervisor = profile.role === "supervisor";
  const firstOpen = openId ?? steps[0]?.e.id ?? null;
  const tone = toneOf(row.status_label);

  const authorise = () => run({ p_specimen: row.id, p_expected_version: row.version }).then(reload);

  return (
    <div className="mx-auto max-w-4xl">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="label-mono text-pink">
            Chain of custody<span className="hidden sm:inline"> audit</span>
          </p>
          <div className="mt-2 flex items-center justify-between gap-3 sm:justify-start">
            <h1 className="font-display text-4xl font-bold">
              <span className="hidden sm:inline">Sample </span>
              {row.code}
            </h1>
            <StatusPill tone={tone}>{row.status_label}</StatusPill>
          </div>
          <p className="mt-2 text-lg font-semibold">
            {patient?.name ? `${patient.name}, ${patient.code}` : `Patient ${patient?.code ?? row.patient_code}`}
            {patient?.age != null ? <span className="font-normal text-soft"> · {patient.age} years{patient.sex ? `, ${patient.sex}` : ""}{patient.village ? `, ${patient.village}` : ""}</span> : null}
          </p>
          <p className="mt-2 text-soft">
            {row.test_type} · {row.origin_name} to {row.lab_name}
            <span className="hidden sm:inline">
              {" "}
              · {confirmed} of {steps.length} steps confirmed
            </span>
          </p>
          {rejection ? <p className="mt-2 font-semibold text-rose">{rejection}</p> : null}
        </div>
        {isSupervisor && !authorised && !blocked ? <AuthoriseButton enabled busy={busy} onClick={authorise} className="w-full sm:w-auto" /> : null}
        {authorised ? <StatusPill tone="verified">Report authorised</StatusPill> : null}
        {authorised && profile.role !== "courier" ? <Link href={`/specimens/${row.id}/lab-report`} className={buttonClass("primary", "w-full sm:w-auto")}>View report</Link> : null}
        <Link href={`/specimens/${row.id}/report`} className={buttonClass("glass", "w-full sm:w-auto")}>Audit report</Link>
      </header>
      <div className="mt-3">
        <ResultBanner outcome={outcome} onClose={clear} />
      </div>

      <section className="chamfer glass mt-6 rounded-[24px] p-5 sm:p-7" aria-labelledby="timeline-title">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <h2 id="timeline-title" className="font-display text-2xl font-bold">
              Custody timeline
            </h2>
            <p className="mt-1 hidden text-sm text-soft sm:block">Open any step to inspect who recorded it, when, and the cold chain reading.</p>
          </div>
          <span className={`label-mono hidden text-xs sm:inline ${allMatched ? "text-mint" : "text-amber"}`}>
            {allMatched ? "All handoffs matched" : "Handoff waiting"}
          </span>
        </div>
        <ol className="relative mt-5 space-y-3 border-t border-white/10 pt-5">
          {steps.map(({ e, chip }, i) => (
            <li key={e.id} className="relative flex gap-4">
              <div className="relative flex w-5 shrink-0 justify-center pt-5">
                <Tick ok={chip.tone === "ok"} />
                {i < steps.length - 1 ? <span className="absolute left-1/2 top-7 -bottom-5 w-px -translate-x-1/2 bg-white/20" aria-hidden /> : null}
              </div>
              <div className="min-w-0 flex-1">
                <StepRow e={e} chip={chip} row={row} names={names} open={firstOpen === e.id} onToggle={() => setOpenId(firstOpen === e.id ? "none" : e.id)} />
              </div>
            </li>
          ))}
        </ol>
      </section>

      {blocked ? (
        <section className="chamfer glass mt-6 rounded-[24px] p-5 sm:p-7" aria-labelledby="gate-title">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="label-mono text-pink">
                Report gate · {row.code}
              </p>
              <h2 id="gate-title" className="mt-1 hidden font-display text-xl font-bold sm:block">
                Why this report cannot be authorised
              </h2>
            </div>
            {isSupervisor ? <AuthoriseButton enabled={false} className="hidden sm:inline-flex" /> : null}
          </div>
          <div className="mt-5 rounded-[18px] border border-rose/60 bg-[#5a1530]/60 p-5">
            <div className="flex gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-rose" aria-hidden>
                <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="#2a0612" strokeWidth="1.8">
                  <path d="M10 2l6 2.5v5c0 4-2.6 6.8-6 8.5-3.4-1.7-6-4.5-6-8.5v-5z" />
                  <path d="M8 8l4 4M12 8l-4 4" strokeLinecap="round" />
                </svg>
              </span>
              <div>
                <p className="text-lg font-semibold sm:text-base">Report blocked: {rejected ? "sample was rejected" : BLOCK_TITLE[failing[0].key]}</p>
                <ul className="mt-1 space-y-1 text-sm text-soft">
                  {failing.map((c) => (
                    <li key={c.key}>{c.detail}</li>
                  ))}
                </ul>
                <span className="label-mono mt-3 inline-block rounded-full bg-rose px-2.5 py-0.5 text-xs text-[#2a0612]">Blocked</span>
              </div>
            </div>
          </div>
          {problem ? (
            <div className="mt-4">
              <StepRow e={problem.e} chip={problem.chip} row={row} names={names} open onToggle={() => setOpenId(problem.e.id)} />
              {row.open_alerts > 0 || row.open_conflicts > 0 ? <p className="label-mono mt-2 text-xs text-pink">Supervisor notified</p> : null}
            </div>
          ) : null}
          {isSupervisor ? <AuthoriseButton enabled={false} className="mt-4 w-full sm:hidden" /> : null}
        </section>
      ) : null}
    </div>
  );
}
