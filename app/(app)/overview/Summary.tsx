"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import CountUp from "@/components/ui/CountUp";
import { Empty, ErrorState, Loading } from "@/components/ui/States";
import { must, useLive } from "@/lib/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import { clock, EVENT_LABEL, type EventRow, type SpecimenRow } from "@/lib/types";

type Board = Pick<SpecimenRow, "id" | "code" | "version" | "patient_code" | "stage" | "status_label" | "courier_id" | "origin_name" | "lab_name" | "collected_at" | "link_kind">;
type Event = Pick<EventRow, "id" | "specimen_id" | "event_type" | "actor_id" | "actor_role" | "server_time">;
type Person = { id: string; full_name: string };

const OUTBOX_LIMIT = 200;
const linkClass = "inline-flex min-h-11 items-center text-sm underline underline-offset-4";

// Type shown here, the alert kinds it covers, and the filter name on the Exceptions page.
const ALERTS: { label: string; kinds: string[]; filter: string }[] = [
  { label: "Temperature", kinds: ["temperature"], filter: "Temperature" },
  { label: "Delay", kinds: ["delayed_transit", "unconfirmed_handoff"], filter: "Delay" },
  { label: "Late sample", kinds: ["late_sample"], filter: "Delay" },
  { label: "Same day", kinds: ["same_day"], filter: "Delay" },
  { label: "Duplicate", kinds: ["duplicate"], filter: "Duplicate" },
  { label: "Missing tube", kinds: ["missing_tube"], filter: "Missing tube" },
];
const NAMED = new Set(ALERTS.flatMap((a) => a.kinds));

async function load() {
  const sb = supabaseBrowser();
  const [rows, alerts, conflicts, recollections, trips, bundles, outbox, events] = await Promise.all([
    must<Board[]>(sb.from("specimen_board").select("id, code, version, patient_code, stage, status_label, courier_id, origin_name, lab_name, collected_at, link_kind")),
    must<{ kind: string }[]>(sb.from("exceptions").select("kind").eq("status", "open")),
    must<{ id: string }[]>(sb.from("conflicts").select("id").eq("status", "open")),
    must<{ id: string }[]>(sb.from("recollections").select("id").eq("status", "open")),
    must<{ courier_id: string | null }[]>(sb.from("trips").select("courier_id").eq("status", "active")),
    must<{ status: string }[]>(sb.rpc("my_bundles")),
    must<unknown[]>(sb.rpc("list_outbox", { p_limit: OUTBOX_LIMIT })),
    must<Event[]>(sb.from("custody_events").select("id, specimen_id, event_type, actor_id, actor_role, server_time").order("server_time", { ascending: false }).limit(8)),
  ]);
  const ids = [...new Set(events.map((e) => e.actor_id).filter(Boolean))] as string[];
  const people = ids.length ? await must<Person[]>(sb.from("profiles").select("id, full_name").in("id", ids)) : [];
  return {
    rows, alerts, conflicts: conflicts.length, recollections: recollections.length, trips, bundles, messages: outbox.length, events,
    names: Object.fromEntries(people.map((p) => [p.id, p.full_name])) as Record<string, string>, at: Date.now(),
  };
}

// Runs the real chain check for every sample, a few at a time. A result is kept until that sample changes.
function useChainHealth(rows: Board[] | undefined) {
  const [seen, setSeen] = useState<Record<string, boolean>>({});
  const [failed, setFailed] = useState(0);
  const want = (rows ?? []).map((r) => `${r.id}:${r.version}`).join(",");
  useEffect(() => {
    if (!want) return;
    let stop = false;
    const todo = want.split(",").filter((k) => !(k in seen));
    const sb = supabaseBrowser();
    setFailed(0);
    async function worker() {
      while (!stop) {
        const key = todo.shift();
        if (!key) return;
        const { data, error } = await sb.rpc("verify_journey", { p_specimen: key.split(":")[0] });
        if (stop) return;
        const ok = (data as { ok?: boolean } | null)?.ok;
        if (error || typeof ok !== "boolean") setFailed((n) => n + 1);
        else setSeen((s) => ({ ...s, [key]: ok }));
      }
    }
    for (let i = 0; i < 6; i++) void worker();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [want]);
  const results = want ? want.split(",").filter((k) => k in seen).map((k) => seen[k]) : [];
  return { checked: results.length, intact: results.filter(Boolean).length, failed };
}

function Updated({ at }: { at: number }) {
  const [now, setNow] = useState(at);
  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [at]);
  const s = Math.max(0, Math.floor((now - at) / 1000));
  return <p className="text-sm text-soft tabular-nums">{s < 5 ? "Updated just now" : s < 60 ? `Updated ${s} s ago` : `Updated ${Math.floor(s / 60)} min ago`}</p>;
}

function Tile({ i, title, span, problem, children }: { i: number; title: string; span: string; problem?: boolean; children: ReactNode }) {
  return (
    <li className={`card-in min-w-0 ${span}`} style={{ animationDelay: `${i * 80}ms` }}>
      <section aria-label={title} className={`glass h-full rounded-3xl p-5 transition-transform duration-300 hover:-translate-y-1 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${problem ? "chip-pulse" : ""}`}>
        <h2 className="font-display text-base font-semibold">{title}</h2>
        {children}
      </section>
    </li>
  );
}

function Ring({ parts, label, children }: { parts: { pct: number; color: string }[]; label: string; children: ReactNode }) {
  let start = 0;
  return (
    <div className="relative mx-auto aspect-square w-full max-w-44">
      <svg viewBox="0 0 120 120" role="img" aria-label={label} className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r="50" fill="none" stroke="rgb(255 255 255 / 0.1)" strokeWidth="12" />
        {parts.map((p) => {
          const offset = -start;
          start += p.pct;
          return p.pct > 0 ? (
            <circle key={p.color} className="ring-draw" cx="60" cy="60" r="50" fill="none" stroke={p.color} strokeWidth="12" pathLength={100}
              strokeDasharray={`${p.pct} 100`} strokeDashoffset={offset} />
          ) : null;
        })}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children}</div>
    </div>
  );
}

function Bar({ value, max, color }: { value: number; max: number; color: string }) {
  return (
    <span className="block h-2 w-full overflow-hidden rounded-full bg-white/10">
      <span className={`bar-grow block h-full rounded-full ${color}`} style={{ width: `${max ? (value / max) * 100 : 0}%` }} />
    </span>
  );
}

function Stats({ items }: { items: [string, number, string?][] }) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
      {items.map(([k, v, suffix]) => (
        <div key={k} className="flex flex-col-reverse justify-end">
          <dt className="text-sm text-soft">{k}</dt>
          <dd className="font-display text-3xl font-bold"><CountUp value={v} ms={1400} />{suffix}</dd>
        </div>
      ))}
    </dl>
  );
}

function Places({ title, names }: { title: string; names: string[] }) {
  const tally = new Map<string, number>();
  names.forEach((n) => tally.set(n, (tally.get(n) ?? 0) + 1));
  const ranked = [...tally].sort((a, b) => b[1] - a[1]);
  const top = ranked.slice(0, 5);
  return (
    <div className="min-w-0">
      <h3 className="text-sm text-soft">{title}</h3>
      <ol className="mt-2 space-y-2">
        {top.map(([n, c]) => (
          <li key={n} className="text-sm">
            <span className="mb-1 flex justify-between gap-2"><span className="min-w-0">{n}</span><span className="tabular-nums">{c}</span></span>
            <Bar value={c} max={top[0][1]} color="bg-iris" />
          </li>
        ))}
      </ol>
      {ranked.length > top.length ? <p className="mt-2 text-sm text-soft">And {ranked.length - top.length} more</p> : null}
    </div>
  );
}

const HOUR = 3_600_000;
const IST_SHIFT = 5.5 * HOUR;
const MAX_BARS = 12;

// Groups samples by collection time. The step grows with the period, so there are never more than 12 bars.
function buckets(rows: Board[]) {
  const times = rows.map((r) => new Date(r.collected_at).getTime() + IST_SHIFT);
  const lo = Math.min(...times), hi = Math.max(...times);
  let step = HOUR;
  for (const h of [1, 2, 3, 6, 12, 24, 48, 168, 720, 2160, 8760]) {
    step = h * HOUR;
    if (Math.floor(hi / step) - Math.floor(lo / step) < MAX_BARS) break;
  }
  const first = Math.floor(lo / step);
  const out = Array.from({ length: Math.floor(hi / step) - first + 1 }, (_, i) => {
    const d = new Date((first + i) * step);
    return {
      day: d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }),
      time: step < 24 * HOUR ? d.toISOString().slice(11, 16) : "", n: 0, ok: 0,
    };
  });
  rows.forEach((r, i) => {
    const b = out[Math.floor(times[i] / step) - first];
    b.n += 1;
    if (r.status_label === "Verified") b.ok += 1;
  });
  return out;
}

// Bars: samples collected in each period. Line: how many of those same samples are Verified now. Both use one scale.
function Trend({ rows }: { rows: Board[] }) {
  const b = buckets(rows);
  const max = Math.max(...b.map((x) => x.n));
  const x = (i: number) => ((i + 0.5) / b.length) * 100;
  const y = (n: number) => 100 - (n / max) * 100;
  return (
    <div>
      <p className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-soft">
        <span className="inline-flex items-center gap-2"><span aria-hidden className="h-3 w-3 rounded-sm bg-iris" />Collected</span>
        <span className="inline-flex items-center gap-2"><span aria-hidden className="h-0.5 w-4 bg-mint" />Verified now</span>
      </p>
      <div aria-hidden className="relative mt-8 h-44 border-b border-white/20">
        <div className="absolute inset-0 flex">
          {b.map((v, i) => (
            <div key={i} className="flex h-full flex-1 items-end justify-center px-[12%] sm:px-2">
              <div className="relative w-full max-w-14" style={{ height: `${(v.n / max) * 100}%` }}>
                {v.n ? <span className="absolute inset-x-0 -top-6 text-center text-sm font-semibold tabular-nums">{v.n}</span> : null}
                <span className="column-grow block h-full rounded-t bg-iris" style={{ animationDelay: `${300 + i * 50}ms` }} />
              </div>
            </div>
          ))}
        </div>
        <div className="line-draw absolute inset-0">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="h-full w-full overflow-visible">
            <polyline points={b.map((v, i) => `${x(i)},${y(v.ok)}`).join(" ")} fill="none" stroke="var(--color-mint)" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
          </svg>
          {b.map((v, i) => (
            <span key={i} className="absolute h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-base bg-mint" style={{ left: `${x(i)}%`, top: `${y(v.ok)}%` }} />
          ))}
        </div>
      </div>
      <div aria-hidden className="mt-2 flex text-center text-xs text-soft">
        {b.map((v, i) => (
          <span key={i} className={`flex-1 ${b.length > 6 && i % 2 ? "invisible sm:visible" : ""}`}>
            {v.time ? <span className="block">{v.time}</span> : null}
            {!v.time || i === 0 || b[i - 1].day !== v.day ? <span className="block whitespace-nowrap">{v.day}</span> : null}
          </span>
        ))}
      </div>
      <ul className="sr-only">
        {b.map((v, i) => <li key={i}>{`${v.day} ${v.time}: ${v.n} collected, ${v.ok} verified now`}</li>)}
      </ul>
    </div>
  );
}

export default function Summary() {
  const { data, error, loading, reload } = useLive(load, ["specimens", "custody_events", "exceptions", "conflicts", "recollections", "trips"]);
  const chain = useChainHealth(data?.rows);
  // Bundles and messages have no live feed, so the page also refreshes on a timer.
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void reload(); }, 15_000);
    return () => clearInterval(t);
  }, [reload]);

  if (loading && !data) return <Loading label="Loading the summary" />;
  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const { rows } = data;
  const total = rows.length;
  const count = (f: (r: Board) => boolean) => rows.filter(f).length;
  const split = [
    { label: "Verified", n: count((r) => r.status_label === "Verified"), color: "var(--color-mint)" },
    { label: "Waiting", n: count((r) => r.status_label === "Waiting"), color: "var(--color-amber)" },
    { label: "Problem", n: count((r) => r.status_label === "Problem"), color: "var(--color-rose)" },
  ];
  const other = data.alerts.filter((a) => !NAMED.has(a.kind)).length;
  const bars = ALERTS.map((a) => ({ label: a.label, n: data.alerts.filter((x) => a.kinds.includes(x.kind)).length, href: `/exceptions?type=${encodeURIComponent(a.filter)}` }));
  if (other) bars.push({ label: "Other", n: other, href: "/exceptions" });
  const most = Math.max(...bars.map((b) => b.n));
  const moving = rows.filter((r) => r.stage === "in_transit");
  const couriers = new Set([...moving.map((r) => r.courier_id), ...data.trips.map((t) => t.courier_id)].filter(Boolean)).size;
  const broken = chain.checked - chain.intact;
  // Rounded down, so one broken chain can never read as 100 percent.
  const health = chain.checked ? Math.floor((chain.intact / chain.checked) * 100) : 0;
  const codes = Object.fromEntries(rows.map((r) => [r.id, r.code]));

  return (
    <div className="relative isolate">
      <div aria-hidden className="summary-glow"><span /><span /></div>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label-mono text-pink">Supervisor</p>
          <h1 className="mt-2 font-display text-3xl font-bold">Summary</h1>
        </div>
        <Updated at={data.at} />
      </header>
      {error ? <p role="alert" className="mt-3 text-sm text-amber">The last refresh failed. These are the numbers from the refresh before it.</p> : null}
      {total === 0 ? (
        <div className="mt-6"><Empty title="No samples yet">The summary fills in when a centre registers its first sample.</Empty></div>
      ) : (
        <ul className="mt-6 grid gap-4 pb-20 md:grid-cols-2 lg:grid-cols-12">
          <Tile i={0} title="Total samples" span="lg:col-span-4 lg:row-span-2">
            <div className="mt-4">
              <Ring label={split.map((s) => `${s.label} ${s.n}`).join(", ")} parts={split.map((s) => ({ pct: (s.n / total) * 100, color: s.color }))}>
                <span className="font-display text-5xl font-bold"><CountUp value={total} ms={1400} /></span>
                <span className="text-sm text-soft">samples</span>
              </Ring>
            </div>
            <ul className="mt-5 space-y-2">
              {split.map((s) => (
                <li key={s.label} className="flex items-center gap-2">
                  <span aria-hidden className="h-3 w-3 rounded-full" style={{ background: s.color }} />
                  <span className="flex-1">{s.label}</span>
                  <span className="font-semibold"><CountUp value={s.n} ms={1400} /></span>
                </li>
              ))}
            </ul>
          </Tile>

          <Tile i={1} title="Open alerts by type" span="lg:col-span-5 lg:row-span-2" problem={data.alerts.length > 0}>
            <p className="mt-1 text-sm text-soft">{data.alerts.length} open</p>
            <ul className="mt-2">
              {bars.map((b) => (
                <li key={b.label}>
                  <Link href={b.href} className="grid min-h-11 grid-cols-[6.5rem_1fr_2.5rem] items-center gap-3 rounded-xl px-2 text-sm hover:bg-white/10">
                    <span>{b.label}</span><Bar value={b.n} max={most} color="bg-rose" /><span className="text-right font-semibold tabular-nums">{b.n}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </Tile>

          <Tile i={2} title="Open conflicts" span="lg:col-span-3" problem={data.conflicts > 0}>
            <p className={`mt-2 font-display text-6xl font-bold ${data.conflicts ? "text-rose" : "text-mint"}`}><CountUp value={data.conflicts} ms={1400} /></p>
            <Link href="/conflicts" className={linkClass}>Open conflicts list</Link>
          </Tile>

          <Tile i={3} title="Chain health" span="lg:col-span-3" problem={broken > 0}>
            <div className="mx-auto mt-3 max-w-32">
              <Ring label={chain.checked ? `${health} percent of checked chains verify` : "Checking chains"} parts={[{ pct: health, color: broken ? "var(--color-rose)" : "var(--color-mint)" }]}>
                <span className="font-display text-2xl font-bold">{chain.checked ? `${health}%` : "..."}</span>
              </Ring>
            </div>
            <p className="mt-2 text-center text-sm">Tamper evident</p>
            <p className="text-center text-sm text-soft">
              {chain.checked} of {total} checked{broken ? `, ${broken} broken` : ""}{chain.failed ? `, ${chain.failed} could not be checked` : ""}
            </p>
          </Tile>

          <Tile i={4} title="Reports" span="lg:col-span-3">
            <Stats items={[["Authorised", count((r) => r.stage === "authorised")], ["Waiting for authorisation", count((r) => r.stage === "tested")]]} />
            <Link href="/reports" className={linkClass}>Open report gate</Link>
          </Tile>

          <Tile i={5} title="Rejections and recollections" span="lg:col-span-5">
            <Stats items={[
              ["Rejected", count((r) => r.stage === "rejected")], ["Recollection open", data.recollections],
              ["Reassigned", count((r) => r.link_kind === "reassignment")], ["Simulated patient messages", data.messages, data.messages >= OUTBOX_LIMIT ? "+" : ""],
            ]} />
          </Tile>

          <Tile i={6} title="Bundles and couriers" span="lg:col-span-4">
            <Stats items={[
              ["Active bundles", data.bundles.filter((b) => b.status !== "checked").length], ["Couriers on the road", couriers],
              ["Samples in transit", moving.length],
            ]} />
          </Tile>

          <Tile i={7} title="Samples by collection time" span="md:col-span-2 lg:col-span-12">
            <Trend rows={rows} />
          </Tile>

          <Tile i={8} title="Centres and labs" span="lg:col-span-5">
            <div className="mt-3 grid gap-5 sm:grid-cols-2">
              <Places title="Samples per centre" names={rows.map((r) => r.origin_name)} />
              <Places title="Samples per lab" names={rows.map((r) => r.lab_name)} />
            </div>
          </Tile>

          <Tile i={9} title="Recent activity" span="lg:col-span-4">
            {data.events.length === 0 ? <p className="mt-2 text-soft">No activity yet.</p> : (
              <ul className="mt-2">
                {data.events.map((e) => (
                  <li key={e.id} className="tick-in">
                    <Link href={`/specimens/${e.specimen_id}`} className="flex min-h-11 items-center justify-between gap-3 rounded-xl px-2 py-1 text-sm hover:bg-white/10">
                      <span className="min-w-0">
                        <span className="block">{EVENT_LABEL[e.event_type] ?? e.event_type.replace(/_/g, " ")}, {codes[e.specimen_id] ?? "sample"}</span>
                        <span className="block text-soft">{(e.actor_id && data.names[e.actor_id]) || e.actor_role}</span>
                      </span>
                      <span className="shrink-0 text-soft tabular-nums">{clock(e.server_time)}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Tile>

          <Tile i={10} title="Patients" span="lg:col-span-3">
            <p className="mt-2 font-display text-5xl font-bold"><CountUp value={new Set(rows.map((r) => r.patient_code)).size} ms={1400} /></p>
            <p className="text-sm text-soft">patients with a sample on this board</p>
            <p className="mt-3 text-sm">Opening a patient's records across centres needs their consent.</p>
          </Tile>
        </ul>
      )}
    </div>
  );
}
