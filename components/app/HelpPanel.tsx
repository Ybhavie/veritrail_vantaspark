"use client";

import { useState } from "react";
import type { Role } from "@/lib/demo";

const TIPS: Record<Role, string[]> = {
  nurse: ["Check the patient code first.", "Pick the test to see the tube and cap colour.", "Pack samples going to one lab into one bundle."],
  courier: ["Scan or type the bundle code once to pick up every tube.", "Enter the cool box temperature at every pickup and hand over.", "Hand a bundle to another courier only when both of you confirm."],
  lab: ["Confirm receipt only when the tube is in your hands.", "Check the cap colour and tube before you accept.", "Reject with a reason so the centre can collect again."],
  supervisor: ["Resolve open exceptions with a written reason.", "Authorise a report only when every gate check passes.", "Use Verify journey to check that a record has not been changed."],
};

// Placeholder for a future help assistant. Static tips only: no chat, no input, no network calls.
export default function HelpPanel({ role }: { role: Role }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="no-print fixed bottom-4 right-4 z-30 flex flex-col items-end gap-2">
      {open ? (
        <section role="dialog" aria-label="Help assistant" className="glass-solid w-72 rounded-3xl p-4 text-sm shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold">Help assistant is coming soon.</p>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close help" className="-mr-1 -mt-1 flex h-11 w-11 items-center justify-center rounded-full hover:bg-white/10">X</button>
          </div>
          <p className="mt-1 text-soft">It will guide staff through registering, handing over and verifying samples.</p>
          <ul className="mt-3 list-disc space-y-1 pl-5">
            {TIPS[role].map((t) => <li key={t}>{t}</li>)}
          </ul>
        </section>
      ) : null}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="glass-solid min-h-11 rounded-full px-4 text-sm font-semibold shadow-lg">
        Help assistant (coming soon)
      </button>
    </div>
  );
}
