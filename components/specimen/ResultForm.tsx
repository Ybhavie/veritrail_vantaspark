"use client";

import { useState } from "react";
import ResultBanner from "@/components/app/ResultBanner";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { useAction } from "@/lib/actions";

// Records a test result. The database checks the lab owns the specimen and that it was accepted.
export default function ResultForm({ specimenId, version }: { specimenId: string; version: number }) {
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState("");
  const [note, setNote] = useState("");
  const [tube, setTube] = useState("");
  const { run, busy, outcome, clear } = useAction("record_result");
  const ready = value.trim().length > 0 && tube.trim().length > 0;

  async function save() {
    clear();
    const text = [`${value.trim()}${unit.trim() ? ` ${unit.trim()}` : ""}`, note.trim()].filter(Boolean).join(". ");
    await run({
      p_specimen: specimenId,
      p_result: text,
      p_expected_version: version,
      p_device_time: new Date().toISOString(),
      p_patient_code: tube.trim().toUpperCase(),
    });
  }

  return (
    <div className="mt-4 space-y-3">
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
      <div className="grid gap-3 sm:grid-cols-[1fr_8rem]">
        <div>
          <label htmlFor={`${specimenId}-value`} className="text-sm text-soft">Result value</label>
          <input id={`${specimenId}-value`} value={value} maxLength={120} onChange={(e) => setValue(e.target.value)} className={inputClass} />
        </div>
        <div>
          <label htmlFor={`${specimenId}-unit`} className="text-sm text-soft">Unit</label>
          <input id={`${specimenId}-unit`} value={unit} maxLength={20} placeholder="g/dL" onChange={(e) => setUnit(e.target.value)} className={inputClass} />
        </div>
      </div>
      <div>
        <label htmlFor={`${specimenId}-rnote`} className="text-sm text-soft">Short note, optional</label>
        <input id={`${specimenId}-rnote`} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className={inputClass} />
      </div>
      <Button disabled={busy || !ready} onClick={save}>
        {busy ? "Saving" : "Save result"}
      </Button>
      {!ready ? <p className="text-sm text-soft">{!tube.trim() ? "Type the patient code from the tube label to save." : "Enter the result value to save."}</p> : null}
      <ResultBanner outcome={outcome} onClose={clear} />
    </div>
  );
}
