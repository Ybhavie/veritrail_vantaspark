"use client";

import { useCallback, useEffect, useState } from "react";
import { StatusIcon } from "@/components/ui/Pill";
import { ErrorState, Loading } from "@/components/ui/States";
import { supabaseBrowser } from "@/lib/supabase/client";

type Row = {
  seq: number;
  label: string;
  ok: boolean;
  state?: "ok" | "changed" | "broken_link";
  payload: Record<string, unknown>;
  device_time: string;
  stored_hash: string;
  computed_hash: string;
};
type Result = { ok: boolean; checked: number; first_bad_seq: number | null; rows: Row[]; code?: string };
type Tamper = Result & { tampered_seq: number; field: string; before: string; after: string; note: string };
type Option = { id: string; code: string };
type Filter = "all" | "changed" | "lab" | "courier" | "nurse";

const FILTERS: { key: Filter; long: string; short: string }[] = [
  { key: "all", long: "All entries", short: "All" },
  { key: "changed", long: "Changes only", short: "Changed" },
  { key: "lab", long: "Lab", short: "Lab" },
  { key: "courier", long: "Courier", short: "Courier" },
  { key: "nurse", long: "Nurse", short: "Nurse" },
];

const clock = (t: string) =>
  new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });

function show(field: string, v: string) {
  return field === "temp_c" ? `Temperature: ${Number(v).toFixed(1)} C` : `Recorded at ${clock(v)}`;
}

function errText(e: unknown) {
  return (e as { message?: string })?.message ?? "Something went wrong. Try again.";
}

export default function AuditTrail() {
  const [options, setOptions] = useState<Option[] | null>(null);
  const [specimen, setSpecimen] = useState("");
  const [roles, setRoles] = useState<Record<number, string>>({});
  const [verified, setVerified] = useState<Result | null>(null);
  const [tamper, setTamper] = useState<Tamper | null>(null);
  // Decoration only: entries tick in turn after a check. The states shown come from the real result.
  const [tick, setTick] = useState(Number.MAX_SAFE_INTEGER);
  const ticking = tamper ?? verified;
  useEffect(() => {
    const last = ticking?.rows.length ? Math.max(...ticking.rows.map((r) => r.seq)) : 0;
    if (!ticking || window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setTick(Number.MAX_SAFE_INTEGER); return; }
    setTick(0);
    let n = 0;
    const id = setInterval(() => { n += 1; setTick(n); if (n >= last) clearInterval(id); }, 140);
    return () => clearInterval(id);
  }, [ticking]);
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<number | null>(null);
  const [busy, setBusy] = useState<"" | "verify" | "tamper">("");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    supabaseBrowser()
      .from("specimen_board")
      .select("id, code")
      .order("code")
      .then(({ data, error: e }: { data: unknown; error: { message?: string } | null }) => {
        if (e) return setError(errText(e));
        const list = (data ?? []) as Option[];
        setOptions(list);
        if (list[0]) setSpecimen(list[0].id);
      });
  }, []);

  const verify = useCallback(async (id: string) => {
    if (!id) return;
    setBusy("verify");
    setError(null);
    const sb = supabaseBrowser();
    const [res, ev] = await Promise.all([
      sb.rpc("verify_journey", { p_specimen: id }),
      sb.from("custody_events").select("seq, actor_role").eq("specimen_id", id),
    ]);
    setBusy("");
    if (res.error) return setError(errText(res.error));
    setVerified(res.data as Result);
    setRoles(Object.fromEntries(((ev.data ?? []) as { seq: number; actor_role: string }[]).map((e) => [e.seq, e.actor_role])));
  }, []);

  useEffect(() => {
    setTamper(null);
    setOpen(null);
    verify(specimen);
  }, [specimen, verify]);

  async function runTamper() {
    setBusy("tamper");
    setError(null);
    const res = await supabaseBrowser().rpc("tamper_demo", { p_specimen: specimen });
    setBusy("");
    if (res.error) return setError(errText(res.error));
    const t = res.data as Tamper;
    setTamper(t);
    setOpen(t.tampered_seq);
  }

  if (!options && !error) return <Loading label="Loading the audit trail" />;
  if (!options) return <ErrorState message={error ?? ""} onRetry={() => location.reload()} />;

  const view = tamper ?? verified;
  const code = verified?.code ?? options.find((o) => o.id === specimen)?.code ?? "";
  const rows = [...(view?.rows ?? [])].reverse().filter((r) => {
    if (filter === "all") return true;
    if (filter === "changed") return !r.ok;
    return roles[r.seq] === filter;
  });
  const tamperedRow = tamper?.rows.find((r) => r.seq === tamper.tampered_seq);

  return (
    <div className="mx-auto max-w-4xl">
      <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="label-mono text-pink">
            <span className="hidden sm:inline">Tamper-evident audit log</span>
            <span className="sm:hidden">Tamper-evident ledger</span>
          </p>
          <h1 className="mt-2 font-display text-4xl font-bold sm:text-5xl">Audit trail</h1>
        </div>
        <button
          type="button"
          onClick={() => {
            setTamper(null);
            verify(specimen);
          }}
          disabled={!!busy || !specimen}
          className="bg-accent inline-flex min-h-12 items-center justify-center gap-2 rounded-full px-7 font-semibold text-white shadow-[0_0_30px_rgba(237,36,157,0.45)] disabled:opacity-60"
        >
          <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
            <path d="M10 2l6 2.5v5c0 4-2.6 6.6-6 8-3.4-1.4-6-4-6-8v-5L10 2z" />
            <path d="M7 10l2 2 4-4" />
          </svg>
          {busy === "verify" ? "Checking" : "Verify journey"}
        </button>
      </header>

      <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-end">
        <div className="flex-1">
          <label htmlFor="audit-specimen" className="label-mono text-xs text-soft">
            Specimen
          </label>
          <select id="audit-specimen" value={specimen} onChange={(e) => setSpecimen(e.target.value)} className="mt-2 min-h-12 w-full rounded-[14px] border border-white/15 bg-navy px-4 text-white">
            {options.map((o) => (
              <option key={o.id} value={o.id}>
                {o.code}
              </option>
            ))}
          </select>
        </div>
        <button type="button" onClick={runTamper} disabled={!!busy || !specimen} className="min-h-12 rounded-full border border-rose/60 px-6 font-semibold text-rose disabled:opacity-50">
          {busy === "tamper" ? "Changing a copy" : "Tamper with a copy"}
        </button>
      </div>

      {error ? <p className="mt-4 rounded-[16px] border border-rose/40 bg-navy/70 p-3 text-sm text-rose">{error}</p> : null}

      <div className="mt-6 grid gap-4 md:grid-cols-2">
        {verified && !tamper ? (
          <div className={`flex items-center gap-4 rounded-[22px] border p-5 ${verified.ok ? "border-mint/70 bg-mint/10" : "border-rose/70 bg-rose/10"}`}>
            <span className={`grid h-11 w-11 shrink-0 place-items-center rounded-full ${verified.ok ? "bg-mint text-navy" : "bg-alarm text-white"}`} aria-hidden>
              {verified.ok ? "✓" : "!"}
            </span>
            <div className="min-w-0 flex-1">
              <p className={`font-semibold ${verified.ok ? "text-mint" : "text-rose"}`}>{verified.ok ? "Chain intact" : `Entry ${verified.first_bad_seq} does not match`}</p>
              <p className="text-sm text-soft">
                {code} · {verified.ok ? `Entries 1 to ${verified.checked} match their signed hashes.` : "The stored record differs from its signed hash."}
              </p>
            </div>
            <span className={`label-mono hidden rounded-full px-2.5 py-0.5 text-xs sm:inline ${verified.ok ? "bg-mint text-navy" : "bg-alarm text-white"}`}>
              {verified.ok ? "Intact" : "Tampered"}
            </span>
          </div>
        ) : null}
        {tamper ? (
          <div className="flex items-center gap-4 rounded-[22px] border border-rose/70 bg-[#5c1238]/60 p-5">
            <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-alarm font-bold text-white" aria-hidden>
              x
            </span>
            <div className="min-w-0 flex-1">
              <p className="font-semibold">Entry {tamper.tampered_seq} was changed</p>
              <p className="text-sm text-soft">
                {code} · {tamper.field === "temp_c" ? "Temperature" : "Time"} altered after sign-off. Entries {tamper.tampered_seq + 1} onward no longer link up. {tamper.note}
              </p>
            </div>
            <span className="label-mono hidden rounded-full bg-alarm px-2.5 py-0.5 text-xs text-white sm:inline">Tampered</span>
          </div>
        ) : null}
      </div>

      <section className="chamfer glass mt-6 rounded-[24px] p-4 sm:p-7">
        <div className="flex flex-col gap-3 border-b border-white/10 pb-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
            {FILTERS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => setFilter(f.key)}
                aria-pressed={filter === f.key}
                className={`min-h-11 rounded-full border px-4 text-sm ${filter === f.key ? "border-white/20 bg-white/15 text-white" : "border-white/10 bg-navy/60 text-soft"}`}
              >
                <span className="hidden sm:inline">{f.long}</span>
                <span className="sm:hidden">{f.short}</span>
              </button>
            ))}
          </div>
          <p className="label-mono text-xs text-soft">
            Showing {rows.length} of {view?.rows.length ?? 0} entries
          </p>
        </div>
        {busy === "verify" && !view ? (
          <Loading label="Checking the chain" />
        ) : rows.length === 0 ? (
          <p className="mt-5 text-soft">No entries match this filter.</p>
        ) : (
          <ul className="mt-5 grid gap-3">
            {rows.map((r) => {
              const isOpen = open === r.seq;
              const first = view?.first_bad_seq ?? null;
              // Every entry after the first bad one cannot be trusted, because each hash includes the one before.
              const state = r.state ?? (first !== null && r.seq > first ? "broken_link" : r.ok ? "ok" : "changed");
              const pending = r.seq > tick;
              const changed = !pending && state !== "ok";
              const temp = typeof r.payload?.temp_c === "number" ? `${(r.payload.temp_c as number).toFixed(1)} C` : null;
              return (
                <li key={r.seq} className={`rounded-[18px] border bg-navy/80 ${changed ? "border-rose/80" : "border-white/12"}`}>
                  <button type="button" onClick={() => setOpen(isOpen ? null : r.seq)} aria-expanded={isOpen} className="flex w-full items-center gap-3 px-4 py-4 text-left sm:px-5">
                    <span className="hidden sm:block">
                      <StatusIcon tone={changed ? "problem" : "verified"} />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:gap-3">
                      <span className="font-semibold">
                        Entry {r.seq}
                        <span className="hidden sm:inline"> · {r.label}</span>
                        <span className="sm:hidden"> · {clock(r.device_time)}</span>
                        <span className="ml-2 hidden text-sm font-normal text-soft sm:inline">{clock(r.device_time)}</span>
                      </span>
                      <span key={pending ? "p" : "d"} className={`label-mono inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs sm:ml-auto ${pending ? "bg-white/10 text-soft" : `tick-in ${changed ? "bg-alarm text-white" : "bg-mint text-navy"}`}`}>
                        <StatusIcon tone={changed ? "problem" : "verified"} size={12} inherit />
                        {pending ? "Checking" : state === "changed" ? `Entry ${r.seq} was changed` : state === "broken_link" ? "Broken link" : "Chain intact"}
                      </span>
                    </span>
                    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden fill="none" stroke="currentColor" strokeWidth="2" className={`shrink-0 text-soft transition-transform ${isOpen ? "rotate-180" : ""}`}>
                      <path d="M5 8l5 5 5-5" />
                    </svg>
                  </button>
                  {isOpen ? (
                    <div className="border-t border-white/10 px-4 py-4 sm:px-5">
                      {changed && tamper && r.seq === tamper.tampered_seq && tamperedRow ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="rounded-[14px] border border-white/12 p-4">
                            <p className="label-mono text-xs text-soft">Before</p>
                            <p className="mt-1">{show(tamper.field, tamper.before)}</p>
                            <p className="mt-1 break-all text-xs text-soft">Expected {r.stored_hash}</p>
                          </div>
                          <div className="rounded-[14px] border border-rose/50 p-4">
                            <p className="label-mono text-xs text-pink">After (flagged)</p>
                            <p className="mt-1">{show(tamper.field, tamper.after)}</p>
                            <p className="mt-1 break-all text-xs text-pink">Found {r.computed_hash}</p>
                          </div>
                        </div>
                      ) : state === "broken_link" ? (
                        <div className="grid gap-1 text-sm">
                          <p className="text-pink">
                            This entry comes after entry {first}, which no longer matches. Each hash includes the one before it, so this entry cannot be trusted either.
                          </p>
                          <p className="break-all text-xs text-soft">Hash {r.stored_hash}</p>
                        </div>
                      ) : changed ? (
                        <div className="grid gap-1 text-sm">
                          <p className="text-pink">This entry does not match its signed hash.</p>
                          <p className="break-all text-xs text-soft">Expected {r.stored_hash}</p>
                          <p className="break-all text-xs text-pink">Found {r.computed_hash}</p>
                        </div>
                      ) : (
                        <div className="grid gap-1 text-sm">
                          <p>
                            <span className="text-soft">Recorded by </span>
                            {roles[r.seq] ?? "system"}
                            {temp ? <span className="text-soft"> · Temperature {temp}</span> : null}
                          </p>
                          <p className="break-all text-xs text-soft">Hash {r.stored_hash}</p>
                          <p className={`text-xs ${changed ? "text-pink" : "text-mint"}`}>{changed ? "Does not match its signed hash." : "Matches its signed hash and the entry before it."}</p>
                        </div>
                      )}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}
