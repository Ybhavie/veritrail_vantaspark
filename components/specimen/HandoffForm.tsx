"use client";

import { useState } from "react";
import ResultBanner from "@/components/app/ResultBanner";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { useAction } from "@/lib/actions";
import { fromLocalInput, localInputValue } from "@/lib/time";

// One confirmation step of a handoff: send, pick up, hand over or receive.
export default function HandoffForm({
  specimenId,
  event,
  label,
  version,
  askTemp = true,
}: {
  specimenId: string;
  event: "dispatched" | "picked_up" | "delivered" | "received";
  label: string;
  version: number;
  askTemp?: boolean;
}) {
  const [temp, setTemp] = useState("5");
  const [earlier, setEarlier] = useState(false);
  const [at, setAt] = useState(localInputValue());
  const [note, setNote] = useState("");
  const { run, busy, outcome, clear } = useAction("record_handoff");
  const idBase = `${specimenId}-${event}`;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    clear();
    await run({
      p_specimen: specimenId,
      p_event: event,
      p_device_time: earlier ? fromLocalInput(at) : new Date().toISOString(),
      p_temp_c: askTemp && temp !== "" ? Number(temp) : null,
      p_note: note || null,
      p_expected_version: null,
    });
  }

  return (
    <form onSubmit={submit} className="mt-3 space-y-3" data-version={version}>
      <div className="flex flex-wrap items-end gap-3">
        {askTemp ? (
          <div className="w-32">
            <label htmlFor={`${idBase}-temp`} className="label-mono mb-1 block text-soft">
              Cool box C
            </label>
            <input id={`${idBase}-temp`} type="number" step="0.1" inputMode="decimal" value={temp} onChange={(e) => setTemp(e.target.value)} className={inputClass} />
          </div>
        ) : null}
        <div className="min-w-40 flex-1">
          <label htmlFor={`${idBase}-note`} className="label-mono mb-1 block text-soft">
            Note, optional
          </label>
          <input id={`${idBase}-note`} value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} className={inputClass} />
        </div>
        <Button type="submit" disabled={busy}>
          {busy ? "Saving" : label}
        </Button>
      </div>
      <label className="flex min-h-11 items-center gap-3 text-sm text-soft">
        <input type="checkbox" checked={earlier} onChange={(e) => setEarlier(e.target.checked)} className="h-5 w-5 accent-pink" />
        This happened earlier, for example while offline
      </label>
      {earlier ? (
        <div className="max-w-xs">
          <label htmlFor={`${idBase}-at`} className="label-mono mb-1 block text-soft">
            When
          </label>
          <input id={`${idBase}-at`} type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} className={inputClass} />
        </div>
      ) : null}
      <ResultBanner outcome={outcome} onClose={clear} />
    </form>
  );
}
