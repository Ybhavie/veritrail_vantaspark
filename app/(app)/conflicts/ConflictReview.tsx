"use client";

import { useState } from "react";
import ResultBanner from "@/components/app/ResultBanner";
import { inputClass } from "@/components/ui/Field";
import { ErrorState, Loading } from "@/components/ui/States";
import { useAction } from "@/lib/actions";
import { must, useLive } from "@/lib/live";
import { LIVE_TABLES } from "@/lib/queries";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { EventRow, SpecimenRow } from "@/lib/types";

type Conflict = { id: string; specimen_id: string; kind: string; event_a: string; event_b: string; summary: string };

const SAYS: Record<string, string> = {
  dispatched: "dispatched",
  picked_up: "picked up",
  delivered: "handed over",
  received: "received",
  accepted: "accepted",
  rejected: "rejected",
  result_recorded: "tested",
};
const SIDE: Record<string, string> = { nurse: "Centre", courier: "Courier", lab: "Lab", supervisor: "Supervisor", system: "System" };
const ROLE_TITLE: Record<string, string> = { nurse: "Nurse", courier: "Courier", lab: "Lab tech", supervisor: "Dr.", system: "" };

const hm = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit", hour12: false, timeZone: "Asia/Kolkata" });

async function load() {
  const sb = supabaseBrowser();
  const conflicts = await must<Conflict[]>(
    sb.from("conflicts").select("id, specimen_id, kind, event_a, event_b, summary").eq("status", "open").order("created_at")
  );
  const eventIds = conflicts.flatMap((c) => [c.event_a, c.event_b]);
  const specIds = [...new Set(conflicts.map((c) => c.specimen_id))];
  const [events, rows] = await Promise.all([
    eventIds.length ? must<EventRow[]>(sb.from("custody_events").select("*").in("id", eventIds)) : Promise.resolve([] as EventRow[]),
    specIds.length ? must<SpecimenRow[]>(sb.from("specimen_board").select("*").in("id", specIds)) : Promise.resolve([] as SpecimenRow[]),
  ]);
  const actorIds = [...new Set(events.map((e) => e.actor_id).filter(Boolean))] as string[];
  const people = actorIds.length ? await must<{ id: string; full_name: string }[]>(sb.from("profiles").select("id, full_name").in("id", actorIds)) : [];
  return {
    conflicts,
    events: Object.fromEntries(events.map((e) => [e.id, e])),
    rows: Object.fromEntries(rows.map((r) => [r.id, r])),
    names: Object.fromEntries(people.map((p) => [p.id, p.full_name])),
  };
}

function Version({ letter, e, row, name, picked, onPick }: { letter: "A" | "B"; e: EventRow; row: SpecimenRow; name: string; picked: boolean; onPick: () => void }) {
  const p = e.payload as { temp_c?: number };
  const lagMin = Math.round((new Date(e.server_time).getTime() - new Date(e.device_time).getTime()) / 60000);
  const offline = lagMin >= 2;
  const atLab = e.actor_role === "lab";
  const place = e.actor_role === "nurse" ? row.origin_name : atLab ? row.lab_name : e.actor_role === "courier" ? "On the road" : "District health office";
  const who = `${ROLE_TITLE[e.actor_role] ?? ""} ${name}`.trim();
  const side = SIDE[e.actor_role] ?? e.actor_role;
  const clockText = offline ? `Synced ${lagMin} min after entry` : "Live server time";
  const temp = p.temp_c != null ? `${p.temp_c.toFixed(1)} C` : "Not recorded";
  return (
    <section className={`chamfer glass flex flex-col rounded-[24px] p-6 sm:p-7 ${picked ? "ring-2 ring-pink" : ""}`} aria-label={`Version ${letter}`}>
      <div className="flex items-center justify-between gap-3">
        <p className="label-mono text-xs text-pink">
          Version {letter} · {side}
          <span className="hidden sm:inline">{atLab ? "oratory" : e.actor_role === "nurse" ? " health centre" : ""}</span>
        </p>
        <span className="label-mono rounded-full bg-violet/80 px-2.5 py-0.5 text-xs text-[#d9c6ff]">{offline ? "Offline sync" : "Live network"}</span>
      </div>
      <h2 className="mt-4 font-display text-2xl font-bold">
        {side} says {SAYS[e.event_type] ?? e.event_type} {hm(e.device_time)}
      </h2>
      <dl className="mt-4 hidden space-y-2 rounded-[16px] border border-white/10 bg-navy/70 p-4 text-sm sm:block">
        {[
          ["Recorded by", who],
          ["Location", place],
          ["Device clock", clockText],
          ["Seal check", `${row.code} · ${temp}`],
        ].map(([k, v]) => (
          <div key={k} className="flex justify-between gap-4">
            <dt className="text-soft">{k}</dt>
            <dd className="text-right">{v}</dd>
          </div>
        ))}
      </dl>
      <div className="mt-4 rounded-[16px] border border-white/10 bg-navy/70 p-4 sm:hidden">
        <p className="text-soft">
          {who} · {place}
        </p>
        <p className="mt-1">
          {offline ? `Clock synced ${lagMin} min late` : "Live server clock"} · {temp}
        </p>
      </div>
      <button type="button" onClick={onPick} aria-pressed={picked} className="bg-accent mt-5 inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full font-semibold text-white">
        <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.7">
          <circle cx="10" cy="10" r="7.5" />
          <path d="M6.8 10.2l2.2 2.2 4.3-4.6" strokeLinecap="round" />
        </svg>
        {picked ? "Chosen" : "Choose this one"}
      </button>
    </section>
  );
}

function ConflictBlock({ c, a, b, row, names, count, onDone }: { c: Conflict; a: EventRow; b: EventRow; row: SpecimenRow; names: Record<string, string>; count: number; onDone: () => void }) {
  const [chosen, setChosen] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const { run, busy, outcome, clear } = useAction("resolve_conflict");
  const nameOf = (e: EventRow) => (e.actor_id ? names[e.actor_id] ?? "Unknown" : "System");

  async function confirm() {
    const res = await run({ p_conflict: c.id, p_chosen_event: chosen, p_reason: reason.trim(), p_expected_version: row.version });
    if (res.ok) onDone();
  }

  return (
    <div className="mx-auto max-w-4xl">
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="label-mono text-pink">
            <span className="hidden sm:inline">Supervisor conflict review</span>
            <span className="sm:hidden">Conflict review</span> · {row.code}
          </p>
          <h1 className="mt-2 font-display text-4xl font-bold">
            <span className="hidden sm:inline">Resolve conflicting records</span>
            <span className="sm:hidden">Resolve conflict</span>
          </h1>
        </div>
        <span className="label-mono hidden self-end rounded-full bg-[#8e1450] px-3 py-0.5 text-xs text-[#ffc2dd] sm:inline">
          {count} conflict{count === 1 ? "" : "s"} open
        </span>
      </header>

      <div className="mt-6 flex gap-4 rounded-[20px] border border-rose/40 bg-[#2a1238]/80 p-5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#b3245f]" aria-hidden>
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="#fff" strokeWidth="1.7">
            <path d="M10 3l7.5 13h-15z" strokeLinejoin="round" />
            <path d="M10 8v3.5M10 14v.1" strokeLinecap="round" />
          </svg>
        </span>
        <div>
          <p className="label-mono text-xs text-pink">Why this is a conflict</p>
          <p className="mt-1 sm:text-lg">
            {c.summary}
            <span className="hidden sm:inline"> Compare both records below and choose the verified timeline.</span>
          </p>
        </div>
      </div>

      <div className="mt-6 grid gap-5 md:grid-cols-2">
        <Version letter="A" e={a} row={row} name={nameOf(a)} picked={chosen === a.id} onPick={() => setChosen(a.id)} />
        <Version letter="B" e={b} row={row} name={nameOf(b)} picked={chosen === b.id} onPick={() => setChosen(b.id)} />
      </div>

      {chosen ? (
        <div className="glass mt-5 rounded-[20px] p-5">
          <label htmlFor={`reason-${c.id}`} className="font-semibold">
            Why is version {chosen === a.id ? "A" : "B"} the right record?
          </label>
          <p className="mt-1 text-sm text-soft">Required. Saved in the history with your decision.</p>
          <textarea id={`reason-${c.id}`} value={reason} onChange={(ev) => setReason(ev.target.value)} rows={2} maxLength={300} className={`${inputClass} mt-3`} />
          <div className="mt-3 flex flex-wrap gap-3">
            <button type="button" onClick={confirm} disabled={busy || reason.trim().length < 5} className="bg-accent inline-flex min-h-11 items-center rounded-full px-6 font-semibold disabled:opacity-70">
              {busy ? "Saving" : "Confirm choice"}
            </button>
            <button type="button" onClick={() => setChosen(null)} className="min-h-11 rounded-full border border-white/20 px-5 font-semibold text-soft">
              Cancel
            </button>
          </div>
          {reason.trim().length < 5 ? <p className="mt-2 text-sm text-soft">Write a reason of at least 5 characters to confirm.</p> : null}
        </div>
      ) : null}
      <div className="mt-3">
        <ResultBanner outcome={outcome} onClose={clear} />
      </div>
      <p className="mt-5 text-center text-sm text-soft">Choosing a record locks the official custody timeline and keeps the other entry in the audit history.</p>
    </div>
  );
}

export default function ConflictReview() {
  const { data, error, loading, reload } = useLive(load, [...LIVE_TABLES, "conflicts", "custody_events"]);

  if (loading && !data) return <Loading label="Loading open conflicts" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const ready = data.conflicts.filter((c) => data.events[c.event_a] && data.events[c.event_b] && data.rows[c.specimen_id]);
  if (ready.length === 0) {
    return (
      <div className="mx-auto max-w-4xl">
        <p className="label-mono text-pink">Supervisor conflict review</p>
        <h1 className="mt-2 font-display text-4xl font-bold">No conflicts open</h1>
        <p className="mt-3 text-soft">Every custody timeline agrees. New conflicts appear here the moment two records disagree.</p>
      </div>
    );
  }
  return (
    <div className="space-y-14">
      {ready.map((c) => (
        <ConflictBlock key={c.id} c={c} a={data.events[c.event_a]} b={data.events[c.event_b]} row={data.rows[c.specimen_id]} names={data.names} count={ready.length} onDone={reload} />
      ))}
    </div>
  );
}
