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
  // Simulated attachment: only the file name and size stay in this page. Nothing is read, uploaded or stored.
  const [pdf, setPdf] = useState<{ name: string; size: number } | null>(null);
  const [pdfNote, setPdfNote] = useState<string | null>(null);
  function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!f.name.toLowerCase().endsWith(".pdf") || (f.type && f.type !== "application/pdf")) return setPdfNote("Only PDF files can be attached.");
    if (f.size > 5 * 1024 * 1024) return setPdfNote("The file is larger than 5 MB.");
    setPdfNote(null);
    setPdf({ name: f.name, size: f.size });
  }
  const missing = params.filter((p) => !(values[p.name] ?? "").trim());
  const ready = !!profile && missing.length === 0 && tube.trim().length > 0;

  async function save() {
    clear();
    const res = await run({
      p_specimen: specimenId,
      p_result: note.trim(),
      p_expected_version: version,
      p_device_time: new Date().toISOString(),
      p_patient_code: tube.trim().toUpperCase(),
      p_test_type: testType,
      p_values: Object.fromEntries(params.map((p) => [p.name, { value: (values[p.name] ?? "").trim(), unit: p.unit }])),
    });
    if (res?.ok) setPdf(null);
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
      <div>
        <label htmlFor={`${specimenId}-pdf`} className="text-sm text-soft">Attach report PDF (simulated)</label>
        <input id={`${specimenId}-pdf`} type="file" accept=".pdf,application/pdf" onChange={pick} className={inputClass} />
        {pdfNote ? <p className="mt-1 text-sm text-amber">{pdfNote}</p> : null}
        {pdf ? (
          <div className="mt-2 flex flex-wrap items-center gap-3 rounded-2xl border border-white/10 p-3 text-sm">
            <span className="font-mono">{pdf.name}</span>
            <span className="text-soft">{(pdf.size / 1024).toFixed(0)} KB</span>
            <button type="button" onClick={() => setPdf(null)} className="min-h-11 rounded-full border border-white/15 px-3">Remove</button>
            <span className="w-full text-soft">Simulated attachment: the file is not uploaded or stored.</span>
          </div>
        ) : null}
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
