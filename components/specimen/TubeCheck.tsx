"use client";

import { useState } from "react";
import ResultBanner from "@/components/app/ResultBanner";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { callRpc, type Outcome } from "@/lib/actions";
import type { TestProfile } from "@/lib/profiles";

const CAPS = ["Lavender", "Grey", "Gold", "Red", "White", "Blue", "Green"];
const TUBES = ["EDTA tube", "Fluoride tube", "Serum gel tube", "Plain tube", "Sterile sputum container", "Citrate tube", "Heparin tube"];

// The lab says what it sees. A mismatch raises an alert for the supervisor.
export default function TubeCheck({ specimenId, profile }: { specimenId: string; profile?: TestProfile }) {
  const [cap, setCap] = useState("");
  const [tube, setTube] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  async function check() {
    setBusy(true);
    setOutcome(await callRpc("confirm_tube", { p_specimen: specimenId, p_cap: cap, p_tube: tube }));
    setBusy(false);
  }
  return (
    <div className="mt-4 space-y-3 rounded-2xl border border-white/10 p-4">
      <p className="text-sm text-soft">Check the tube before you decide{profile ? `. This test needs a ${profile.tube_type} with a ${profile.cap_colour} cap.` : "."}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label htmlFor={`${specimenId}-cap`} className="text-sm text-soft">Cap colour you see</label>
          <select id={`${specimenId}-cap`} value={cap} onChange={(e) => setCap(e.target.value)} className={inputClass}>
            <option value="" className="bg-navy">Pick a colour</option>
            {CAPS.map((c) => <option key={c} value={c} className="bg-navy">{c}</option>)}
          </select>
        </div>
        <div>
          <label htmlFor={`${specimenId}-tubetype`} className="text-sm text-soft">Tube you see</label>
          <select id={`${specimenId}-tubetype`} value={tube} onChange={(e) => setTube(e.target.value)} className={inputClass}>
            <option value="" className="bg-navy">Pick a tube</option>
            {TUBES.map((t) => <option key={t} value={t} className="bg-navy">{t}</option>)}
          </select>
        </div>
      </div>
      <Button variant="ghost" disabled={busy || !cap || !tube} onClick={check}>
        {busy ? "Checking" : "Confirm tube"}
      </Button>
      {!cap || !tube ? <p className="text-sm text-soft">Pick the cap colour and the tube to confirm.</p> : null}
      <ResultBanner outcome={outcome} onClose={() => setOutcome(null)} />
    </div>
  );
}
