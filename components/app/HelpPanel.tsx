"use client";

import { useEffect, useRef, useState } from "react";
import type { Role } from "@/lib/demo";

type QA = [string, string];

// Scripted answers only. No text box, no network calls: every reply is written here.
const SCRIPT: Record<Role, QA[]> = {
  nurse: [
    ["How do I register a sample?", "Open New specimen, find the patient by code or name, pick the test and the lab, then save. Print the label and stick it on the tube."],
    ["What does the cap colour mean?", "Each test needs a set tube. When you pick the test, the form shows the tube type and cap colour, for example a Grey cap Fluoride tube for fasting blood sugar."],
    ["What if two patients have the same name?", "Search shows both, each with its own code, age and village. Confirm the code with the patient before you save."],
    ["How do I pack a bundle?", "On My specimens, tick the tubes going to the same lab, enter the cool box temperature and tap Pack. Print the bundle label."],
    ["Why was my sample rejected?", "The lab gives a reason, such as too little blood. You will see a recollection request, and the patient gets a simulated message to come back."],
    ["How do I open a patient's record book?", "Open Record book, type the patient code and confirm their age or village with them in person. Every open is logged."],
  ],
  courier: [
    ["How do I pick up a bundle?", "Type or scan the bundle code once, enter the cool box temperature and tap Pick up bundle. Every tube inside moves with it."],
    ["What temperature should the box be?", "Most tests need 2 to 8 C. A reading outside the range is still saved, and an alert goes to the supervisor."],
    ["Can I use a comma in the temperature?", "Yes. 4,5 and 4.5 are both read as 4.5 C. The sensor button fills a simulated reading for the demo."],
    ["How do I hand a bundle to another courier?", "Pick the courier and the meeting point, then tap Hand over. It only counts when the other courier confirms too."],
    ["Why can I not see patient names?", "Couriers never see patient details. You only need the sample and bundle codes."],
    ["What if I tap twice?", "Nothing happens twice. A repeated scan or tap is recognised and changes nothing."],
  ],
  lab: [
    ["How do I receive a bundle?", "Open Bundles to check, tick every tube you are holding and confirm. Tubes left unticked are reported missing."],
    ["What does the cap colour check do?", "Before you accept a sample, confirm the cap colour and tube. If they do not match the test, an alert is raised."],
    ["How do I reject a sample?", "On Inspect, pick a reason such as too little blood. The centre is asked to collect again and the patient gets a simulated message."],
    ["Why was my result refused?", "A result is refused if a value is missing, the unit is wrong, the test does not match, or the patient code on the tube is different."],
    ["Can I attach the report PDF?", "Only as a simulation for now. The file name shows on screen, and nothing is uploaded or stored."],
    ["Who signs off the report?", "A supervisor authorises it, and only when every gate check passes."],
  ],
  supervisor: [
    ["Why was my report refused?", "The gate lists every failing check, for example an open alert, an unconfirmed handoff, or a result that does not match the sample."],
    ["How do I close an exception?", "Open Exceptions, read the alert and resolve it with a written reason. Others can read the reason later."],
    ["How do I settle a conflict?", "Open Conflicts, compare both records side by side and choose one with a reason. Both records stay in the history."],
    ["How do I check a record was not changed?", "Open Audit trail, pick a sample and press Verify journey. Every entry is checked against the one before it."],
    ["What does Tamper with a copy show?", "It changes a copy, never the real record, to show that the changed entry and every later one stop matching."],
    ["Where are the patient messages?", "In Outbox. They are simulated: nothing is sent, and phone numbers stay hidden."],
  ],
};

type Msg = { from: "you" | "bot"; text: string };

export default function HelpPanel({ role }: { role: Role }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [thinking, setThinking] = useState(false);
  const [typed, setTyped] = useState<string | null>(null);
  const timers = useRef<number[]>([]);
  const end = useRef<HTMLDivElement>(null);

  useEffect(() => () => timers.current.forEach((t) => clearTimeout(t)), []);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "nearest" });
  }, [msgs, typed, thinking]);

  function ask([q, a]: QA) {
    if (thinking || typed !== null) return;
    setMsgs((m) => [...m, { from: "you", text: q }]);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setMsgs((m) => [...m, { from: "bot", text: a }]);
      return;
    }
    setThinking(true);
    timers.current.push(window.setTimeout(() => {
      setThinking(false);
      let n = 0;
      const step = () => {
        n += 3;
        if (n >= a.length) { setTyped(null); setMsgs((m) => [...m, { from: "bot", text: a }]); return; }
        setTyped(a.slice(0, n));
        timers.current.push(window.setTimeout(step, 18));
      };
      step();
    }, 700));
  }
  function clear() {
    timers.current.forEach((t) => clearTimeout(t));
    timers.current = [];
    setMsgs([]); setThinking(false); setTyped(null);
  }

  const busy = thinking || typed !== null;
  return (
    <div className="no-print fixed bottom-4 right-4 z-30 flex flex-col items-end gap-2">
      {open ? (
        <section role="dialog" aria-label="Demo assistant" className="glass-solid flex max-h-[70vh] w-80 flex-col rounded-3xl p-4 text-sm shadow-xl">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-semibold">Demo assistant (scripted)</p>
              <p className="text-xs text-soft">Answers are written in advance. Tap a question.</p>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Close assistant" className="-mr-1 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full hover:bg-white/10">X</button>
          </div>
          <div aria-live="polite" className="mt-3 min-h-0 flex-1 space-y-2 overflow-y-auto">
            {msgs.map((m, i) => (
              <p key={i} className={`rounded-2xl px-3 py-2 ${m.from === "you" ? "ml-8 bg-white/10" : "mr-4 bg-iris/20"}`}>{m.text}</p>
            ))}
            {thinking ? (
              <p className="mr-4 inline-flex gap-1 rounded-2xl bg-iris/20 px-3 py-3" aria-label="Thinking">
                <span className="dot-blink h-1.5 w-1.5 rounded-full bg-white" />
                <span className="dot-blink h-1.5 w-1.5 rounded-full bg-white [animation-delay:150ms]" />
                <span className="dot-blink h-1.5 w-1.5 rounded-full bg-white [animation-delay:300ms]" />
              </p>
            ) : null}
            {typed !== null ? <p className="mr-4 rounded-2xl bg-iris/20 px-3 py-2">{typed}</p> : null}
            <div ref={end} />
          </div>
          <ul className="mt-3 grid gap-1">
            {SCRIPT[role].map((qa) => (
              <li key={qa[0]}>
                <button type="button" disabled={busy} onClick={() => ask(qa)} className="min-h-11 w-full rounded-2xl border border-white/10 px-3 text-left hover:bg-white/10 disabled:opacity-60">
                  {qa[0]}
                </button>
              </li>
            ))}
          </ul>
          {msgs.length ? (
            <button type="button" onClick={clear} className="mt-2 min-h-11 self-start rounded-full border border-white/15 px-4">Clear</button>
          ) : null}
        </section>
      ) : null}
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="glass-solid min-h-11 rounded-full px-4 text-sm font-semibold shadow-lg">
        Demo assistant (scripted)
      </button>
    </div>
  );
}
