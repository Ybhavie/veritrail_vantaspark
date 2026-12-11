"use client";

import Link from "next/link";
import { useState } from "react";
import { ErrorState, Loading } from "@/components/ui/States";
import { must, useLive } from "@/lib/live";
import { LIVE_TABLES } from "@/lib/queries";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { SpecimenRow } from "@/lib/types";
import route from "@/data/route-pernem-panaji.json";

type Exception = { id: string; specimen_id: string | null; kind: string; title: string; detail: string; created_at: string };
type Conflict = { id: string; specimen_id: string; summary: string; created_at: string };
type Trip = { id: string; started_at: string; origin_id: string; lab_id: string };
type Alert = { id: string; title: string; chip: string; tone: "pink" | "amber"; code: string | null; detail: string; age: number; href: string | null };

const IST = { timeZone: "Asia/Kolkata", hour12: false } as const;

async function load() {
  const sb = supabaseBrowser();
  const [rows, exceptions, conflicts, trips] = await Promise.all([
    must<SpecimenRow[]>(sb.from("specimen_board").select("*")),
    must<Exception[]>(sb.from("exceptions").select("id, specimen_id, kind, title, detail, created_at").eq("status", "open").order("created_at")),
    must<Conflict[]>(sb.from("conflicts").select("id, specimen_id, summary, created_at").eq("status", "open").order("created_at")),
    must<Trip[]>(sb.from("trips").select("id, started_at, origin_id, lab_id").eq("status", "active")),
  ]);
  return { rows, exceptions, conflicts, trips, at: new Date() };
}

function ageText(min: number) {
  if (min < 60) return `${min} minute${min === 1 ? "" : "s"}`;
  const h = Math.floor(min / 60);
  return `${h} hour${h === 1 ? "" : "s"}`;
}

function toAlerts(exceptions: Exception[], conflicts: Conflict[], rows: SpecimenRow[]): Alert[] {
  const codeOf = (id: string | null) => rows.find((r) => r.id === id)?.code ?? null;
  const now = Date.now();
  const list: Alert[] = exceptions.map((e) => {
    const age = Math.max(0, Math.round((now - new Date(e.created_at).getTime()) / 60000));
    const temp = e.detail.match(/(\d+(?:\.\d+)?) ?C\b/)?.[1];
    const base = { id: e.id, code: codeOf(e.specimen_id), detail: e.detail, age, href: e.specimen_id ? `/specimens/${e.specimen_id}` : null };
    switch (e.kind) {
      case "unconfirmed_handoff":
        return { ...base, title: `Unconfirmed handoff for ${ageText(age)}`, chip: "Overdue", tone: "pink" };
      case "delayed_transit":
        return { ...base, title: "Delayed in transit", chip: "Overdue", tone: "pink" };
      case "temperature":
        return { ...base, title: "Warm sample", chip: temp ? `${temp} C` : "Warm", tone: "amber" };
      case "duplicate":
        return { ...base, title: "Duplicate record", chip: "Review", tone: "pink" };
      default:
        return { ...base, title: "Courier location silent", chip: "Silent", tone: "amber" };
    }
  });
  for (const c of conflicts) {
    list.push({
      id: c.id,
      title: "Conflict waiting",
      chip: "Blocked",
      tone: "pink",
      code: codeOf(c.specimen_id),
      detail: c.summary,
      age: Math.round((now - new Date(c.created_at).getTime()) / 60000),
      href: `/specimens/${c.specimen_id}`,
    });
  }
  return list;
}

function AlertRow({ a, open, onToggle }: { a: Alert; open: boolean; onToggle: () => void }) {
  const chip = a.tone === "amber" ? "bg-amber text-[#2a1d05]" : "bg-[#8e1450] text-[#ffc2dd]";
  const dot = a.tone === "amber" ? "bg-amber" : "bg-pink";
  return (
    <li className="rounded-[18px] border border-white/12 bg-navy/80 px-4 py-3">
      <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-h-11 w-full items-center gap-3 text-left">
        <span className={`h-2 w-2 shrink-0 rounded-full ${dot}`} aria-hidden />
        <span className="flex-1 font-semibold">{a.title}</span>
        <span className={`label-mono rounded-full px-2.5 py-0.5 text-[0.68rem] ${chip} ${open ? "hidden sm:inline" : ""}`}>{a.chip}</span>
        <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden className={`shrink-0 transition ${open ? "rotate-180" : ""}`}>
          <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </button>
      {open ? (
        <div className="pb-1 pt-2">
          <div className="mb-3 flex items-center justify-between sm:hidden">
            <span className={`label-mono rounded-full px-2.5 py-0.5 text-[0.68rem] ${chip}`}>{a.chip}</span>
            {a.code ? <span className="label-mono text-soft">{a.code}</span> : null}
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-white/10">
            <div className="bg-accent h-full rounded-full" style={{ width: `${Math.min(100, Math.max(8, (a.age / 120) * 100))}%` }} />
          </div>
          <p className="mt-3 text-sm text-soft">{a.detail}</p>
          {a.href ? (
            <Link href={a.href} className="mt-2 inline-flex min-h-11 items-center text-sm font-semibold text-pink underline-offset-4 hover:underline">
              Open journey{a.code ? ` for ${a.code}` : ""}
            </Link>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function Tile({ label, value, note, tone }: { label: string; value: number; note: string; tone?: "rose" | "mint" }) {
  const color = tone === "rose" ? "text-[#ff8fb0]" : tone === "mint" ? "text-mint" : "text-white";
  const lab = tone === "rose" ? "text-[#ff8fb0]" : tone === "mint" ? "text-mint" : "text-soft";
  return (
    <div className="chamfer glass flex flex-col rounded-[20px] p-5 lg:min-h-[200px]">
      <p className={`label-mono text-[0.68rem] ${lab}`}>{label}</p>
      <p className={`mt-2 font-display text-4xl font-bold lg:my-auto ${color}`}>{value}</p>
      <p className="hidden text-sm text-soft lg:block">{note}</p>
    </div>
  );
}

function Throughput({ rows, at }: { rows: SpecimenRow[]; at: Date }) {
  const hours = 9;
  const end = at.getTime();
  const buckets = Array.from({ length: hours }, (_, i) => {
    const from = end - (hours - i) * 3600000;
    return rows.filter((r) => {
      const t = new Date(r.collected_at).getTime();
      return t >= from && t < from + 3600000;
    }).length;
  });
  const peak = Math.max(1, ...buckets);
  const W = 420;
  const H = 110;
  const pts = buckets.map((v, i) => [(i / (hours - 1)) * W, H - 8 - (v / peak) * (H - 24)] as const);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const fmt = (ms: number) => new Date(ms).toLocaleTimeString("en-IN", { ...IST, hour: "2-digit", minute: "2-digit" });
  const last = pts[pts.length - 1];
  return (
    <section className="chamfer glass rounded-[24px] p-5 sm:p-6" aria-labelledby="tp-title">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="label-mono hidden text-[0.68rem] text-pink sm:block">Live throughput</p>
          <h2 id="tp-title" className="font-display text-xl font-bold">
            Samples per hour
          </h2>
        </div>
        <span className="label-mono text-[0.68rem] text-pink">Peak {Math.max(...buckets)}/hr</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H + 24}`} className="mt-4 w-full" role="img" aria-label={`Samples collected per hour over the last ${hours} hours. Peak ${Math.max(...buckets)} per hour.`}>
        <defs>
          <linearGradient id="tp-fill" x1="0" x2="0" y1="0" y2="1">
            <stop offset="0" stopColor="#ed249d" stopOpacity="0.45" />
            <stop offset="1" stopColor="#ed249d" stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.33, 0.66].map((f) => (
          <line key={f} x1="0" x2={W} y1={H * f} y2={H * f} stroke="rgb(255 255 255 / 0.12)" strokeDasharray="4 6" />
        ))}
        <line x1="0" x2={W} y1={H} y2={H} stroke="rgb(255 255 255 / 0.15)" />
        <path d={`${line} L${W},${H} L0,${H} Z`} fill="url(#tp-fill)" />
        <path d={line} fill="none" stroke="#ed249d" strokeWidth="2.5" strokeLinejoin="round" />
        <circle cx={last[0]} cy={last[1]} r="5" fill="#fff" stroke="#ed249d" strokeWidth="2.5" />
        {[0, Math.floor(hours / 2), hours - 1].map((i) => (
          <text key={i} x={(i / (hours - 1)) * W} y={H + 18} fill="rgb(255 255 255 / 0.7)" fontSize="11" fontFamily="var(--font-mono, monospace)" textAnchor={i === 0 ? "start" : i === hours - 1 ? "end" : "middle"}>
            {fmt(end - (hours - 1 - i) * 3600000)}
          </text>
        ))}
      </svg>
    </section>
  );
}

const ROUTE = (route.points as [number, number][]).filter((_, i, a) => i % 6 === 0 || i === a.length - 1);

function MiniRoute({ trip, at }: { trip: Trip | undefined; at: Date }) {
  const W = 420;
  const H = 150;
  const lats = ROUTE.map((p) => p[0]);
  const lngs = ROUTE.map((p) => p[1]);
  const [minLat, maxLat, minLng, maxLng] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
  // Lay the north to south road out left to right so it fits a wide card.
  const xy = ROUTE.map(([lat, lng]) => [24 + ((maxLat - lat) / (maxLat - minLat)) * (W - 48), 24 + ((lng - minLng) / (maxLng - minLng)) * (H - 48)] as const);
  const path = xy.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)},${y.toFixed(1)}`).join(" ");
  const frac = trip ? Math.min(1, Math.max(0, (at.getTime() - new Date(trip.started_at).getTime()) / 1000 / route.duration_s)) : 0;
  const pos = xy[Math.round(frac * (xy.length - 1))];
  const eta = Math.max(0, Math.round(((1 - frac) * route.duration_s) / 60));
  const start = xy[0];
  const end = xy[xy.length - 1];
  return (
    <section className="chamfer glass rounded-[24px] p-5 sm:p-6" aria-labelledby="route-title">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="label-mono hidden text-[0.68rem] text-pink sm:block">Live transit map</p>
          <h2 id="route-title" className="font-display text-xl font-bold">
            <span className="sm:hidden">Live courier route</span>
            <span className="hidden sm:inline">Pernem to Panaji lab</span>
          </h2>
        </div>
        {trip ? (
          <span className="label-mono inline-flex items-center gap-2 text-[0.68rem] text-pink sm:rounded-full sm:border sm:border-white/20 sm:px-3 sm:py-1 sm:text-white">
            <span className="hidden h-2 w-2 rounded-full bg-pink sm:inline-block" aria-hidden />
            {eta} min ETA
          </span>
        ) : (
          <span className="label-mono text-[0.68rem] text-soft">No active trip</span>
        )}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="mt-4 w-full rounded-[18px] border border-white/10 bg-navy" role="img" aria-label={trip ? `Courier is ${Math.round(frac * 100)} percent of the way from Pernem to Panaji` : "No courier on the road"}>
        <defs>
          <linearGradient id="route-line" x1="0" x2="1">
            <stop offset="0" stopColor="#ed249d" />
            <stop offset="1" stopColor="#9039e5" />
          </linearGradient>
        </defs>
        {[1, 2, 3].map((i) => (
          <line key={`v${i}`} x1={(W / 4) * i} x2={(W / 4) * i} y1="0" y2={H} stroke="rgb(255 255 255 / 0.05)" />
        ))}
        {[1, 2].map((i) => (
          <line key={`h${i}`} x1="0" x2={W} y1={(H / 3) * i} y2={(H / 3) * i} stroke="rgb(255 255 255 / 0.05)" />
        ))}
        <path d={path} fill="none" stroke="url(#route-line)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={start[0]} cy={start[1]} r="6" fill="#150f29" stroke="#fff" strokeWidth="2.5" />
        <text x={start[0]} y={start[1] + 20} fill="rgb(255 255 255 / 0.8)" fontSize="10" fontFamily="var(--font-mono, monospace)" textAnchor="start">
          PERNEM PHC
        </text>
        <circle cx={end[0]} cy={end[1]} r="5" fill="#34e3a0" />
        <text x={end[0]} y={end[1] - 12} fill="#34e3a0" fontSize="10" fontFamily="var(--font-mono, monospace)" textAnchor="end">
          PANAJI LAB
        </text>
        {trip ? (
          <>
            <circle cx={pos[0]} cy={pos[1]} r="12" fill="#ed249d" opacity="0.25" />
            <circle cx={pos[0]} cy={pos[1]} r="6" fill="#ed249d" stroke="#fff" strokeWidth="2.5" />
          </>
        ) : null}
      </svg>
    </section>
  );
}

export default function SupervisorDashboard() {
  const { data, error, loading, reload } = useLive(load, [...LIVE_TABLES, "trips"]);
  const [openId, setOpenId] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  if (loading && !data) return <Loading label="Loading the district overview" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const { rows, exceptions, conflicts, trips, at } = data;
  const live = rows.filter((r) => !["duplicate", "reassigned"].includes(r.stage));
  const midnight = new Date(at.toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }) + "T00:00:00+05:30").getTime();
  const today = rows.filter((r) => new Date(r.created_at).getTime() >= midnight);
  const centres = new Set(today.map((r) => r.origin_id)).size;
  const inTransit = live.filter((r) => r.stage === "in_transit").length;
  const rejected = live.filter((r) => r.stage === "rejected").length;
  const verified = live.filter((r) => r.status_label === "Verified").length;
  const alerts = toAlerts(exceptions, conflicts, rows);
  const firstOpen = openId ?? alerts[0]?.id ?? null;
  const updated = at.toLocaleTimeString("en-IN", { ...IST, hour: "2-digit", minute: "2-digit" });

  async function switchRole() {
    setLeaving(true);
    await fetch("/api/logout", { method: "POST" }).catch(() => undefined);
    window.location.href = "/login";
  }

  return (
    <div>
      <header className="flex flex-col gap-1 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="label-mono text-pink">Supervisor workspace</p>
          <h1 className="mt-2 font-display text-3xl font-bold sm:text-4xl">
            <span className="sm:hidden">District sample overview</span>
            <span className="hidden sm:inline">District sample chain overview</span>
          </h1>
        </div>
        <p className="label-mono text-[0.7rem] text-soft">
          Updated {updated} IST · {alerts.length} active flag{alerts.length === 1 ? "" : "s"}
        </p>
      </header>

      <div className="mt-6 grid gap-4 lg:grid-cols-[1.45fr_1fr]">
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:order-2">
          <Tile label="Samples today" value={today.length} note={`Across ${centres} centre${centres === 1 ? "" : "s"}`} />
          <Tile label="In transit" value={inTransit} note={`${trips.length} active courier${trips.length === 1 ? "" : "s"}`} />
          <Tile label="Rejected" value={rejected} note="Reports locked" tone="rose" />
          <Tile label="Verified" value={verified} note="Ready for report" tone="mint" />
        </div>

        <section className="chamfer glass rounded-[24px] p-5 sm:p-6 lg:order-1" aria-labelledby="alerts-title">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="label-mono hidden text-[0.68rem] text-pink sm:block">Supervisor queue</p>
              <h2 id="alerts-title" className="font-display text-2xl font-bold">
                Active chain alerts
              </h2>
            </div>
            <span className="label-mono rounded-full bg-[#8e1450] px-3 py-0.5 text-[0.7rem] text-[#ffc2dd]">{alerts.length} open</span>
          </div>
          {alerts.length === 0 ? (
            <p className="mt-5 text-soft">No open alerts. Every chain is moving as expected.</p>
          ) : (
            <ul className="mt-5 space-y-3">
              {alerts.map((a) => (
                <AlertRow key={a.id} a={a} open={firstOpen === a.id} onToggle={() => setOpenId(firstOpen === a.id ? "none" : a.id)} />
              ))}
            </ul>
          )}
        </section>
      </div>

      <div className="mt-4 grid gap-4 lg:grid-cols-2">
        <Throughput rows={rows} at={at} />
        <MiniRoute trip={trips[0]} at={at} />
      </div>

      <button type="button" onClick={switchRole} disabled={leaving} className="bg-accent mt-6 flex min-h-14 w-full items-center justify-center rounded-full text-lg font-semibold sm:hidden">
        {leaving ? "Signing out" : "Switch role"}
      </button>
    </div>
  );
}
