"use client";

import { useState } from "react";
import ResultBanner from "@/components/app/ResultBanner";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { useAction } from "@/lib/actions";
import type { TestProfile } from "@/lib/profiles";

// The fields come from the test profile. The database refuses a missing value, a wrong unit,
// the wrong test or another patient's code.
export default function ResultForm({ specimenId, version, testType, profile }: { specimenId: string; version: number; testType: string; profile?: TestProfile }) {
  const params = profile?.params ?? [];
  const [values, setValues] = useState<Record<string, string>>({});
  const [note, setNote] = useState("");
  const [tube, setTube] = useState("");
  const { run, busy, outcome, clear } = useAction("record_result");
  const missing = params.filter((p) => !(values[p.name] ?? "").trim());
  const ready = !!profile && missing.length === 0 && tube.trim().length > 0;

  async function save() {
    clear();
    await run({
      p_specimen: specimenId,
      p_result: note.trim(),
      p_expected_version: version,
      p_device_time: new Date().toISOString(),
      p_patient_code: tube.trim().toUpperCase(),
      p_test_type: testType,
      p_values: Object.fromEntries(params.map((p) => [p.name, { value: (values[p.name] ?? "").trim(), unit: p.unit }])),
    });
  }

  if (!profile) return <p className="mt-4 text-sm text-soft">Loading the result fields for {testType}.</p>;
  return (
    <div className="mt-4 space-y-3">
      <p className="text-sm text-soft">Result for {testType}</p>
      <div>
        <label htmlFor={`${specimenId}-tube`} className="text-sm text-soft">Patient code on the tube</label>
        <input
          id={`${specimenId}-tube`}
          value={tube}
          maxLength={20}
          autoComplete="off"
          placeholder="PID-000123"
          onChange={(e) => setTube(e.target.value.toUpperCase())}
          className={inputClass}
        />
      </div>
      {params.map((p, i) => (
        <div key={p.name}>
          <label htmlFor={`${specimenId}-v${i}`} className="text-sm text-soft">
            {p.name} <span className="text-faint">({p.unit})</span>
          </label>
          <input
            id={`${specimenId}-v${i}`}
            value={values[p.name] ?? ""}
            maxLength={60}
            onChange={(e) => setValues((v) => ({ ...v, [p.name]: e.target.value }))}
            className={inputClass}
          />
        </div>
      ))}
      <div>
        <label htmlFor={`${specimenId}-rnote`} className="text-sm text-soft">Short note, optional</label>
        <input id={`${specimenId}-rnote`} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className={inputClass} />
      </div>
      <Button disabled={busy || !ready} onClick={save}>
        {busy ? "Saving" : "Save result"}
      </Button>
      {!ready ? (
        <p className="text-sm text-soft">
          {!tube.trim() ? "Type the patient code from the tube label to save." : `Enter ${missing.map((m) => m.name).join(", ")} to save.`}
        </p>
      ) : null}
      <ResultBanner outcome={outcome} onClose={clear} />
    </div>
  );
}
