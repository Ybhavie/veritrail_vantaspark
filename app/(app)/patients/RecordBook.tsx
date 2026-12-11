"use client";

import { useState } from "react";
import { useProfile } from "@/components/app/ProfileContext";
import { Button } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { supabaseBrowser } from "@/lib/supabase/client";
import { clock } from "@/lib/types";

type Spec = { code: string; test: string; centre: string; collected_at: string; status: string; authorised: boolean; values: Record<string, { value: string; unit: string }> | null };
type Book = { ok: boolean; message?: string; code: string; name: string; age: number; sex: string; village: string; consent: boolean; history_hidden: boolean; specimens: Spec[] };

// Opens a returning patient's record book. A nurse needs the code plus a second check.
// Every open and every refusal is logged for the supervisor.
export default function RecordBook() {
  const me = useProfile();
  const sup = me.role === "supervisor";
  const [code, setCode] = useState("");
  const [check, setCheck] = useState<"age" | "village">("age");
  const [value, setValue] = useState("");
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [book, setBook] = useState<Book | null>(null);
  async function open() {
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("open_record_book", { p_code: code, p_check: sup ? "" : check, p_value: value, p_consent: consent });
    setBook(error ? ({ ok: false, message: error.message } as Book) : (data as Book));
    setBusy(false);
  }
  const ready = code.trim().length >= 4 && (sup || value.trim().length > 0);
  return (
    <div className="roomy mx-auto max-w-3xl">
      <p className="label-mono text-soft">{sup ? "Supervisor" : me.facility_name ?? "Nurse"}</p>
      <h1 className="mt-2 font-display text-3xl font-bold">Patient record book</h1>
      <p className="mt-2 text-soft">Has this patient been tested before? Type their code{sup ? "" : " and confirm one detail with them in person"}. Every open is logged.</p>
      <section className="chamfer glass mt-5 rounded-[24px] p-4 sm:p-6">
        <div className="grid gap-3 sm:grid-cols-3">
          <div>
            <label htmlFor="rb-code" className="text-sm text-soft">Patient code</label>
            <input id="rb-code" value={code} placeholder="PID-000123" autoComplete="off" onChange={(e) => setCode(e.target.value.toUpperCase())} className={inputClass} />
          </div>
          {sup ? null : (
            <>
              <div>
                <label htmlFor="rb-check" className="text-sm text-soft">Second check</label>
                <select id="rb-check" value={check} onChange={(e) => setCheck(e.target.value as "age" | "village")} className={inputClass}>
                  <option value="age" className="bg-navy">Age in years</option>
                  <option value="village" className="bg-navy">Village</option>
                </select>
              </div>
              <div>
                <label htmlFor="rb-value" className="text-sm text-soft">{check === "age" ? "Age the patient tells you" : "Village the patient tells you"}</label>
                <input id="rb-value" value={value} inputMode={check === "age" ? "numeric" : "text"} onChange={(e) => setValue(e.target.value)} className={inputClass} />
              </div>
            </>
          )}
        </div>
        <label className="mt-3 flex min-h-11 items-center gap-3 text-sm">
          <input type="checkbox" className="h-5 w-5 accent-pink" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          Patient agrees to share their record between centres
        </label>
        <Button className="mt-2" disabled={busy || !ready} onClick={open}>{busy ? "Opening" : "Open record book"}</Button>
        {!ready ? <p className="mt-2 text-sm text-soft">Type the code{sup ? "" : " and the detail the patient tells you"} to continue.</p> : null}
      </section>
      {book && !book.ok ? <p role="alert" className="mt-5 rounded-2xl border border-rose/50 p-4 text-rose">{book.message}</p> : null}
      {book?.ok ? (
        <section className="chamfer glass mt-5 rounded-[24px] p-4 sm:p-6">
          <h2 className="font-display text-xl font-semibold">{book.name}, {book.code}</h2>
          <p className="text-sm text-soft">{book.age} years, {book.sex}, {book.village} · {book.consent ? "Agreed to share between centres" : "No consent to share yet"}</p>
          {book.history_hidden ? (
            <p className="mt-3 text-amber">Earlier tests are at other centres and the patient has not agreed to share them. You can still register a new sample with this code.</p>
          ) : book.specimens.length === 0 ? (
            <p className="mt-3 text-soft">No earlier samples.</p>
          ) : (
            <ul className="mt-3 divide-y divide-white/10">
              {book.specimens.map((s) => (
                <li key={s.code} className="py-3 text-sm">
                  <p><span className="font-mono font-semibold">{s.code}</span> {s.test} · {s.centre} · {clock(s.collected_at)} · {s.status}</p>
                  {s.authorised && s.values ? (
                    <p className="text-mint">Report: {Object.entries(s.values).map(([k, v]) => `${k} ${v.value} ${v.unit}`).join(", ")}</p>
                  ) : (
                    <p className="text-soft">Values show once the report is authorised.</p>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
