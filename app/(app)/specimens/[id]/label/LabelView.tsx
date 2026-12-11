"use client";

import Link from "next/link";
import { useProfiles } from "@/lib/profiles";
import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { Button, buttonClass } from "@/components/ui/Button";
import { ErrorState, Loading } from "@/components/ui/States";
import { must } from "@/lib/live";
import { supabaseBrowser } from "@/lib/supabase/client";
import { clock, type SpecimenRow } from "@/lib/types";

export default function LabelView({ id }: { id: string }) {
  const { profiles } = useProfiles();
  const [row, setRow] = useState<SpecimenRow | null>(null);
  const [collector, setCollector] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      try {
        const r = await must<SpecimenRow | null>(supabaseBrowser().from("specimen_board").select("*").eq("id", id).maybeSingle());
        if (!r) {
          setError("This specimen does not exist, or it belongs to another centre.");
          return;
        }
        setRow(r);
        const reg = await supabaseBrowser().from("custody_events").select("actor_id").eq("specimen_id", r.id).eq("event_type", "registered").limit(1).maybeSingle();
        if (reg.data?.actor_id) {
          const who = await supabaseBrowser().from("profiles").select("full_name, staff_id").eq("id", reg.data.actor_id).maybeSingle();
          if (who.data) setCollector(who.data.staff_id ? `${who.data.full_name}, ${who.data.staff_id}` : who.data.full_name);
        }
        const { data: token } = await supabaseBrowser().rpc("specimen_verify_token", { p_specimen: r.id });
        const url = token ? `${window.location.origin}/verify/${token}` : `${window.location.origin}/specimens/${r.id}`;
        setQr(await QRCode.toDataURL(url, { margin: 1, width: 360, errorCorrectionLevel: "M", color: { dark: "#000000", light: "#ffffff" } }));
      } catch (e) {
        setError(e instanceof Error ? e.message : "Could not load the label.");
      }
    })();
  }, [id]);

  const tp = row ? profiles?.[row.test_type] : undefined;
  if (error) return <ErrorState title="Label not available" message={error} />;
  if (!row || !qr) return <Loading label="Preparing the label" />;

  return (
    <div className="mx-auto max-w-md">
      <div className="no-print mb-5 flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-2xl font-bold">Label for {row.code}</h1>
        <div className="flex gap-2">
          <Link href={`/specimens/${row.id}`} className={buttonClass("glass")}>
            Journey
          </Link>
          <Button onClick={() => window.print()}>Print</Button>
        </div>
      </div>
      <article aria-label={`Specimen label ${row.code}`} className="rounded-2xl bg-white p-5 text-black shadow-xl print:shadow-none">
        <div className="flex items-start gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={qr} alt={`QR code for ${row.code}`} width={140} height={140} className="h-36 w-36 shrink-0" />
          <div className="min-w-0">
            <p className="font-mono text-3xl font-bold tracking-wider">{row.code}</p>
            <p className="mt-1 text-sm font-semibold">{row.test_type}</p>
            {tp ? <p className="text-sm font-semibold">{tp.cap_colour} cap, {tp.tube_type}</p> : null}
            <p className="text-sm">Patient {row.patient_code}</p>
            {collector ? <p className="text-sm">Collected by {collector}</p> : null}
            <p className="mt-2 text-xs">Collected {clock(row.collected_at)}</p>
            <p className="text-xs">{row.origin_name}</p>
            <p className="text-xs">To {row.lab_name}</p>
          </div>
        </div>
        <p className="mt-3 border-t border-black/20 pt-2 text-xs">Scan to open the journey. Keep between {tp?.temp_min ?? 2} and {tp?.temp_max ?? 8} C.</p>
      </article>
      <p className="no-print mt-4 text-sm text-soft">Stick the label on the tube before you hand it to the courier.</p>
    </div>
  );
}
