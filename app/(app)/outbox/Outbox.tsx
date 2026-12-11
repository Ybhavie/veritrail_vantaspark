"use client";

import { ErrorState, Loading } from "@/components/ui/States";
import { useLive } from "@/lib/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import { clock, timeAgo } from "@/lib/types";

type Msg = { id: number; at: string; specimen: string; patient: string; body: string; to: string };

async function load() {
  const { data, error } = await supabaseBrowser().rpc("list_outbox", { p_limit: 100 });
  if (error) throw new Error(error.message);
  return (data as Msg[] | null) ?? [];
}

export default function Outbox() {
  const { data, error, loading, reload } = useLive(load, ["recollections"]);
  if (loading && !data) return <Loading label="Loading the outbox" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;
  return (
    <div className="roomy mx-auto max-w-3xl">
      <p className="label-mono text-soft">Supervisor</p>
      <h1 className="mt-2 font-display text-3xl font-bold">Outbox</h1>
      <p role="note" className="mt-3 rounded-2xl border border-amber/40 bg-amber/10 p-4 text-sm text-amber">
        Simulated messages. Nothing is sent for real. Phone numbers stay on the server; only the last two digits show here.
      </p>
      <section className="chamfer glass mt-5 rounded-[24px] p-4 sm:p-6">
        {data.length === 0 ? <p className="text-soft">No messages yet. A message is written when a lab rejects a sample.</p> : (
          <ul className="divide-y divide-white/10">
            {data.map((m) => (
              <li key={m.id} className="py-4">
                <p className="text-sm text-soft">To patient {m.patient}, {m.to} · {clock(m.at)} ({timeAgo(m.at)}) · Simulated</p>
                <p className="mt-1">{m.body}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
