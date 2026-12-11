"use client";

import Link from "next/link";
import { useState } from "react";
import { useProfile } from "@/components/app/ProfileContext";
import ResultBanner from "@/components/app/ResultBanner";
import { ErrorState, Loading } from "@/components/ui/States";
import { useAction } from "@/lib/actions";
import { must, useLive } from "@/lib/live";
import { LIVE_TABLES } from "@/lib/queries";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { EventRow, Facility, SpecimenRow } from "@/lib/types";

type Recollection = { specimen_id: string; status: string };

async function load() {
  const sb = supabaseBrowser();
  const [rows, labs, recs] = await Promise.all([
    must<SpecimenRow[]>(sb.from("specimen_board").select("*").eq("stage", "rejected").is("superseded_by", null).order("updated_at", { ascending: false })),
    must<Facility[]>(sb.from("facilities").select("*").eq("kind", "lab").order("name")),
    must<Recollection[]>(sb.from("recollections").select("specimen_id, status").eq("status", "open")),
  ]);
  const ids = rows.map((r) => r.id);
  const events = ids.length
    ? await must<EventRow[]>(sb.from("custody_events").select("*").in("specimen_id", ids).in("event_type", ["rejected", "received"]).order("seq"))
    : [];
  return { rows, labs, requested: new Set(recs.map((r) => r.specimen_id)), events };
}

function reasonText(row: SpecimenRow, events: EventRow[]) {
  const rej = events.filter((e) => e.specimen_id === row.id && e.event_type === "rejected").at(-1);
  const rec = events.filter((e) => e.specimen_id === row.id && e.event_type === "received").at(-1);
  const p = (rej?.payload ?? {}) as { reason?: string; reason_label?: string; note?: string };
  const temp = (rec?.payload as { temp_c?: number } | undefined)?.temp_c;
  let text = p.reason_label ? `${p.reason_label}.` : "Rejected by the lab.";
  if (p.reason === "too_warm" && temp != null) text = `Arrived at ${temp.toFixed(1)} C, above the 8.0 C limit.`;
  if (p.reason === "too_little_blood" && row.volume_ml != null) text = `Only ${row.volume_ml} mL in the tube.`;
  if (p.reason === "too_late") text = "Arrived too late for a valid test.";
  if (p.reason === "leaking") text = "The tube was leaking when it arrived.";
  return { label: p.reason_label ?? "Rejected", text: p.note ? `${text} ${p.note}` : text, at: rej?.device_time ?? null };
}

function Card({ row, labs, requested, events, supervisor, onDone }: { row: SpecimenRow; labs: Facility[]; requested: boolean; events: EventRow[]; supervisor: boolean; onDone: () => void }) {
  const [lab, setLab] = useState(row.lab_id);
  const recollect = useAction("request_recollection");
  const reassign = useAction("reassign_specimen");
  const r = reasonText(row, events);
  const moving = lab !== row.lab_id;
  const busy = recollect.busy || reassign.busy;
  const outcome = recollect.outcome ?? reassign.outcome;
  const labName = labs.find((l) => l.id === lab)?.name ?? "";

  async function submit() {
    const res = moving
      ? await reassign.run({ p_specimen: row.id, p_new_lab: lab, p_reason: `Rejected (${r.label}). Collect again for ${labName}.`, p_expected_version: row.version })
      : await recollect.run({ p_specimen: row.id, p_reason: r.label });
    if (res.ok) onDone();
  }

  return (
    <li className="chamfer glass flex flex-col rounded-[24px] p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <Link href={`/specimens/${row.id}`} className="font-display text-2xl font-bold underline-offset-4 hover:underline">
          {row.code}
        </Link>
        <span className="label-mono rounded-full bg-[#8e1450] px-2.5 py-0.5 text-[0.65rem] text-[#ffc2dd]">{r.label}</span>
      </div>
      <p className="mt-3 hidden sm:block">
        {row.test_type} · Patient {row.patient_code}
      </p>
      <p className="hidden text-sm text-soft sm:block">{row.origin_name}</p>
      <p className="mt-3 text-soft sm:hidden">
        {row.test_type} · {row.origin_name} · {row.patient_code}
      </p>
      <div className="mt-4 rounded-[16px] border border-rose/40 bg-navy/70 p-4">
        <p className="label-mono hidden text-[0.65rem] text-pink sm:block">Rejection reason</p>
        <p className="text-sm sm:mt-1">{r.text}</p>
      </div>
      {supervisor ? (
        <div className="mt-4">
          <label htmlFor={`lab-${row.id}`} className="label-mono text-[0.65rem] text-soft">
            Reassign to another lab
          </label>
          <select id={`lab-${row.id}`} value={lab} onChange={(e) => setLab(e.target.value)} disabled={requested || busy} className="mt-2 min-h-12 w-full rounded-[14px] border border-white/15 bg-navy px-4 text-white">
            {labs.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
                {l.id === row.lab_id ? " (current)" : ""}
              </option>
            ))}
          </select>
        </div>
      ) : null}
      <div className="mt-auto pt-5">
        {requested ? (
          <p className="label-mono rounded-full border border-mint/40 py-3 text-center text-[0.7rem] text-mint">Recollection requested</p>
        ) : (
          <button type="button" onClick={submit} disabled={busy} className="bg-accent inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-full font-semibold text-white disabled:opacity-60">
            <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M16 10a6 6 0 11-1.8-4.3M16 3v4h-4" />
            </svg>
            {busy ? "Saving" : moving ? "Request at new lab" : "Request recollection"}
          </button>
        )}
        <div className="mt-3">
          <ResultBanner outcome={outcome} onClose={() => (recollect.outcome ? recollect.clear() : reassign.clear())} />
        </div>
      </div>
    </li>
  );
}

export default function RecollectionQueue() {
  const profile = useProfile();
  const { data, error, loading, reload } = useLive(load, [...LIVE_TABLES, "recollections"]);

  if (loading && !data) return <Loading label="Loading rejected samples" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const midnight = new Date(new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) + "T00:00:00+05:30").getTime();
  const today = data.events.filter((e) => e.event_type === "rejected" && new Date(e.device_time).getTime() >= midnight).length;
  const n = data.rows.length;

  return (
    <div>
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="label-mono text-pink">
            Recollection queue<span className="sm:hidden"> · {n} rejected</span>
          </p>
          <h1 className="mt-2 font-display text-4xl font-bold">
            <span className="sm:hidden">Rejected samples</span>
            <span className="hidden sm:inline">Rejected samples waiting for recollection</span>
          </h1>
        </div>
        <span className="label-mono hidden self-end rounded-full bg-[#8e1450] px-3 py-0.5 text-[0.68rem] text-[#ffc2dd] sm:inline">{today} rejected today</span>
      </header>
      {n === 0 ? (
        <p className="mt-6 text-soft">No rejected samples are waiting. Anything the lab rejects shows up here.</p>
      ) : (
        <ul className="mt-6 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {data.rows.map((row) => (
            <Card key={row.id} row={row} labs={data.labs} requested={data.requested.has(row.id)} events={data.events} supervisor={profile.role === "supervisor"} onDone={reload} />
          ))}
        </ul>
      )}
    </div>
  );
}
