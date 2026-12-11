"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import ResultBanner from "@/components/app/ResultBanner";
import { useProfile } from "@/components/app/ProfileContext";
import { Button, buttonClass } from "@/components/ui/Button";
import { inputClass } from "@/components/ui/Field";
import { callRpc, type Outcome } from "@/lib/actions";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { SpecimenRow } from "@/lib/types";

type Tube = { id: string; code: string; test: string; status: string };
type Bundle = {
  id: string; code: string; status: string; temp_c: number | null; origin: string; lab: string;
  holder: string | null; holder_id: string | null; tubes: Tube[];
  relay: { id: string; status: string; place: string; to: string; to_id: string; from_id: string | null } | null;
};
const STATUS: Record<string, string> = { packed: "Packed, waiting for the courier", in_transit: "On the road", at_lab: "At the lab, not checked yet", checked: "Checked by the lab" };
const key = () => crypto.randomUUID();

function useBundles() {
  const [bundles, setBundles] = useState<Bundle[] | null>(null);
  const reload = useCallback(() => {
    supabaseBrowser().rpc("my_bundles").then(({ data }: { data: unknown }) => setBundles((data as Bundle[] | null) ?? []));
  }, []);
  useEffect(reload, [reload]);
  return { bundles, reload };
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="chamfer glass mb-6 rounded-[24px] p-4 sm:p-6">
      <h2 className="font-display text-xl font-semibold">{title}</h2>
      <div className="mt-3 space-y-3">{children}</div>
    </section>
  );
}

function TempInput({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm text-soft">Cool box temperature in C</label>
      <input id={id} type="number" step="0.1" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} className={inputClass} />
    </div>
  );
}

function BundleLine({ b, children }: { b: Bundle; children?: React.ReactNode }) {
  return (
    <li className="rounded-2xl border border-white/10 p-4">
      <p className="font-mono font-semibold">{b.code} <span className="font-sans text-sm font-normal text-soft">{b.tubes.length} tubes, {b.origin} to {b.lab}</span></p>
      <p className="text-sm text-soft">{STATUS[b.status] ?? b.status}{b.holder ? `, carried by ${b.holder}` : ""}</p>
      <p className="text-sm text-soft">{b.tubes.map((t) => `${t.code}${t.status === "missing" ? " (missing)" : ""}`).join(", ")}</p>
      {children}
    </li>
  );
}

// Nurse: pack registered tubes going to one lab into a bundle.
export function NurseBundles({ rows, onDone }: { rows: SpecimenRow[]; onDone: () => void }) {
  const { bundles, reload } = useBundles();
  const ready = rows.filter((r) => r.stage === "registered");
  const labs = [...new Map(ready.map((r) => [r.lab_id, r.lab_name])).entries()];
  const [lab, setLab] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [temp, setTemp] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const chosenLab = lab || labs[0]?.[0] || "";
  const forLab = ready.filter((r) => r.lab_id === chosenLab);
  async function pack() {
    setBusy(true);
    const res = await callRpc("pack_bundle", { p_specimens: picked, p_lab: chosenLab, p_temp_c: Number(temp), p_idempotency_key: key() });
    setOutcome(res);
    setBusy(false);
    if (res.ok) { setPicked([]); reload(); onDone(); }
  }
  const mine = (bundles ?? []).filter((b) => b.status !== "checked").slice(0, 5);
  return (
    <Panel title="Pack a bundle">
      {ready.length === 0 ? <p className="text-sm text-soft">No registered tubes are waiting to be packed.</p> : (
        <>
          {labs.length > 1 ? (
            <div>
              <label htmlFor="bundle-lab" className="text-sm text-soft">Going to</label>
              <select id="bundle-lab" value={chosenLab} onChange={(e) => { setLab(e.target.value); setPicked([]); }} className={inputClass}>
                {labs.map(([id, name]) => <option key={id} value={id} className="bg-navy">{name}</option>)}
              </select>
            </div>
          ) : <p className="text-sm text-soft">Going to {labs[0]?.[1]}</p>}
          <ul className="grid gap-1">
            {forLab.map((r) => (
              <li key={r.id}>
                <label className="flex min-h-11 items-center gap-3 text-sm">
                  <input type="checkbox" className="h-5 w-5 accent-pink" checked={picked.includes(r.id)}
                    onChange={(e) => setPicked((p) => (e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id)))} />
                  <span className="font-mono">{r.code}</span> <span className="text-soft">{r.test_type}</span>
                </label>
              </li>
            ))}
          </ul>
          <TempInput id="bundle-temp" value={temp} onChange={setTemp} />
          <Button disabled={busy || picked.length === 0 || temp === ""} onClick={pack}>{busy ? "Packing" : `Pack ${picked.length} tubes`}</Button>
          {picked.length === 0 || temp === "" ? <p className="text-sm text-soft">Tick the tubes and enter the cool box temperature to pack.</p> : null}
        </>
      )}
      <ResultBanner outcome={outcome} onClose={() => setOutcome(null)} />
      {mine.length ? (
        <ul className="space-y-2">
          {mine.map((b) => (
            <BundleLine key={b.id} b={b}>
              <Link href={`/bundles/${b.code}/label`} className={buttonClass("glass", "mt-2")}>Print bundle label</Link>
            </BundleLine>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

// Courier: one scan for the whole bundle, relay to another courier, hand over at the lab.
export function CourierBundles({ onDone }: { onDone: () => void }) {
  const me = useProfile();
  const { bundles, reload } = useBundles();
  const [couriers, setCouriers] = useState<{ id: string; name: string }[]>([]);
  const [code, setCode] = useState("");
  const [temp, setTemp] = useState("");
  const [place, setPlace] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  useEffect(() => {
    supabaseBrowser().rpc("list_couriers").then(({ data }: { data: unknown }) => setCouriers(((data as { id: string; name: string }[]) ?? []).filter((c) => c.id !== me.id)));
  }, [me.id]);
  async function act(fn: string, args: Record<string, unknown>) {
    setBusy(true);
    const res = await callRpc(fn, { ...args, p_idempotency_key: key() });
    setOutcome(res);
    setBusy(false);
    reload();
    onDone();
  }
  const carrying = (bundles ?? []).filter((b) => b.status === "in_transit" && b.holder_id === me.id);
  const offered = (bundles ?? []).filter((b) => b.relay?.status === "offered" && b.relay.to_id === me.id);
  const bundleCode = code.trim().toUpperCase().replace(/^VT:B:/, "");
  return (
    <Panel title="Bundles">
      <div>
        <label htmlFor="pick-code" className="text-sm text-soft">Bundle code, scan or type</label>
        <input id="pick-code" value={code} placeholder="BN-1001" autoComplete="off" onChange={(e) => setCode(e.target.value.toUpperCase())} className={inputClass} />
      </div>
      <TempInput id="pick-temp" value={temp} onChange={setTemp} />
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || !bundleCode || temp === ""} onClick={() => act("pickup_bundle", { p_code: bundleCode, p_temp_c: Number(temp) })}>Pick up bundle</Button>
        <Button variant="glass" disabled={busy || !bundleCode} onClick={() => act("take_bundle", { p_code: bundleCode, p_place: place })}>Take over from a courier</Button>
      </div>
      {!bundleCode ? <p className="text-sm text-soft">Type the bundle code to pick it up or take it over.</p> : null}
      <ResultBanner outcome={outcome} onClose={() => setOutcome(null)} />
      {offered.map((b) => (
        <p key={b.id} className="rounded-2xl border border-amber/40 p-3 text-sm text-amber">Bundle {b.code} is being handed to you at {b.relay?.place}. Type its code and tap Take over to confirm.</p>
      ))}
      {carrying.length ? (
        <ul className="space-y-2">
          {carrying.map((b) => (
            <BundleLine key={b.id} b={b}>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor={`to-${b.id}`} className="text-sm text-soft">Hand to courier</label>
                  <select id={`to-${b.id}`} value={to} onChange={(e) => setTo(e.target.value)} className={inputClass}>
                    <option value="" className="bg-navy">Pick a courier</option>
                    {couriers.map((c) => <option key={c.id} value={c.id} className="bg-navy">{c.name}</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor={`place-${b.id}`} className="text-sm text-soft">Meeting point</label>
                  <input id={`place-${b.id}`} value={place} maxLength={80} onChange={(e) => setPlace(e.target.value)} className={inputClass} />
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                <Button variant="glass" disabled={busy || !to || place.trim().length < 2} onClick={() => act("relay_bundle", { p_code: b.code, p_to: to, p_place: place })}>Hand over to courier</Button>
                <Button disabled={busy || temp === ""} onClick={() => act("deliver_bundle", { p_code: b.code, p_temp_c: Number(temp) })}>Hand over at the lab</Button>
              </div>
              {temp === "" ? <p className="mt-2 text-sm text-soft">Enter the cool box temperature above to hand over at the lab.</p> : null}
            </BundleLine>
          ))}
        </ul>
      ) : null}
    </Panel>
  );
}

// Lab: scan the bundle, tick each tube you hold, name any extra tube.
export function LabBundles({ onDone }: { onDone: () => void }) {
  const { bundles, reload } = useBundles();
  const [open, setOpen] = useState<string | null>(null);
  const [got, setGot] = useState<string[]>([]);
  const [extra, setExtra] = useState("");
  const [temp, setTemp] = useState("");
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const waiting = (bundles ?? []).filter((b) => b.status === "at_lab");
  async function check(b: Bundle) {
    setBusy(true);
    const res = await callRpc("check_bundle", {
      p_code: b.code, p_received: got, p_extra: extra.split(/[\s,]+/).filter(Boolean), p_temp_c: Number(temp), p_idempotency_key: key(),
    });
    setOutcome(res);
    setBusy(false);
    if (res.message) { setOpen(null); setGot([]); setExtra(""); reload(); onDone(); }
  }
  if (!waiting.length && !outcome) return null;
  return (
    <Panel title="Bundles to check">
      <ResultBanner outcome={outcome} onClose={() => setOutcome(null)} />
      <ul className="space-y-2">
        {waiting.map((b) => (
          <BundleLine key={b.id} b={b}>
            {open === b.id ? (
              <div className="mt-3 space-y-2">
                <p className="text-sm text-soft">Tick every tube you are holding. Tubes left unticked are reported missing.</p>
                {b.tubes.map((t) => (
                  <label key={t.id} className="flex min-h-11 items-center gap-3 text-sm">
                    <input type="checkbox" className="h-5 w-5 accent-pink" checked={got.includes(t.id)}
                      onChange={(e) => setGot((g) => (e.target.checked ? [...g, t.id] : g.filter((x) => x !== t.id)))} />
                    <span className="font-mono">{t.code}</span> <span className="text-soft">{t.test}</span>
                  </label>
                ))}
                <div>
                  <label htmlFor={`extra-${b.id}`} className="text-sm text-soft">Extra tubes not on the list, codes separated by commas</label>
                  <input id={`extra-${b.id}`} value={extra} onChange={(e) => setExtra(e.target.value.toUpperCase())} className={inputClass} />
                </div>
                <TempInput id={`ltemp-${b.id}`} value={temp} onChange={setTemp} />
                <Button disabled={busy || temp === ""} onClick={() => check(b)}>{busy ? "Saving" : `Confirm ${got.length} of ${b.tubes.length} received`}</Button>
                {temp === "" ? <p className="text-sm text-soft">Enter the temperature to confirm.</p> : null}
              </div>
            ) : (
              <Button variant="glass" className="mt-2" onClick={() => { setOpen(b.id); setGot([]); }}>Check this bundle</Button>
            )}
          </BundleLine>
        ))}
      </ul>
    </Panel>
  );
}
