"use client";

import { useState } from "react";
import ResultBanner from "@/components/app/ResultBanner";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { useAction } from "@/lib/actions";

const REASONS = [
  { code: "too_little_blood", label: "Too little blood" },
  { code: "too_warm", label: "Too warm" },
  { code: "leaking", label: "Leaking" },
  { code: "too_late", label: "Too late" },
] as const;

export default function DecisionPanel({ specimenId, version }: { specimenId: string; version: number }) {
  const [reason, setReason] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const { run, busy, outcome, clear } = useAction("lab_decision");

  async function decide(decision: "accepted" | "rejected") {
    clear();
    await run({
      p_specimen: specimenId,
      p_decision: decision,
      p_expected_version: version,
      p_reason: decision === "rejected" ? reason : null,
      p_note: note || null,
      p_device_time: new Date().toISOString(),
    });
  }

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap gap-2">
        <Button variant="success" disabled={busy} onClick={() => decide("accepted")}>
          Accept
        </Button>
      </div>
      <fieldset>
        <legend className="label-mono mb-2 text-soft">Or reject because</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup">
          {REASONS.map((r) => (
            <button
              key={r.code}
              type="button"
              role="radio"
              aria-checked={reason === r.code}
              onClick={() => setReason(reason === r.code ? null : r.code)}
              className={`min-h-11 rounded-full border px-4 text-sm font-semibold transition ${
                reason === r.code ? "border-rose bg-rose/20 text-white" : "border-white/20 text-soft hover:text-white"
              }`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <label htmlFor={`${specimenId}-dnote`} className="label-mono mb-1 block text-soft">
            Note, optional
          </label>
          <input id={`${specimenId}-dnote`} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} className={inputClass} />
        </div>
        <Button variant="danger" disabled={busy || !reason} onClick={() => decide("rejected")}>
          Reject
        </Button>
        {!reason ? <p className="text-sm text-soft">Pick a reason to reject.</p> : null}
      </div>
      <ResultBanner outcome={outcome} onClose={clear} />
    </div>
  );
}
