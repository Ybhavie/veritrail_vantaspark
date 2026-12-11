"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

type Proof = {
  found: boolean; limited?: boolean; chain_ok?: boolean; entries?: number; handoffs_confirmed?: number; handoffs_total?: number;
  status?: string; authorised?: boolean; fingerprint?: string; checked_on?: string;
};

export default function VerifyProof({ token }: { token: string }) {
  const [p, setP] = useState<Proof | null>(null);
  useEffect(() => {
    supabaseBrowser().rpc("verify_public", { p_token: token }).then(({ data }: { data: unknown }) => setP((data as Proof | null) ?? { found: false }));
  }, [token]);
  if (!p) return <main className="mx-auto max-w-xl px-5 py-16"><p className="text-soft">Checking the record</p></main>;
  const rows: [string, string][] = p.found
    ? [
        ["Custody chain", p.chain_ok ? "Intact" : "Broken: an entry no longer matches"],
        ["Entries in the chain", String(p.entries)],
        ["Handoffs confirmed by both sides", `${p.handoffs_confirmed} of ${p.handoffs_total}`],
        ["Current status", p.status ?? "Unknown"],
        ["Report authorised", p.authorised ? "Yes" : "No"],
        ["Checked on", p.checked_on ?? ""],
      ]
    : [];
  return (
    <main className="mx-auto max-w-xl px-5 py-16">
      <p className="label-mono text-soft">VeriTrail proof</p>
      <h1 className="mt-2 font-display text-3xl font-bold">Sample record check</h1>
      {!p.found ? (
        <p className="glass mt-6 rounded-2xl p-5">
          {p.limited ? "Too many checks in a short time. Wait a minute and try again." : "No record matches this link. Check that the whole link was copied."}
        </p>
      ) : (
        <section className={`glass mt-6 rounded-2xl border p-5 ${p.chain_ok ? "border-mint/40" : "border-rose/50"}`}>
          <p className={`text-lg font-semibold ${p.chain_ok ? "text-mint" : "text-rose"}`}>{p.chain_ok ? "Record intact" : "Record changed after it was written"}</p>
          <dl className="mt-4 divide-y divide-white/10">
            {rows.map(([k, v]) => (
              <div key={k} className="flex justify-between gap-4 py-2 text-sm">
                <dt className="text-soft">{k}</dt>
                <dd className="text-right font-medium">{v}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-4 break-all font-mono text-xs text-soft">Fingerprint {p.fingerprint}</p>
        </section>
      )}
      <p className="mt-6 text-sm text-soft">
        Every custody entry is chained to the one before it, so any edit to history is detectable. Tamper evident, not tamper proof. This page shows no patient details.
      </p>
      <Link href="/" className="mt-4 inline-flex min-h-11 items-center text-sm underline underline-offset-4">About VeriTrail</Link>
    </main>
  );
}
