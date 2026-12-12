"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import ResultBanner from "@/components/app/ResultBanner";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { StatusIcon } from "@/components/ui/Pill";
import { ErrorState, Loading } from "@/components/ui/States";
import { callRpc, type Outcome } from "@/lib/actions";
import { must, useLive } from "@/lib/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import { timeAgo, type SpecimenRow } from "@/lib/types";

type Exc = { id: string; specimen_id: string | null; courier_id: string | null; kind: string; title: string; detail: string; status: string; created_at: string; resolution_note: string | null };
export const KIND_LABEL: Record<string, string> = {
  temperature: "Temperature", delayed_transit: "Delay", unconfirmed_handoff: "Delay", late_sample: "Delay", same_day: "Delay",
  location_silent: "Courier silent", missing_tube: "Missing tube", extra_tube: "Extra tube", tube_mismatch: "Colour mismatch",
  duplicate: "Duplicate", patient_mismatch: "Wrong patient", rejected: "Rejected",
};
const TYPES = ["All", "Temperature", "Delay", "Missing tube", "Colour mismatch", "Duplicate", "Rejected", "Wrong patient"];

async function load() {
  const sb = supabaseBrowser();
  const [exc, board, cour] = await Promise.all([
    must<Exc[]>(sb.from("exceptions").select("id, specimen_id, courier_id, kind, title, detail, status, created_at, resolution_note").order("created_at", { ascending: false }).limit(300)),
    must<SpecimenRow[]>(sb.from("specimen_board").select("*")),
    sb.rpc("list_couriers"),
  ]);
  const couriers = Object.fromEntries((((cour.data as { id: string; name: string }[] | null) ?? [])).map((c) => [c.id, c.name]));
  return { exc, board: Object.fromEntries(board.map((r) => [r.id, r])) as Record<string, SpecimenRow>, rejected: board.filter((r) => r.stage === "rejected"), couriers };
}

function Resolve({ id, onDone }: { id: string; onDone: () => void }) {
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  async function save() {
    setBusy(true);
    const res = await callRpc("resolve_exception", { p_exception: id, p_note: note, p_idempotency_key: crypto.randomUUID() });
    setOutcome(res);
    setBusy(false);
    if (res.ok) onDone();
  }
  return (
    <div className="mt-3 space-y-2">
      <label htmlFor={`note-${id}`} className="text-sm text-soft">Why is this resolved? Others will read this.</label>
      <input id={`note-${id}`} value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} className={inputClass} />
      <Button disabled={busy || note.trim().length < 5} onClick={save}>{busy ? "Saving" : "Resolve with this reason"}</Button>
      {note.trim().length < 5 ? <p className="text-sm text-soft">Write at least 5 letters to resolve.</p> : null}
      <ResultBanner outcome={outcome} onClose={() => setOutcome(null)} />
    </div>
  );
}

export default function ExceptionsList() {
  const { data, error, loading, reload } = useLive(load, ["exceptions", "specimens"]);
  const [type, setType] = useState("All");
  const [show, setShow] = useState<"open" | "resolved">("open");
  const [, tick] = useState(0);
  // A link can open the list on one type, for example /exceptions?type=Delay.
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get("type");
    if (t && TYPES.includes(t)) setType(t);
  }, []);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 60_000);
    return () => clearInterval(t);
  }, []);
  if (loading && !data) return <Loading label="Loading exceptions" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const rows = [
    ...data.exc.map((x) => ({ ...x, type: KIND_LABEL[x.kind] ?? x.kind })),
    ...data.rejected.map((r) => ({
      id: `rej-${r.id}`, specimen_id: r.id, courier_id: null, kind: "rejected", type: "Rejected", status: "open",
      title: `${r.code} was rejected at ${r.lab_name}`, detail: "A recollection request went to the centre and the patient was messaged.", created_at: r.updated_at ?? r.created_at, resolution_note: null,
    })),
  ].filter((x) => x.status === show && (type === "All" || x.type === type));
  const openCount = data.exc.filter((x) => x.status === "open").length;

  return (
    <div className="roomy mx-auto max-w-4xl">
      <p className="label-mono text-soft">Supervisor</p>
      <h1 className="mt-2 font-display text-3xl font-bold">Exceptions</h1>
      <p className="mt-2 text-soft">{openCount} open alerts. Every open alert blocks the report until you resolve it with a written reason.</p>
      <div className="mt-5 flex flex-wrap gap-2" role="group" aria-label="Show">
        {(["open", "resolved"] as const).map((s) => (
          <button key={s} type="button" aria-pressed={show === s} onClick={() => setShow(s)}
            className={`min-h-11 rounded-full border px-4 text-sm ${show === s ? "border-white/20 bg-white/15 text-white" : "border-white/10 bg-navy/60 text-soft"}`}>
            {s === "open" ? "Open" : "Resolved"}
          </button>
        ))}
        <label htmlFor="exc-type" className="sr-only">Type</label>
        <select id="exc-type" value={type} onChange={(e) => setType(e.target.value)} className={`${inputClass} w-auto`}>
          {TYPES.map((t) => <option key={t} value={t} className="bg-navy">{t}</option>)}
        </select>
      </div>
      <section className="chamfer glass mt-5 rounded-[24px] p-4 sm:p-6">
        {rows.length === 0 ? <p className="text-soft">Nothing here.</p> : (
          <ul className="divide-y divide-white/10">
            {rows.map((x) => {
              const s = x.specimen_id ? data.board[x.specimen_id] : undefined;
              const who = x.courier_id ? `Courier ${data.couriers[x.courier_id] ?? ""}`.trim() : s ? s.origin_name : "Unknown";
              return (
                <li key={x.id} className="flex items-start gap-3 py-4">
                  <span className="mt-1"><StatusIcon tone={x.status === "open" ? "problem" : "verified"} /></span>
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      <span className="text-rose">{x.type}</span>{" "}
                      {s ? <Link href={`/specimens/${s.id}`} className="inline-flex min-h-11 items-center underline-offset-4 hover:underline">{s.code}</Link> : null}
                    </p>
                    <p>{x.title}</p>
                    <p className="text-sm text-soft">{x.detail}</p>
                    <p className="text-sm text-soft">Responsible: {who} · {timeAgo(x.created_at)}</p>
                    {x.resolution_note ? <p className="text-sm text-mint">Resolved: {x.resolution_note}</p> : null}
                    {x.status === "open" && x.kind !== "rejected" ? <Resolve id={x.id} onDone={reload} /> : null}
                    {x.kind === "rejected" ? <Link href="/recollections" className="inline-flex min-h-11 items-center text-sm underline underline-offset-4">Open recollections to reassign or collect again</Link> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
