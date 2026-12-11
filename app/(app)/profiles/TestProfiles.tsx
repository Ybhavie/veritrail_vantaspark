"use client";

import { useState } from "react";
import ResultBanner from "@/components/app/ResultBanner";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { ErrorState, Loading } from "@/components/ui/States";
import { useProfile } from "@/components/app/ProfileContext";
import { callRpc, type Outcome } from "@/lib/actions";
import { PROFILE_NOTE, useProfiles, type TestProfile } from "@/lib/profiles";

const NUM: { key: keyof TestProfile; label: string }[] = [
  { key: "min_volume_ml", label: "Minimum ml" },
  { key: "temp_min", label: "Lowest C" },
  { key: "temp_max", label: "Highest C" },
  { key: "max_hours", label: "Hours to lab" },
];

function Row({ p, canEdit, onSaved }: { p: TestProfile; canEdit: boolean; onSaved: () => void }) {
  const [edit, setEdit] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const val = (k: keyof TestProfile) => form[k] ?? String(p[k]);
  async function save() {
    setBusy(true);
    const changes: Record<string, unknown> = { tube_type: val("tube_type"), cap_colour: val("cap_colour") };
    for (const n of NUM) changes[n.key] = Number(val(n.key));
    for (const b of ["cold_store", "same_day", "fasting"] as const) changes[b] = val(b) === "true";
    const res = await callRpc("update_test_profile", { p_test: p.test_type, p_changes: changes });
    setOutcome(res);
    setBusy(false);
    if (res.ok) {
      setEdit(false);
      onSaved();
    }
  }
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">{p.test_type}</p>
          <p className="text-sm text-soft">
            {p.tube_type}, {p.cap_colour} cap, at least {p.min_volume_ml} ml. {p.temp_min} to {p.temp_max} C
            {p.cold_store ? ", cold store" : ""}. Lab within {p.max_hours} hours{p.same_day ? ", same day" : ""}
            {p.fasting ? ". Fasting" : ""}.
          </p>
          <p className="text-sm text-soft">Result: {p.params.map((x) => `${x.name} (${x.unit})`).join(", ")}</p>
        </div>
        {canEdit ? (
          <Button variant="glass" onClick={() => setEdit((e) => !e)}>
            {edit ? "Close" : "Edit"}
          </Button>
        ) : null}
      </div>
      {edit ? (
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(["tube_type", "cap_colour"] as const).map((k) => (
            <div key={k}>
              <label htmlFor={`${p.test_type}-${k}`} className="text-sm text-soft">{k === "tube_type" ? "Tube" : "Cap colour"}</label>
              <input id={`${p.test_type}-${k}`} value={val(k)} onChange={(e) => setForm((f) => ({ ...f, [k]: e.target.value }))} className={inputClass} />
            </div>
          ))}
          {NUM.map((n) => (
            <div key={n.key}>
              <label htmlFor={`${p.test_type}-${n.key}`} className="text-sm text-soft">{n.label}</label>
              <input id={`${p.test_type}-${n.key}`} type="number" step="0.1" inputMode="decimal" value={val(n.key)} onChange={(e) => setForm((f) => ({ ...f, [n.key]: e.target.value }))} className={inputClass} />
            </div>
          ))}
          {(["cold_store", "same_day", "fasting"] as const).map((k) => (
            <label key={k} className="flex min-h-11 items-center gap-3 text-sm text-soft">
              <input type="checkbox" checked={val(k) === "true"} onChange={(e) => setForm((f) => ({ ...f, [k]: String(e.target.checked) }))} className="h-5 w-5 accent-pink" />
              {k === "cold_store" ? "Needs the cold store" : k === "same_day" ? "Same day only" : "Fasting needed"}
            </label>
          ))}
          <div className="sm:col-span-2">
            <Button disabled={busy} onClick={save}>{busy ? "Saving" : "Save profile"}</Button>
          </div>
        </div>
      ) : null}
      <ResultBanner outcome={outcome} onClose={() => setOutcome(null)} />
    </li>
  );
}

export default function TestProfiles() {
  const profile = useProfile();
  const { profiles, error, reload } = useProfiles();
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!profiles) return <Loading label="Loading test profiles" />;
  const canEdit = profile.role === "supervisor";
  return (
    <div className="roomy mx-auto max-w-3xl">
      <p className="label-mono text-soft">Test profiles</p>
      <h1 className="mt-2 font-display text-3xl font-bold">Tubes, limits and result fields</h1>
      <p role="note" className="mt-3 rounded-2xl border border-amber/40 bg-amber/10 p-4 text-sm text-amber">{PROFILE_NOTE}</p>
      <section className="chamfer glass mt-5 rounded-[24px] p-4 sm:p-6">
        <ul className="divide-y divide-white/10">
          {Object.values(profiles).map((p) => (
            <Row key={p.test_type} p={p} canEdit={canEdit} onSaved={reload} />
          ))}
        </ul>
      </section>
    </div>
  );
}
