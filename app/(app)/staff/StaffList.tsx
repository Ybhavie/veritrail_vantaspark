"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { ErrorState, Loading } from "@/components/ui/States";
import { supabaseBrowser } from "@/lib/supabase/client";

type Staff = { id: string; staff_id: string; name: string; role: string; centre: string | null; demo: boolean };
type Facility = { id: string; name: string; kind: string };
const ROLE = { nurse: "Nurse", courier: "Courier", lab: "Laboratory", supervisor: "Supervisor" } as const;

export default function StaffList() {
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [facilities, setFacilities] = useState<Facility[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [role, setRole] = useState<keyof typeof ROLE>("nurse");
  const [centre, setCentre] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(() => {
    const sb = supabaseBrowser();
    sb.rpc("list_staff").then(({ data, error: e }: { data: unknown; error: { message: string } | null }) => (e ? setError(e.message) : setStaff((data as Staff[]) ?? [])));
    sb.from("facilities").select("id, name, kind").order("name").then(({ data }: { data: Facility[] | null }) => setFacilities(data ?? []));
  }, []);
  useEffect(load, [load]);

  const needs = role === "nurse" ? "centre" : role === "lab" ? "lab" : null;
  const places = facilities.filter((f) => f.kind === needs);
  async function create() {
    setBusy(true);
    const res = await fetch("/api/staff", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ name, role, centre }) });
    const j = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
    setMsg({ ok: !!j.ok, text: j.message ?? "Something went wrong." });
    setBusy(false);
    if (j.ok) { setName(""); load(); }
  }

  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!staff) return <Loading label="Loading staff" />;
  return (
    <div className="roomy mx-auto max-w-3xl">
      <p className="label-mono text-soft">Supervisor</p>
      <h1 className="mt-2 font-display text-3xl font-bold">Staff</h1>
      <section className="chamfer glass mt-5 rounded-[24px] p-4 sm:p-6">
        <h2 className="font-display text-xl font-semibold">Create staff ID</h2>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="s-name" className="text-sm text-soft">Full name</label>
            <input id="s-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} className={inputClass} />
          </div>
          <div>
            <label htmlFor="s-role" className="text-sm text-soft">Role</label>
            <select id="s-role" value={role} onChange={(e) => { setRole(e.target.value as keyof typeof ROLE); setCentre(""); }} className={inputClass}>
              {Object.entries(ROLE).map(([k, v]) => <option key={k} value={k} className="bg-navy">{v}</option>)}
            </select>
          </div>
          {needs ? (
            <div>
              <label htmlFor="s-centre" className="text-sm text-soft">{needs === "centre" ? "Health centre" : "Lab"}</label>
              <select id="s-centre" value={centre} onChange={(e) => setCentre(e.target.value)} className={inputClass}>
                <option value="" className="bg-navy">Pick one</option>
                {places.map((f) => <option key={f.id} value={f.id} className="bg-navy">{f.name}</option>)}
              </select>
            </div>
          ) : null}
        </div>
        <Button className="mt-4" disabled={busy || name.trim().length < 2 || (!!needs && !centre)} onClick={create}>{busy ? "Creating" : "Create staff ID"}</Button>
        {name.trim().length < 2 || (needs && !centre) ? <p className="mt-2 text-sm text-soft">Enter the name{needs ? ` and pick the ${needs === "centre" ? "health centre" : "lab"}` : ""} to continue.</p> : null}
        {msg ? <p role="status" className={`mt-3 text-sm ${msg.ok ? "text-mint" : "text-rose"}`}>{msg.text}</p> : null}
      </section>
      <section className="chamfer glass mt-5 rounded-[24px] p-4 sm:p-6">
        <ul className="divide-y divide-white/10">
          {staff.map((s) => (
            <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
              <span><span className="font-mono font-semibold">{s.staff_id}</span> {s.name}</span>
              <span className="text-soft">{ROLE[s.role as keyof typeof ROLE] ?? s.role}{s.centre ? `, ${s.centre}` : ""}{s.demo ? ", demo" : ""}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
