"use client";

import Link from "next/link";
import { useState } from "react";
import { buttonClass } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { ErrorState, Loading } from "@/components/ui/States";
import { must, useLive } from "@/lib/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { SpecimenRow } from "@/lib/types";

async function load() {
  const sb = supabaseBrowser();
  const [rows, exc, cour] = await Promise.all([
    must<SpecimenRow[]>(sb.from("specimen_board").select("*").order("code")),
    sb.from("exceptions").select("id", { count: "exact", head: true }).eq("status", "open"),
    sb.rpc("list_couriers"),
  ]);
  const couriers = Object.fromEntries((((cour.data as { id: string; name: string }[] | null) ?? [])).map((c) => [c.id, c.name]));
  return { rows, open: exc.count ?? 0, couriers };
}

const ALL = "All";

// Filters by centre, lab, courier and status, with a count beside every option.
export default function SpecimenFilters() {
  const { data, error, loading, reload } = useLive(load, ["specimens", "exceptions"]);
  const [centre, setCentre] = useState(ALL);
  const [lab, setLab] = useState(ALL);
  const [courier, setCourier] = useState(ALL);
  const [status, setStatus] = useState(ALL);
  if (loading && !data) return <Loading label="Loading specimens" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const courierOf = (r: SpecimenRow) => (r.courier_id ? data.couriers[r.courier_id] ?? "Unknown courier" : "No courier yet");
  const pass = (r: SpecimenRow, skip?: string) =>
    (skip === "centre" || centre === ALL || r.origin_name === centre) &&
    (skip === "lab" || lab === ALL || r.lab_name === lab) &&
    (skip === "courier" || courier === ALL || courierOf(r) === courier) &&
    (skip === "status" || status === ALL || r.status_label === status);
  const options = (field: string, get: (r: SpecimenRow) => string) => {
    const counts = new Map<string, number>();
    for (const r of data.rows) if (pass(r, field)) counts.set(get(r), (counts.get(get(r)) ?? 0) + 1);
    return [...counts.entries()].sort();
  };
  const shown = data.rows.filter((r) => pass(r));
  const filters: [string, string, (v: string) => void, (r: SpecimenRow) => string][] = [
    ["centre", centre, setCentre, (r) => r.origin_name],
    ["lab", lab, setLab, (r) => r.lab_name],
    ["courier", courier, setCourier, courierOf],
    ["status", status, setStatus, (r) => r.status_label],
  ];
  return (
    <section className="roomy">
      <div className="chamfer glass rounded-[24px] p-4 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="font-display text-xl font-semibold">All specimens</h2>
          <Link href="/exceptions" className={buttonClass("glass")}>Exceptions: {data.open} open</Link>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {filters.map(([field, value, set, get]) => (
            <div key={field}>
              <label htmlFor={`f-${field}`} className="text-sm capitalize text-soft">{field}</label>
              <select id={`f-${field}`} value={value} onChange={(e) => set(e.target.value)} className={inputClass}>
                <option value={ALL} className="bg-navy">All ({data.rows.filter((r) => pass(r, field)).length})</option>
                {options(field, get).map(([v, n]) => <option key={v} value={v} className="bg-navy">{v} ({n})</option>)}
              </select>
            </div>
          ))}
        </div>
        <p className="mt-4 text-sm text-soft">Showing {shown.length} of {data.rows.length}</p>
        <ul className="mt-2 divide-y divide-white/10">
          {shown.slice(0, 60).map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
              <Link href={`/specimens/${r.id}`} className="inline-flex min-h-11 items-center font-mono font-semibold underline-offset-4 hover:underline">{r.code}</Link>
              <span className="text-soft">{r.test_type} · {r.origin_name} to {r.lab_name} · {courierOf(r)}</span>
              <span className="flex items-center gap-3">
                {r.stage === "authorised" ? <Link href={`/specimens/${r.id}/lab-report`} className="inline-flex min-h-11 items-center underline underline-offset-4">View report</Link> : null}
                <span className={r.status_label === "Problem" ? "text-rose" : r.status_label === "Verified" ? "text-mint" : "text-amber"}>{r.status_label}</span>
              </span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
