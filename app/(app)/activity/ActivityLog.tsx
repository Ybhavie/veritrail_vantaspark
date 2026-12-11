"use client";

import Link from "next/link";
import { useState } from "react";
import { StatusIcon } from "@/components/ui/Pill";
import { ErrorState, Loading } from "@/components/ui/States";
import { must, useLive } from "@/lib/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import { clock, EVENT_LABEL, timeAgo, type EventRow } from "@/lib/types";

type Filter = "all" | "nurse" | "courier" | "lab" | "supervisor" | "problems" | "refused";
const FILTERS: { key: Filter; label: string }[] = [
  { key: "all", label: "All" },
  { key: "nurse", label: "Nurse" },
  { key: "courier", label: "Courier" },
  { key: "lab", label: "Lab" },
  { key: "supervisor", label: "Supervisor" },
  { key: "problems", label: "Problems" },
  { key: "refused", label: "Refused" },
];
type Refusal = { id: number; at: string; role: string; who: string; action: string; code: string; reason: string; specimen: string | null };
// Plain words for the action names the server reports.
const ACTION = (a: string) => a.replace(/_/g, " ");
const PROBLEM = new Set(["rejected", "report_blocked", "reassigned", "duplicate_linked", "recollection_requested"]);
const LIMIT = 100;

async function load() {
  const sb = supabaseBrowser();
  const events = await must<EventRow[]>(sb.from("custody_events").select("*").order("server_time", { ascending: false }).limit(LIMIT));
  const ids = [...new Set(events.map((e) => e.specimen_id))];
  const specs = ids.length ? await must<{ id: string; code: string }[]>(sb.from("specimens").select("id, code").in("id", ids)) : [];
  // Refused attempts are kept apart from the custody record. Older databases without the log show none.
  const ref = await sb.rpc("recent_refusals", { p_limit: LIMIT });
  const refusals = (ref.error ? [] : (ref.data as Refusal[] | null) ?? []) as Refusal[];
  return { events, refusals, codes: Object.fromEntries(specs.map((s) => [s.id, s.code])) as Record<string, string> };
}

function detail(e: EventRow) {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  const bits: string[] = [];
  if (typeof p.temp_c === "number") bits.push(`${p.temp_c.toFixed(1)} C`);
  if (typeof p.reason_label === "string") bits.push(p.reason_label);
  else if (typeof p.reason === "string" && e.event_type !== "rejected") bits.push(p.reason);
  if (typeof p.new_code === "string") bits.push(`now ${p.new_code}`);
  // A duplicate always names the specimen it is linked to.
  if (e.event_type === "duplicate_linked") bits.push(typeof p.original === "string" ? `duplicate of ${p.original}` : "original not recorded");
  if (typeof p.note === "string" && p.note) bits.push(p.note);
  return bits.join(" · ");
}

export default function ActivityLog() {
  const [filter, setFilter] = useState<Filter>("all");
  const { data, error, loading, reload } = useLive(load, ["custody_events"]);

  if (loading && !data) return <Loading label="Loading activity" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const rows = data.events.filter((e) =>
    filter === "all" ? true : filter === "problems" ? PROBLEM.has(e.event_type) : e.actor_role === filter
  );

  return (
    <div className="mx-auto max-w-4xl">
      <p className="label-mono text-pink">Live activity</p>
      <h1 className="mt-2 font-display text-4xl font-bold">Activity log</h1>
      <p className="mt-2 text-soft">Every step recorded by every role, newest first. New entries appear as they happen.</p>

      <div className="mt-6 flex flex-wrap gap-2">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setFilter(f.key)}
            aria-pressed={filter === f.key}
            className={`min-h-11 rounded-full border px-4 text-sm ${filter === f.key ? "border-white/20 bg-white/15 text-white" : "border-white/10 bg-navy/60 text-soft"}`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {filter === "refused" ? (
        <section className="chamfer glass mt-5 rounded-[24px] p-4 sm:p-6">
          <p className="label-mono text-xs text-soft">Refused attempts, newest first ({data.refusals.length})</p>
          {data.refusals.length === 0 ? (
            <p className="mt-4 text-soft">No refused attempts yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-white/10">
              {data.refusals.map((r) => (
                <li key={r.id} className="flex items-start gap-3 py-3">
                  <span className="mt-1">
                    <StatusIcon tone="problem" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p>
                      <span className="font-semibold">{r.specimen ?? "No specimen"}</span>{" "}
                      <span className="text-rose">Refused: {ACTION(r.action)}</span>
                    </p>
                    <p className="text-sm text-soft">
                      {r.who} <span className="capitalize">({r.role})</span> · {r.reason}
                    </p>
                  </div>
                  <span className="shrink-0 text-right text-sm text-soft">
                    <span className="block">{clock(r.at)}</span>
                    <span className="block text-xs text-faint">{timeAgo(r.at)}</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
      <section className="chamfer glass mt-5 rounded-[24px] p-4 sm:p-6">
        <p className="label-mono text-xs text-soft">
          Showing {rows.length} of the latest {data.events.length} entries
        </p>
        {rows.length === 0 ? (
          <p className="mt-4 text-soft">Nothing matches this filter yet.</p>
        ) : (
          <ul className="mt-4 divide-y divide-white/10">
            {rows.map((e) => {
              const bad = PROBLEM.has(e.event_type);
              const more = detail(e);
              const late = new Date(e.server_time).getTime() - new Date(e.device_time).getTime() >= 120_000;
              return (
                <li key={e.id} className="flex items-start gap-3 py-3">
                  <span className="mt-1">
                    <StatusIcon tone={bad ? "problem" : "verified"} />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p>
                      <Link href={`/specimens/${e.specimen_id}`} className="font-semibold underline-offset-4 hover:underline">
                        {data.codes[e.specimen_id] ?? "Specimen"}
                      </Link>{" "}
                      <span className={bad ? "text-rose" : ""}>{EVENT_LABEL[e.event_type] ?? e.event_type}</span>
                    </p>
                    <p className="text-sm text-soft">
                      <span className="capitalize">{e.actor_role}</span>
                      {more ? ` · ${more}` : ""}
                      {late ? " · synced later" : ""}
                    </p>
                  </div>
                  <span className="shrink-0 text-right text-sm text-soft">
                    <span className="block">{clock(e.device_time)}</span>
                    <span className="block text-xs text-faint">{timeAgo(e.device_time)}</span>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
      )}
    </div>
  );
}
