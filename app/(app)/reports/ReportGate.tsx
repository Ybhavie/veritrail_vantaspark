"use client";

import Link from "next/link";
import { useState } from "react";
import ResultBanner from "@/components/app/ResultBanner";
import { StatusIcon } from "@/components/ui/Pill";
import { ErrorState, Loading } from "@/components/ui/States";
import { useAction } from "@/lib/actions";
import { must, useLive } from "@/lib/live";
import { LIVE_TABLES } from "@/lib/queries";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { SpecimenRow } from "@/lib/types";

type Check = { key: string; label: string; ok: boolean; detail: string };
type Gate = { ok: boolean; reasons: string[]; checks: Check[] };
type Report = { specimen_id: string; status: string; reason: string | null };

async function load() {
  const sb = supabaseBrowser();
  const [rows, reports] = await Promise.all([
    must<SpecimenRow[]>(sb.from("specimen_board").select("*").eq("stage", "tested").order("updated_at", { ascending: false })),
    must<Report[]>(sb.from("reports").select("specimen_id, status, reason")),
  ]);
  const gates = await Promise.all(rows.map((r) => sb.rpc("report_gate", { p_specimen: r.id })));
  return {
    items: rows.map((row, i) => ({
      row,
      gate: (gates[i].data as Gate | null) ?? null,
      held: reports.find((r) => r.specimen_id === row.id && r.status === "blocked") ?? null,
    })),
  };
}

function Item({ row, gate, held, onDone }: { row: SpecimenRow; gate: Gate | null; held: Report | null; onDone: () => void }) {
  const [blocking, setBlocking] = useState(false);
  const [reason, setReason] = useState("");
  const authorise = useAction("authorise_report");
  const block = useAction("block_report");
  const failing = (gate?.checks ?? []).filter((c) => !c.ok);
  const ready = !!gate?.ok;
  const busy = authorise.busy || block.busy;
  const outcome = authorise.outcome ?? block.outcome;

  async function doAuthorise() {
    const res = await authorise.run({ p_specimen: row.id, p_expected_version: row.version });
    if (res.ok) onDone();
  }
  async function doBlock() {
    const res = await block.run({ p_specimen: row.id, p_reason: reason.trim(), p_expected_version: row.version });
    if (res.ok) {
      setBlocking(false);
      setReason("");
      onDone();
    }
  }

  return (
    <li className="chamfer glass flex flex-col rounded-[24px] p-5 sm:p-6">
      <div className="flex items-start justify-between gap-3">
        <Link href={`/specimens/${row.id}`} className="font-display text-2xl font-bold underline-offset-4 hover:underline">
          {row.code}
        </Link>
        <span
          className={`label-mono rounded-full px-2.5 py-0.5 text-xs ${
            ready ? "bg-mint/15 text-mint" : "bg-[#8e1450] text-[#ffc2dd]"
          }`}
        >
          {ready ? "Ready to authorise" : "Report blocked"}
        </span>
      </div>
      <p className="mt-2 text-soft">
        {row.test_type} · {row.origin_name} · {row.lab_name}
      </p>
      <ul className="mt-4 grid gap-2">
        {(gate?.checks ?? []).map((c) => (
          <li key={c.key} className="flex items-start gap-2 text-sm">
            <span className="mt-0.5">
              <StatusIcon tone={c.ok ? "verified" : "problem"} />
            </span>
            <span className="sr-only">{c.ok ? "Passed:" : "Failed:"}</span>
            <span>
              <span className={c.ok ? "" : "text-rose"}>{c.label}</span>
              {!c.ok && c.detail ? <span className="block text-soft">{c.detail}</span> : null}
            </span>
          </li>
        ))}
      </ul>
      {held ? (
        <p className="mt-4 rounded-[16px] border border-amber/40 bg-navy/70 p-3 text-sm">
          <span className="label-mono block text-xs text-amber">On hold</span>
          {held.reason}
        </p>
      ) : null}
      <div className="mt-auto pt-5">
        {blocking ? (
          <div className="grid gap-2">
            <label htmlFor={`why-${row.id}`} className="label-mono text-xs text-soft">
              Why hold this report
            </label>
            <textarea id={`why-${row.id}`} value={reason} onChange={(e) => setReason(e.target.value)} rows={2} className="rounded-[14px] border border-white/15 bg-navy p-3 text-white" />
            <div className="flex gap-2">
              <button type="button" onClick={doBlock} disabled={busy || reason.trim().length < 5} className="min-h-12 flex-1 rounded-full border border-rose/60 font-semibold text-rose disabled:opacity-70">
                {block.busy ? "Saving" : "Hold report"}
              </button>
              <button type="button" onClick={() => setBlocking(false)} className="min-h-12 rounded-full border border-white/15 px-5 text-soft">
                Cancel
              </button>
            </div>
            {reason.trim().length < 5 ? <p className="text-sm text-soft">Write a reason of at least 5 characters to hold the report.</p> : null}
          </div>
        ) : (
          <div className="flex gap-2">
            <button type="button" onClick={doAuthorise} disabled={busy || !ready} title={ready ? undefined : failing.map((c) => c.label).join(", ")} className="bg-accent min-h-12 flex-1 rounded-full font-semibold text-white disabled:opacity-70">
              {authorise.busy ? "Saving" : "Authorise report"}
            </button>
            {!held ? (
              <button type="button" onClick={() => setBlocking(true)} disabled={busy} className="min-h-12 rounded-full border border-white/15 px-5 text-soft">
                Hold
              </button>
            ) : null}
          </div>
        )}
        {!blocking && !ready && failing.length ? <p className="mt-2 text-sm text-soft">Authorise is off until these pass: {failing.map((c) => c.label).join(", ")}.</p> : null}
        <div className="mt-3">
          <ResultBanner outcome={outcome} onClose={() => (authorise.outcome ? authorise.clear() : block.clear())} />
        </div>
      </div>
    </li>
  );
}

export default function ReportGate() {
  const { data, error, loading, reload } = useLive(load, [...LIVE_TABLES, "reports", "custody_events"]);

  if (loading && !data) return <Loading label="Checking reports" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const ready = data.items.filter((i) => i.gate?.ok).length;

  return (
    <div>
      <header className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="label-mono text-pink">Report gate</p>
          <h1 className="mt-2 font-display text-4xl font-bold">Results waiting to be released</h1>
          <p className="mt-2 max-w-2xl text-soft">A report is released only when every handoff is confirmed by both sides, the lab accepted the sample, and the record has not been changed.</p>
        </div>
        <span className="label-mono self-start rounded-full bg-mint/15 px-3 py-0.5 text-xs text-mint sm:self-end">
          {ready} of {data.items.length} ready
        </span>
      </header>
      {data.items.length === 0 ? (
        <p className="mt-6 text-soft">No results are waiting. Tested samples show up here before release.</p>
      ) : (
        <ul className="mt-6 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
          {data.items.map((i) => (
            <Item key={i.row.id} row={i.row} gate={i.gate} held={i.held} onDone={reload} />
          ))}
        </ul>
      )}
    </div>
  );
}
