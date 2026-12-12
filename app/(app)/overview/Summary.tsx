"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Empty, ErrorState, Loading } from "@/components/ui/States";
import { must, useLive } from "@/lib/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import { clock, EVENT_LABEL, type EventRow, type SpecimenRow } from "@/lib/types";

type Board = Pick<SpecimenRow, "id" | "code" | "version" | "patient_code" | "stage" | "status_label" | "courier_id" | "origin_name" | "lab_name" | "collected_at" | "link_kind">;
type Event = Pick<EventRow, "id" | "specimen_id" | "event_type" | "actor_id" | "actor_role" | "server_time">;
type Timed = {
  id: string; collected_at: string;
  custody_events: { event_type: string; device_time: string; event_state: { state: string } | { state: string }[] | null }[];
  handoffs: { leg: string; confirmed: boolean }[];
};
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

type Avg = { n: number; min: number; left: number };
type Split = { name: string; min: number }[];

// Average minutes between steps. A step counts only when it was applied and, for a handoff, both sides confirmed it.
function averages(timed: Timed[], rows: Board[], couriers: { id: string; name: string }[]) {
  const board = new Map(rows.map((r) => [r.id, r]));
  const courierName = new Map(couriers.map((c) => [c.id, c.name]));
  const sums = [0, 1, 2, 3].map(() => ({ n: 0, total: 0, left: 0 }));
  const labs = new Map<string, number[]>(), riders = new Map<string, number[]>();
  for (const t of timed) {
    const at = (type: string, leg?: string) => {
      const list = t.custody_events.filter((e) => e.event_type === type).map((e) => ({
        ms: new Date(e.device_time).getTime(), state: (Array.isArray(e.event_state) ? e.event_state[0] : e.event_state)?.state,
      }));
      const e = list.find((x) => x.state === "applied") ?? list.find((x) => x.state === "disputed");
      if (!e) return null;
      return { ms: e.ms, sure: e.state === "applied" && (!leg || t.handoffs.some((h) => h.leg === leg && h.confirmed)) };
    };
    const sent = at("dispatched", "centre_to_courier"), got = at("received", "courier_to_lab");
    const result = at("result_recorded"), signed = at("report_authorised");
    const pairs = [[sent, got], [got, result], [result, signed], [{ ms: new Date(t.collected_at).getTime(), sure: true }, signed]];
    pairs.forEach(([a, b], i) => {
      if (!a || !b) return;
      const min = (b.ms - a.ms) / 60000;
      if (min < 0) { sums[i].left += 1; return; }
      if (!a.sure || !b.sure) return;
      sums[i].n += 1;
      sums[i].total += min;
      if (i > 0) return;
      const row = board.get(t.id);
      if (!row) return;
      labs.set(row.lab_name, [...(labs.get(row.lab_name) ?? []), min]);
      const rider = row.courier_id && courierName.get(row.courier_id);
      if (rider) riders.set(rider, [...(riders.get(rider) ?? []), min]);
    });
  }
  const split = (m: Map<string, number[]>): Split =>
    [...m].map(([name, v]) => ({ name, min: v.reduce((a, b) => a + b, 0) / v.length })).sort((a, b) => b.min - a.min);
  return { steps: sums.map((x): Avg => ({ n: x.n, min: x.n ? x.total / x.n : 0, left: x.left })), labs: split(labs), riders: split(riders) };
}

async function load() {
  const sb = supabaseBrowser();
  const [rows, alerts, conflicts, recollections, trips, bundles, outbox, events, timed, blocked, couriers] = await Promise.all([
    must<Board[]>(sb.from("specimen_board").select("id, code, version, patient_code, stage, status_label, courier_id, origin_name, lab_name, collected_at, link_kind")),
    must<{ kind: string; specimen_id: string | null }[]>(sb.from("exceptions").select("kind, specimen_id").eq("status", "open")),
    must<{ id: string }[]>(sb.from("conflicts").select("id").eq("status", "open")),
    must<{ id: string }[]>(sb.from("recollections").select("id").eq("status", "open")),
    must<{ courier_id: string | null }[]>(sb.from("trips").select("courier_id").eq("status", "active")),
    must<{ status: string }[]>(sb.rpc("my_bundles")),
    must<unknown[]>(sb.rpc("list_outbox", { p_limit: OUTBOX_LIMIT })),
    must<Event[]>(sb.from("custody_events").select("id, specimen_id, event_type, actor_id, actor_role, server_time").order("server_time", { ascending: false }).limit(8)),
    // One request brings every sample with its own events and handoffs.
    must<Timed[]>(sb.from("specimens").select("id, collected_at, custody_events(event_type, device_time, event_state(state)), handoffs(leg, confirmed)")
      .in("custody_events.event_type", ["dispatched", "received", "result_recorded", "report_authorised"]) as unknown as PromiseLike<{ data: Timed[] | null; error: { message: string } | null }>),
    must<{ specimen_id: string }[]>(sb.from("reports").select("specimen_id").eq("status", "blocked")),
    must<{ id: string; name: string }[]>(sb.rpc("list_couriers")),
  ]);
  const ids = [...new Set(events.map((e) => e.actor_id).filter(Boolean))] as string[];
  const people = ids.length ? await must<Person[]>(sb.from("profiles").select("id, full_name").in("id", ids)) : [];
  return {
    rows, alerts, conflicts: conflicts.length, recollections: recollections.length, trips, bundles, messages: outbox.length, events, blocked: blocked.length, times: averages(timed, rows, couriers),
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

const TILE_STEP = 60;
// When the chart inside a tile starts to draw, in ms after the page opens.
const DrawAt = createContext(0);
const still = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

// Moves numbers to their targets. The first run starts at zero, later runs start at the value on screen.
function useTween(target: number[], delay: number, fromZero = true, ms = 900) {
  const [shown, setShown] = useState(() => (fromZero && !still() ? target.map(() => 0) : target));
  const current = useRef(shown);
  const born = useRef<number | null>(null);
  const key = target.join(",");
  useEffect(() => {
    const to = key.split(",").map(Number);
    const put = (v: number[]) => { current.current = v; setShown(v); };
    const from = current.current;
    const now = performance.now();
    born.current ??= now;
    if (still() || from.length !== to.length) { put(to); return; }
    if (from.every((v, i) => v === to[i])) return;
    const start = Math.max(now, born.current + delay);
    let raf = 0;
    const step = (t: number) => {
      const k = Math.min(1, Math.max(0, (t - start) / ms));
      const e = 1 - Math.pow(1 - k, 3);
      put(k === 1 ? to : to.map((v, i) => from[i] + (v - from[i]) * e));
      if (k < 1) raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [key, delay, ms]);
  return shown.length === target.length ? shown : target;
}

function Num({ value }: { value: number }) {
  const [v] = useTween([value], useContext(DrawAt));
  return <span className="tabular-nums">{Math.round(v)}</span>;
}

function Tile({ i, title, span, problem, children }: { i: number; title: string; span: string; problem?: boolean; children: ReactNode }) {
  return (
    <li className={`tile-in min-w-0 ${span}`} style={{ animationDelay: `${i * TILE_STEP}ms` }}>
      <section aria-label={title} className={`glass h-full rounded-3xl p-5 transition-transform duration-300 hover:-translate-y-1 motion-reduce:transition-none motion-reduce:hover:translate-y-0 ${problem ? "chip-pulse" : ""}`}>
        <h2 className="font-display text-[1rem] font-semibold text-white">{title}</h2>
        <DrawAt.Provider value={i * TILE_STEP + 150}>{children}</DrawAt.Provider>
      </section>
    </li>
  );
}

// The sweep and the centre number share one clock, so they move in step.
function Ring({ parts, value, label, children }: { parts: { pct: number; color: string }[]; value: number; label: string; children: (n: number) => ReactNode }) {
  const v = useTween([...parts.map((p) => p.pct), value], useContext(DrawAt));
  const arcs = parts.map((p, i) => ({ key: i, color: p.color, pct: v[i], start: v.slice(0, i).reduce((a, b) => a + b, 0) }));
  return (
    <div className="relative mx-auto aspect-square w-full max-w-44">
      <svg viewBox="0 0 120 120" role="img" aria-label={label} className="h-full w-full -rotate-90">
        <circle cx="60" cy="60" r="50" fill="none" stroke="rgb(255 255 255 / 0.1)" strokeWidth="12" />
        {arcs.map((a) => a.pct > 0 ? (
          <circle key={a.key} cx="60" cy="60" r="50" fill="none" stroke={a.color} strokeWidth="12" pathLength={100}
            strokeDasharray={`${a.pct} 100`} strokeDashoffset={-a.start} />
        ) : null)}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{children(v[parts.length])}</div>
    </div>
  );
}

function Bar({ value, max, color, i }: { value: number; max: number; color: string; i: number }) {
  const at = useContext(DrawAt);
  return (
    <span className="block h-2 w-full overflow-hidden rounded-full bg-white/10">
      <span className={`bar-grow block h-full rounded-full ${color}`} style={{ width: `${max ? (value / max) * 100 : 0}%`, animationDelay: `${at + i * 60}ms` }} />
    </span>
  );
}

function Stats({ items }: { items: [string, number, string?][] }) {
  return (
    <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3">
      {items.map(([k, v, suffix]) => (
        <div key={k} className="flex flex-col-reverse justify-end">
          <dt className="text-sm text-soft">{k}</dt>
          <dd className="font-display text-3xl font-bold"><Num value={v} />{suffix}</dd>
        </div>
      ))}
    </dl>
  );
}

const hm = (min: number) => {
  if (min > 0 && min < 1) return "under 1 min";
  const m = Math.round(min);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`;
};

function Dur({ min }: { min: number }) {
  const [v] = useTween([min], useContext(DrawAt));
  return <span className="whitespace-nowrap tabular-nums">{hm(v)}</span>;
}

function Average({ label, a }: { label: string; a: Avg }) {
  return (
    <div>
      <dt className="text-sm text-soft">{label}</dt>
      <dd>
        <span className="block font-display text-2xl font-bold">{a.n ? <Dur min={a.min} /> : "No data yet"}</span>
        <span className="block text-xs text-soft">from confirmed events{a.n ? `, ${a.n} sample${a.n === 1 ? "" : "s"}` : ""}</span>
        {a.left ? <span className="block text-xs text-amber">{a.left} sample{a.left === 1 ? "" : "s"} left out, clocks disagree</span> : null}
      </dd>
    </div>
  );
}

function SplitBars({ title, rows, max }: { title: string; rows: Split; max: number }) {
  return (
    <div className="mt-3">
      <h3 className="text-sm text-soft">{title}</h3>
      {rows.length ? (
        <ul className="mt-2 space-y-2">
          {rows.map((x, i) => (
            <li key={x.name} className="text-sm">
              <span className="mb-1 flex justify-between gap-2"><span className="min-w-0">{x.name}</span><Dur min={x.min} /></span>
              <Bar i={i} value={x.min} max={max} color="bg-iris" />
            </li>
          ))}
        </ul>
      ) : <p className="mt-1 text-sm">No data yet</p>}
    </div>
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
        {top.map(([n, c], i) => (
          <li key={n} className="text-sm">
            <span className="mb-1 flex justify-between gap-2"><span className="min-w-0">{n}</span><Num value={c} /></span>
            <Bar i={i} value={c} max={top[0][1]} color="bg-iris" />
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

const CHART_H = 176;
const LINE_MS = 750;

// Bars: samples collected in each period. Line: how many of those same samples are Verified now. Both use one scale.
function Trend({ rows }: { rows: Board[] }) {
  const at = useContext(DrawAt);
  const lineAt = at + 200;
  const box = useRef<HTMLDivElement>(null);
  const [w, setW] = useState(0);
  useEffect(() => {
    if (!box.current) return;
    const ro = new ResizeObserver(([e]) => setW(e.contentRect.width));
    ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const b = buckets(rows);
  const max = Math.max(...b.map((v) => v.n));
  // The line draws itself on opening, so its points start in place and only move when the data changes.
  const ys = useTween(b.map((v) => CHART_H * (1 - v.ok / max)), 0, false);
  const pts = ys.map((y, i) => ({ x: ((i + 0.5) / b.length) * w, y }));
  const line = pts.map((p) => `${p.x},${p.y}`).join(" ");
  // Each dot waits until the line has reached it. Fixed on first draw, so live data never replays the dots.
  const pass = useRef<number[] | null>(null);
  if (w && !pass.current) {
    let run = 0;
    const len = pts.map((p, i) => (i ? (run += Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y)) : 0));
    pass.current = len.map((l) => (run ? l / run : 0));
  }
  return (
    <div>
      <p className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-sm text-soft">
        <span className="inline-flex items-center gap-2"><span aria-hidden className="h-3 w-3 rounded-sm bg-iris" />Collected</span>
        <span className="inline-flex items-center gap-2"><span aria-hidden className="h-0.5 w-4 bg-mint" />Verified now</span>
      </p>
      <div ref={box} aria-hidden className="relative mt-8 border-b border-white/20" style={{ height: CHART_H + 1 }}>
        <div className="absolute inset-0 flex">
          {b.map((v, i) => (
            <div key={i} className="flex h-full flex-1 items-end justify-center px-[12%] sm:px-2">
              <div className="column-box relative w-full max-w-14" style={{ height: `${(v.n / max) * 100}%` }}>
                {v.n ? <span className="area-in absolute inset-x-0 -top-6 text-center text-sm font-semibold" style={{ animationDelay: `${at + i * 60 + 300}ms` }}><Num value={v.n} /></span> : null}
                <span className="column-grow block h-full rounded-t bg-iris" style={{ animationDelay: `${at + i * 60}ms` }} />
              </div>
            </div>
          ))}
        </div>
        {w ? (
          <svg viewBox={`0 0 ${w} ${CHART_H}`} width={w} height={CHART_H} className="absolute left-0 top-0 overflow-visible">
            <polygon className="area-in" style={{ animationDelay: `${lineAt + LINE_MS}ms` }} fill="var(--color-mint)" fillOpacity="0.14"
              points={`${pts[0].x},${CHART_H} ${line} ${pts[pts.length - 1].x},${CHART_H}`} />
            <polyline className="line-draw" style={{ animationDelay: `${lineAt}ms`, animationDuration: `${LINE_MS}ms` }} points={line} pathLength={1}
              fill="none" stroke="var(--color-mint)" strokeWidth="2.5" strokeLinejoin="round" />
            {pts.map((p, i) => (
              <circle key={i} className="dot-pop" style={{ animationDelay: `${lineAt + (pass.current?.[i] ?? 1) * LINE_MS}ms` }} cx={p.x} cy={p.y} r="5"
                fill="var(--color-mint)" stroke="var(--color-base)" strokeWidth="2" />
            ))}
          </svg>
        ) : null}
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
  // A new number remounts the grid, which draws everything again from the start.
  const [run, setRun] = useState(0);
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
  const { times } = data;
  const longest = Math.max(0, ...times.labs.map((x) => x.min), ...times.riders.map((x) => x.min));
  const flagged = (kind: string) => new Set(data.alerts.filter((a) => a.kind === kind).map((a) => a.specimen_id)).size;
  const rejected = count((r) => r.stage === "rejected");
  const keyNumbers = [
    { title: "In transit now", n: moving.length },
    { title: "Late samples", n: flagged("late_sample"), note: "open alerts" },
    { title: "Warm box alerts", n: data.alerts.filter((a) => a.kind === "temperature").length, note: "open alerts" },
    { title: "Rejected", n: rejected, note: `${total ? ((rejected / total) * 100).toFixed(1) : 0}% of samples` },
    { title: "Open conflicts", n: data.conflicts },
    { title: "Reports authorised", n: count((r) => r.stage === "authorised"), note: `${data.blocked} blocked by the gate` },
  ];
  const DONE = ["authorised", "rejected", "reassigned", "duplicate"];
  const slowest = rows.filter((r) => !DONE.includes(r.stage)).sort((a, b) => a.collected_at.localeCompare(b.collected_at)).slice(0, 3);
  const codes = Object.fromEntries(rows.map((r) => [r.id, r.code]));

  return (
    <div className="relative isolate">
      <div aria-hidden className="summary-glow"><span /><span /></div>
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="label-mono text-pink">Supervisor</p>
          <h1 className="mt-2 font-display text-3xl font-bold">Summary</h1>
        </div>
        <div className="flex items-center gap-3">
          <Updated at={data.at} />
          <button type="button" onClick={() => setRun((n) => n + 1)} className="min-h-11 rounded-full border border-white/15 px-4 text-sm hover:bg-white/10 motion-reduce:hidden">Replay</button>
        </div>
      </header>
      {error ? <p role="alert" className="mt-3 text-sm text-amber">The last refresh failed. These are the numbers from the refresh before it.</p> : null}
      {total === 0 ? (
        <div className="mt-6"><Empty title="No samples yet">The summary fills in when a centre registers its first sample.</Empty></div>
      ) : (
        <ul key={run} className="mt-6 grid gap-4 pb-20 md:grid-cols-2 lg:grid-cols-12">
          <li className="min-w-0 md:col-span-2 lg:col-span-12">
            <ul className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-6">
              {keyNumbers.map((k, i) => (
                <Tile key={k.title} i={i} title={k.title} span="">
                  <p className="mt-1 font-display text-3xl font-bold"><Num value={k.n} /></p>
                  {k.note ? <p className="text-sm text-soft">{k.note}</p> : null}
                </Tile>
              ))}
            </ul>
          </li>

          <Tile i={0} title="Total samples" span="lg:col-span-4 lg:row-span-2">
            <div className="mt-4">
              <Ring label={split.map((s) => `${s.label} ${s.n}`).join(", ")} parts={split.map((s) => ({ pct: (s.n / total) * 100, color: s.color }))} value={total}>
                {(n) => <><span className="font-display text-5xl font-bold tabular-nums">{Math.round(n)}</span><span className="text-sm text-soft">samples</span></>}
              </Ring>
            </div>
            <ul className="mt-5 space-y-2">
              {split.map((s) => (
                <li key={s.label} className="flex items-center gap-2">
                  <span aria-hidden className="h-3 w-3 rounded-full" style={{ background: s.color }} />
                  <span className="flex-1">{s.label}</span>
                  <span className="font-semibold"><Num value={s.n} /></span>
                </li>
              ))}
            </ul>
          </Tile>

          <Tile i={1} title="Open alerts by type" span="lg:col-span-5 lg:row-span-2" problem={data.alerts.length > 0}>
            <p className="mt-1 text-sm text-soft"><Num value={data.alerts.length} /> open</p>
            <ul className="mt-2">
              {bars.map((b, i) => (
                <li key={b.label}>
                  <Link href={b.href} className="grid min-h-11 grid-cols-[6.5rem_1fr_2.5rem] items-center gap-3 rounded-xl px-2 text-sm hover:bg-white/10">
                    <span>{b.label}</span><Bar i={i} value={b.n} max={most} color="bg-rose" /><span className="text-right font-semibold"><Num value={b.n} /></span>
                  </Link>
                </li>
              ))}
            </ul>
          </Tile>

          <Tile i={2} title="Open conflicts" span="lg:col-span-3" problem={data.conflicts > 0}>
            <p className={`mt-2 font-display text-6xl font-bold ${data.conflicts ? "text-rose" : "text-mint"}`}><Num value={data.conflicts} /></p>
            <Link href="/conflicts" className={linkClass}>Open conflicts list</Link>
          </Tile>

          <Tile i={3} title="Chain health" span="lg:col-span-3" problem={broken > 0}>
            <div className="mx-auto mt-3 max-w-32">
              <Ring label={chain.checked ? `${health} percent of checked chains verify` : "Checking chains"} parts={[{ pct: health, color: broken ? "var(--color-rose)" : "var(--color-mint)" }]} value={health}>
                {(n) => <span className="font-display text-2xl font-bold tabular-nums">{chain.checked ? `${Math.floor(n)}%` : "..."}</span>}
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

          <Tile i={5} title="Average times" span="lg:col-span-5">
            <dl className="mt-3 grid gap-4 sm:grid-cols-2">
              <Average label="Dispatch to lab receipt" a={times.steps[0]} />
              <Average label="Lab receipt to result" a={times.steps[1]} />
              <Average label="Result to authorised report" a={times.steps[2]} />
              <Average label="Collection to authorised report" a={times.steps[3]} />
            </dl>
          </Tile>

          <Tile i={6} title="Dispatch to lab receipt, average" span="lg:col-span-4">
            <p className="text-xs text-soft">from confirmed events</p>
            <SplitBars title="By lab" rows={times.labs} max={longest} />
            <SplitBars title="By courier" rows={times.riders} max={longest} />
          </Tile>

          <Tile i={7} title="Slowest samples right now" span="lg:col-span-3">
            <p className="text-xs text-soft">Still open, time since collection</p>
            {slowest.length === 0 ? <p className="mt-2">No data yet</p> : (
              <ul className="mt-2">
                {slowest.map((r) => (
                  <li key={r.id}>
                    <Link href={`/specimens/${r.id}`} className="flex min-h-11 flex-col justify-center rounded-xl px-2 py-1 text-sm hover:bg-white/10">
                      <span className="flex justify-between gap-2 font-semibold"><span>{r.code}</span><Dur min={Math.max(0, (data.at - new Date(r.collected_at).getTime()) / 60000)} /></span>
                      <span className="text-soft">{r.origin_name}</span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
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
            <p className="mt-2 font-display text-5xl font-bold"><Num value={new Set(rows.map((r) => r.patient_code)).size} /></p>
            <p className="text-sm text-soft">patients with a sample on this board</p>
            <p className="mt-3 text-sm">Opening a patient's records across centres needs their consent.</p>
          </Tile>
        </ul>
      )}
    </div>
  );
}
