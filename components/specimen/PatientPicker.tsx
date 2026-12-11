"use client";

import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { Field, inputClass } from "@/components/ui/Field";
import { supabaseBrowser } from "@/lib/supabase/client";

export type PickedPatient = { code: string; name: string | null; age: number | null; sex: string | null; village: string | null };
type Found = PickedPatient & { same_name: number };

// Finds a patient by code or name, or creates one. A specimen is saved only with a confirmed code.
export default function PatientPicker({ value, onChange, locked }: { value: PickedPatient | null; onChange: (p: PickedPatient | null) => void; locked?: boolean }) {
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<Found[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState({ name: "", age: "", sex: "", village: "", phone: "" });

  async function find(e?: React.FormEvent) {
    e?.preventDefault();
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabaseBrowser().rpc("find_patients", { p_query: query.trim() });
    setBusy(false);
    if (err) return setError(err.message);
    setFound(data as Found[]);
  }

  async function create() {
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabaseBrowser().rpc("create_patient", {
      p_full_name: form.name,
      p_age: form.age ? Number(form.age) : null,
      p_sex: form.sex || null,
      p_village: form.village,
      p_phone: form.phone || null,
    });
    setBusy(false);
    if (err) return setError(err.message);
    const p = data as PickedPatient;
    onChange({ code: p.code, name: p.name, age: p.age, sex: p.sex, village: p.village });
    setCreating(false);
  }

  if (value) {
    return (
      <div className="rounded-2xl border border-mint/40 bg-mint/10 p-4">
        <p className="text-sm text-soft">Patient confirmed</p>
        <p className="mt-1 text-lg font-semibold">{value.name ? `${value.name}, ${value.code}` : value.code}</p>
        {value.age != null ? (
          <p className="text-sm text-soft">
            {value.age} years{value.sex ? `, ${value.sex}` : ""}
            {value.village ? `, ${value.village}` : ""}
          </p>
        ) : null}
        {!locked ? (
          <button type="button" onClick={() => onChange(null)} className="mt-3 min-h-11 rounded-full border border-white/20 px-5 font-semibold text-soft">
            Change patient
          </button>
        ) : null}
      </div>
    );
  }

  const sameName = (found ?? []).some((p) => p.same_name > 1);

  return (
    <div className="space-y-3">
      <div>
        <label htmlFor="patient-find" className="text-sm font-semibold">
          Patient
        </label>
        <p className="text-sm text-soft">Type the patient code from the card, or search by name.</p>
        <div className="mt-2 flex gap-2">
          <input
            id="patient-find"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") find(e);
            }}
            autoComplete="off"
            placeholder="PID-000123 or a name"
            className={inputClass}
          />
          <Button type="button" variant="glass" disabled={busy || query.trim().length < 2} onClick={() => find()}>
            Find
          </Button>
        </div>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-[#ffb3c0]">
          {error}
        </p>
      ) : null}
      {found ? (
        found.length === 0 ? (
          <p className="text-sm text-soft">No patient found. Check the code, or create a new patient.</p>
        ) : (
          <div>
            {sameName ? (
              <p role="status" className="mb-2 rounded-xl border border-amber/40 bg-amber/10 p-3 text-sm text-amber">
                Another patient with this name exists. Confirm by code.
              </p>
            ) : null}
            <ul className="grid gap-2">
              {found.map((p) => (
                <li key={p.code}>
                  <button
                    type="button"
                    onClick={() => onChange(p)}
                    className="flex min-h-12 w-full flex-wrap items-center justify-between gap-x-3 rounded-[12px] border border-white/15 bg-white/5 px-4 py-2 text-left hover:border-white/40"
                  >
                    <span className="font-semibold">
                      {p.name}, {p.code}
                    </span>
                    <span className="text-sm text-soft">
                      {p.age != null ? `${p.age} years` : "Age not recorded"}
                      {p.village ? `, ${p.village}` : ""}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )
      ) : null}
      {!creating ? (
        <button type="button" onClick={() => setCreating(true)} className="min-h-11 rounded-full border border-white/20 px-5 font-semibold text-soft">
          Create new patient
        </button>
      ) : (
        <div className="space-y-3 rounded-2xl border border-white/15 p-4">
          <p className="font-semibold">New patient</p>
          <Field label="Full name" htmlFor="np-name">
            <input id="np-name" value={form.name} maxLength={80} onChange={(e) => setForm({ ...form, name: e.target.value })} className={inputClass} />
          </Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Age in years" htmlFor="np-age">
              <input id="np-age" type="number" min="0" max="120" inputMode="numeric" value={form.age} onChange={(e) => setForm({ ...form, age: e.target.value })} className={inputClass} />
            </Field>
            <Field label="Sex" htmlFor="np-sex">
              <select id="np-sex" value={form.sex} onChange={(e) => setForm({ ...form, sex: e.target.value })} className={inputClass}>
                <option value="" className="bg-navy">Pick one</option>
                <option value="female" className="bg-navy">Female</option>
                <option value="male" className="bg-navy">Male</option>
                <option value="other" className="bg-navy">Other</option>
              </select>
            </Field>
          </div>
          <Field label="Village" htmlFor="np-village">
            <input id="np-village" value={form.village} maxLength={60} onChange={(e) => setForm({ ...form, village: e.target.value })} className={inputClass} />
          </Field>
          <Field label="Phone, optional" htmlFor="np-phone" hint="Kept on the server for patient messages. Never shown on any screen.">
            <input id="np-phone" type="tel" inputMode="tel" value={form.phone} maxLength={30} onChange={(e) => setForm({ ...form, phone: e.target.value })} className={inputClass} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={busy} onClick={create}>
              {busy ? "Saving" : "Create and issue a code"}
            </Button>
            <button type="button" onClick={() => setCreating(false)} className="min-h-11 rounded-full border border-white/20 px-5 font-semibold text-soft">
              Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
