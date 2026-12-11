"use client";

import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { ErrorState, Loading } from "@/components/ui/States";
import { must } from "@/lib/live";
import type { Handoff } from "@/lib/queries";
import { supabaseBrowser } from "@/lib/supabase/client";
import { EVENT_LABEL, type EventRow, type SpecimenRow } from "@/lib/types";

type Data = {
  row: SpecimenRow; events: EventRow[]; handoffs: Handoff[]; ok: boolean; firstBad: number | null;
  patient: { name?: string | null; code?: string } | null; qr: string | null; names: Record<string, string>;
};
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "medium" });

async function load(id: string): Promise<Data> {
  const sb = supabaseBrowser();
  const [row, events, handoffs, ver, pat, tok] = await Promise.all([
    must<SpecimenRow>(sb.from("specimen_board").select("*").eq("id", id).single()),
    must<EventRow[]>(sb.from("custody_events").select("*").eq("specimen_id", id).order("seq")),
    must<Handoff[]>(sb.from("handoffs").select("*").eq("specimen_id", id)),
    sb.rpc("verify_journey", { p_specimen: id }),
    sb.rpc("specimen_patient", { p_specimen: id }),
    sb.rpc("specimen_verify_token", { p_specimen: id }),
  ]);
  const ids = [...new Set(events.map((e) => e.actor_id).filter(Boolean))] as string[];
  const people = ids.length ? (await sb.from("profiles").select("id, full_name, staff_id").in("id", ids)).data ?? [] : [];
  const v = (ver.data ?? { ok: false, first_bad_seq: null }) as { ok: boolean; first_bad_seq: number | null };
  const qr = tok.data ? await QRCode.toDataURL(`${window.location.origin}/verify/${tok.data}`, { margin: 1, width: 240 }) : null;
  return {
    row, events, handoffs, ok: v.ok, firstBad: v.first_bad_seq, qr,
    patient: (pat.data as Data["patient"]) ?? null,
    names: Object.fromEntries((people as { id: string; full_name: string; staff_id: string | null }[]).map((p) => [p.id, p.staff_id ? `${p.full_name}, ${p.staff_id}` : p.full_name])),
  };
}

// Printable proof of one sample's journey: every entry with its times, both sides of each handoff,
// and the chain fingerprint. Tamper evident, not tamper proof.
export default function AuditReport({ id }: { id: string }) {
  const [d, setD] = useState<Data | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    load(id).then(setD, (e: unknown) => setError(e instanceof Error ? e.message : "Could not load the report."));
  }, [id]);
  if (error) return <ErrorState message={error} />;
  if (!d) return <Loading label="Preparing the audit report" />;
  const head = d.events.at(-1)?.hash ?? "";
  const legs: [string, string][] = [["centre_to_courier", "Centre to courier"], ["courier_to_lab", "Courier to lab"]];
  return (
    <div className="roomy mx-auto max-w-3xl">
      <div className="no-print mb-4 flex justify-end">
        <Button onClick={() => window.print()}>Print report</Button>
      </div>
      <article className="audit-report rounded-2xl bg-white p-6 text-black sm:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b border-black/20 pb-4">
          <div>
            <p className="text-xs font-semibold uppercase">VeriTrail audit report</p>
            <h1 className="font-mono text-3xl font-bold">{d.row.code}</h1>
            <p className="mt-1">{d.patient?.name ? `${d.patient.name}, ${d.patient.code}` : `Patient ${d.patient?.code ?? d.row.patient_code}`}</p>
            <p className="text-sm">{d.row.test_type} · {d.row.origin_name} to {d.row.lab_name} · Status {d.row.status_label}</p>
            <p className="text-sm">Printed {when(new Date().toISOString())}</p>
          </div>
          {d.qr ? (
            <figure className="text-center">
              <img src={d.qr} alt="QR code for the public proof page" className="h-28 w-28" />
              <figcaption className="text-xs">Scan to check this record</figcaption>
            </figure>
          ) : null}
        </header>
        <section className="mt-4">
          <h2 className="font-semibold">Proof chain</h2>
          <p className={d.ok ? "text-green-800" : "text-red-800"}>
            {d.ok ? `Intact: all ${d.events.length} entries link to the one before.` : `Broken from entry ${d.firstBad}: that entry and every later one no longer link up.`}
          </p>
          <p className="break-all font-mono text-xs">Fingerprint {head}</p>
        </section>
        <section className="mt-4">
          <h2 className="font-semibold">Handoffs</h2>
          <ul className="text-sm">
            {legs.map(([k, label]) => {
              const h = d.handoffs.find((x) => x.leg === k);
              return <li key={k}>{label}: {h?.confirmed ? `confirmed by both sides${h.confirmed_at ? `, ${when(h.confirmed_at)}` : ""}` : h ? "waiting for the other side" : "not started"}</li>;
            })}
          </ul>
        </section>
        <section className="mt-4">
          <h2 className="font-semibold">Every entry</h2>
          <table className="mt-2 w-full text-left text-xs">
            <thead>
              <tr className="border-b border-black/30">
                <th className="py-1 pr-2">No.</th><th className="pr-2">Step</th><th className="pr-2">By</th><th className="pr-2">Device time</th><th className="pr-2">Server time</th><th>Hash</th>
              </tr>
            </thead>
            <tbody>
              {d.events.map((e) => (
                <tr key={e.id} className={`border-b border-black/10 align-top ${d.firstBad != null && e.seq >= d.firstBad ? "bg-red-100" : ""}`}>
                  <td className="py-1 pr-2">{e.seq}</td>
                  <td className="pr-2">{EVENT_LABEL[e.event_type] ?? e.event_type}</td>
                  <td className="pr-2">{e.actor_id ? d.names[e.actor_id] ?? e.actor_role : "System"}</td>
                  <td className="pr-2">{when(e.device_time)}</td>
                  <td className="pr-2">{when(e.server_time)}</td>
                  <td className="font-mono">{e.hash.slice(0, 12)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <p className="mt-4 text-xs">
          Records are append only. Every custody entry is chained to the one before it, so any edit to history is detectable. Tamper evident, not tamper proof.
        </p>
      </article>
    </div>
  );
}
