"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useProfile } from "@/components/app/ProfileContext";
import ResultBanner from "@/components/app/ResultBanner";
import { Button, buttonClass } from "@/components/ui/Button";
import { SectionTitle } from "@/components/ui/Card";
import { Field, inputClass } from "@/components/ui/Field";
import { ErrorState, Loading } from "@/components/ui/States";
import { useAction } from "@/lib/actions";
import { must } from "@/lib/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import { fromLocalInput, localInputValue } from "@/lib/time";
import { TESTS, type Facility } from "@/lib/types";

type Prefill = { id: string; code: string; patient_code: string; test_type: string; lab_id: string };

export default function NewSpecimenForm() {
  const profile = useProfile();
  const params = useSearchParams();
  const recollectId = params.get("recollect");
  const [labs, setLabs] = useState<Facility[] | null>(null);
  const [prefill, setPrefill] = useState<Prefill | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [patient, setPatient] = useState("");
  const [test, setTest] = useState<string>(TESTS[0]);
  const [collected, setCollected] = useState(localInputValue());
  const [volume, setVolume] = useState("3");
  const [lab, setLab] = useState("");
  const { run, busy, outcome, clear } = useAction("register_specimen");

  useEffect(() => {
    (async () => {
      try {
        const sb = supabaseBrowser();
        const ls = await must<Facility[]>(sb.from("facilities").select("*").eq("kind", "lab").order("name"));
        setLabs(ls);
        setLab((l) => l || ls[0]?.id || "");
        if (recollectId) {
          const p = await must<Prefill>(sb.from("specimens").select("id, code, patient_code, test_type, lab_id").eq("id", recollectId).single());
          setPrefill(p);
          setPatient(p.patient_code);
          setTest(p.test_type);
          setLab(p.lab_id);
        }
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "Could not load the form.");
      }
    })();
  }, [recollectId]);

  if (profile.role !== "nurse") {
    return <ErrorState title="Only nurses register specimens" message="Sign in as the nurse to register a new specimen." />;
  }
  if (loadError) return <ErrorState message={loadError} onRetry={() => location.reload()} />;
  if (!labs) return <Loading label="Loading the form" />;

  const saved = outcome?.ok ? (outcome.data as { specimen_id: string; code: string }) : null;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    clear();
    await run({
      p_patient_code: patient.trim().toUpperCase(),
      p_test_type: test,
      p_collected_at: fromLocalInput(collected),
      p_lab_id: lab,
      p_volume_ml: volume ? Number(volume) : null,
      p_recollection_of: prefill?.id ?? null,
      p_device_time: new Date().toISOString(),
    });
  }

  if (saved) {
    return (
      <div className="roomy mx-auto max-w-xl">
        <SectionTitle eyebrow={prefill ? "Collected again" : "Registered"} title={saved.code} />
        <ResultBanner outcome={outcome} />
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href={`/specimens/${saved.specimen_id}/label`} className={buttonClass("primary")}>
            Print label
          </Link>
          <Link href={`/specimens/${saved.specimen_id}`} className={buttonClass("glass")}>
            Open journey
          </Link>
          <button
            className={buttonClass("ghost")}
            onClick={() => {
              clear();
              setPatient("");
              setCollected(localInputValue());
            }}
          >
            Register another
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="roomy mx-auto max-w-xl">
      <SectionTitle eyebrow={profile.facility_name ?? "Your centre"} title={prefill ? `Collect ${prefill.patient_code} again` : "Register a specimen"}>
        {prefill
          ? `${prefill.code} was rejected. The new sample is linked to it, and the old record stays visible as rejected.`
          : "Use the patient code from the register, never the name. If this sample was already entered, VeriTrail links the copy to the original."}
      </SectionTitle>
      <form onSubmit={submit} className="glass space-y-5 rounded-3xl p-6" noValidate>
        <Field label="Patient code" htmlFor="patient" hint="3 to 20 capital letters, numbers or dashes, like PT-0042.">
          <input
            id="patient"
            required
            value={patient}
            readOnly={!!prefill}
            onChange={(e) => setPatient(e.target.value.toUpperCase())}
            pattern="[A-Z0-9-]{3,20}"
            autoComplete="off"
            inputMode="text"
            placeholder="PT-0042"
            className={inputClass}
          />
        </Field>
        <Field label="Test" htmlFor="test">
          <select id="test" value={test} disabled={!!prefill} onChange={(e) => setTest(e.target.value)} className={inputClass}>
            {TESTS.map((t) => (
              <option key={t} value={t} className="bg-navy">
                {t}
              </option>
            ))}
          </select>
        </Field>
        <div className="grid gap-5 sm:grid-cols-2">
          <Field label="Collected at" htmlFor="collected">
            <input id="collected" type="datetime-local" required value={collected} onChange={(e) => setCollected(e.target.value)} className={inputClass} />
          </Field>
          <Field label="Volume in ml" htmlFor="volume">
            <input id="volume" type="number" min="0.1" step="0.1" inputMode="decimal" value={volume} onChange={(e) => setVolume(e.target.value)} className={inputClass} />
          </Field>
        </div>
        <Field label="Send to lab" htmlFor="lab">
          <select id="lab" value={lab} onChange={(e) => setLab(e.target.value)} className={inputClass}>
            {labs.map((l) => (
              <option key={l.id} value={l.id} className="bg-navy">
                {l.name}
              </option>
            ))}
          </select>
        </Field>
        <Button type="submit" disabled={busy || !patient || !lab} className="w-full">
          {busy ? "Saving" : prefill ? "Save the new sample" : "Register specimen"}
        </Button>
        {!busy && (!patient || !lab) ? (
          <p className="text-sm text-soft">{!patient ? "Enter the patient code to continue." : "Pick a lab to continue."}</p>
        ) : null}
        <ResultBanner outcome={outcome} onClose={clear} />
      </form>
    </div>
  );
}
