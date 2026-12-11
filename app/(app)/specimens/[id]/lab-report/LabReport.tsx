"use client";

import Link from "next/link";
import QRCode from "qrcode";
import { useEffect, useState } from "react";
import { useProfile } from "@/components/app/ProfileContext";
import { Button, buttonClass } from "@/components/ui/Button";
import { ErrorState, Loading } from "@/components/ui/States";
import { must } from "@/lib/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { EventRow, SpecimenRow } from "@/lib/types";

type Values = Record<string, { value: string; unit: string }>;
type Data = {
  row: SpecimenRow; lab: { name: string; town: string } | null; patient: { name?: string | null; code?: string; age?: number | null; sex?: string | null } | null;
  received: string | null; values: Values | null; acceptedBy: string | null; authorisedBy: string | null; authorisedAt: string | null;
  fingerprint: string; qr: string | null;
};
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }) : "Not recorded");

async function load(id: string): Promise<Data | null> {
  const sb = supabaseBrowser();
  const row = await must<SpecimenRow | null>(sb.from("specimen_board").select("*").eq("id", id).maybeSingle());
  if (!row) return null;
  const [events, lab, pat, tok] = await Promise.all([
    must<EventRow[]>(sb.from("custody_events").select("*").eq("specimen_id", id).order("seq")),
    sb.from("facilities").select("name, town").eq("id", row.lab_id).maybeSingle(),
    sb.rpc("specimen_patient", { p_specimen: id }),
    sb.rpc("specimen_verify_token", { p_specimen: id }),
  ]);
  const last = (t: string) => [...events].reverse().find((e) => e.event_type === t);
  const acc = last("accepted"), auth = last("report_authorised"), res = last("result_recorded");
  const ids = [acc?.actor_id, auth?.actor_id].filter(Boolean) as string[];
  const people = ids.length ? ((await sb.from("profiles").select("id, full_name, staff_id").in("id", ids)).data ?? []) as { id: string; full_name: string; staff_id: string | null }[] : [];
  const who = (uid?: string | null) => { const p = people.find((x) => x.id === uid); return p ? (p.staff_id ? `${p.full_name}, ${p.staff_id}` : p.full_name) : null; };
  return {
    row, lab: (lab.data as Data["lab"]) ?? null, patient: (pat.data as Data["patient"]) ?? null,
    received: last("received")?.device_time ?? null,
    values: ((res?.payload as { values?: Values } | undefined)?.values) ?? null,
    acceptedBy: who(acc?.actor_id), authorisedBy: who(auth?.actor_id), authorisedAt: auth?.server_time ?? null,
    fingerprint: events.at(-1)?.hash ?? "",
    qr: tok.data ? await QRCode.toDataURL(`${window.location.origin}/verify/${tok.data}`, { margin: 1, width: 220 }) : null,
  };
}

// The report in the shape a lab sends it. Only for authorised reports.
export default function LabReport({ id }: { id: string }) {
  const me = useProfile();
  const [d, setD] = useState<Data | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const refused = me.role === "courier";
  useEffect(() => {
    if (refused) return;
    load(id).then(setD, (e: unknown) => setError(e instanceof Error ? e.message : "Could not load the report."));
  }, [id, refused]);

  if (refused) return <p role="alert" className="glass mx-auto mt-6 max-w-xl rounded-2xl p-5">Couriers cannot open lab reports.</p>;
  if (error) return <ErrorState message={error} />;
  if (d === undefined) return <Loading label="Preparing the lab report" />;
  if (d === null) return <p role="alert" className="glass mx-auto mt-6 max-w-xl rounded-2xl p-5">This sample does not exist, or your role cannot see it.</p>;
  if (me.role === "nurse" && d.row.origin_id !== me.facility_id) {
    return <p role="alert" className="glass mx-auto mt-6 max-w-xl rounded-2xl p-5">Only the centre that collected this sample can open its lab report.</p>;
  }
  if (d.row.stage !== "authorised") {
    return (
      <div className="glass mx-auto mt-6 max-w-xl rounded-2xl p-5">
        <p>The report for {d.row.code} is not authorised yet.</p>
        <Link href={`/specimens/${id}`} className={buttonClass("glass", "mt-4")}>Back to the journey</Link>
      </div>
    );
  }
  const p = d.patient;
  const rows: [string, string][] = [
    ["Collection centre", d.row.origin_name], ["Specimen code", d.row.code],
    ["Patient", p?.name ? `${p.name}, ${p.code ?? d.row.patient_code}` : p?.code ?? d.row.patient_code],
    ["Age and sex", [p?.age != null ? `${p.age} years` : null, p?.sex].filter(Boolean).join(", ") || "Not shown"],
    ["Test", d.row.test_type], ["Collected", when(d.row.collected_at)], ["Received at lab", when(d.received)],
  ];
  return (
    <div className="roomy mx-auto max-w-3xl">
      <div className="no-print mb-4 flex flex-wrap justify-end gap-2">
        <Link href={`/specimens/${id}`} className={buttonClass("glass")}>Back to the journey</Link>
        <Button onClick={() => window.print()}>Print or save as PDF</Button>
      </div>
      <article className="audit-report rounded-2xl bg-white p-6 text-black sm:p-8">
        <header className="flex flex-wrap items-start justify-between gap-4 border-b-2 border-black pb-4">
          <div>
            <p className="text-xl font-bold">{d.lab?.name ?? d.row.lab_name}</p>
            <p className="text-sm">{d.lab?.town ?? ""}</p>
            <h1 className="mt-3 text-2xl font-bold uppercase tracking-wide">Laboratory report</h1>
          </div>
          {d.qr ? (
            <figure className="text-center">
              <img src={d.qr} alt="QR code for the public proof page" className="h-24 w-24" />
              <figcaption className="text-xs">Scan to check this record</figcaption>
            </figure>
          ) : null}
        </header>
        <dl className="mt-4 grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {rows.map(([k, v]) => (
            <div key={k} className="flex justify-between gap-3 border-b border-black/10 py-1">
              <dt className="font-semibold">{k}</dt><dd className="text-right">{v}</dd>
            </div>
          ))}
        </dl>
        <h2 className="mt-6 font-bold">Results</h2>
        <table className="mt-2 w-full text-left text-sm">
          <thead><tr className="border-b-2 border-black"><th className="py-1">Parameter</th><th>Value</th><th>Unit</th></tr></thead>
          <tbody>
            {d.values ? Object.entries(d.values).map(([k, v]) => (
              <tr key={k} className="border-b border-black/10"><td className="py-1">{k}</td><td className="font-semibold">{v.value}</td><td>{v.unit}</td></tr>
            )) : <tr><td colSpan={3} className="py-2">Result values are not in the record for this sample.</td></tr>}
          </tbody>
        </table>
        <dl className="mt-6 grid gap-1 text-sm">
          <div><dt className="inline font-semibold">Accepted by: </dt><dd className="inline">{d.acceptedBy ?? "Not recorded"}</dd></div>
          <div><dt className="inline font-semibold">Authorised by: </dt><dd className="inline">{d.authorisedBy ?? "Not recorded"}{d.authorisedAt ? `, ${when(d.authorisedAt)}` : ""}</dd></div>
          <div><dt className="inline font-semibold">Report status: </dt><dd className="inline">Authorised</dd></div>
        </dl>
        <p className="mt-4 break-all font-mono text-xs">Chain fingerprint {d.fingerprint}</p>
        <p className="mt-2 text-xs">Tamper evident, not tamper proof. Every custody entry is chained to the one before it.</p>
      </article>
    </div>
  );
}
