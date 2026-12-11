"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { StatusPill } from "@/components/ui/Pill";
import { clock, STAGE_LABEL, toneOf, type SpecimenRow } from "@/lib/types";

// Courier names for the cards, loaded once per page.
let courierNames: Promise<Record<string, string>> | null = null;
function useCourierName(id: string | null) {
  const [name, setName] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    courierNames ??= Promise.resolve(supabaseBrowser().rpc("list_couriers")).then(({ data }: { data: unknown }) =>
      Object.fromEntries(((data as { id: string; name: string }[] | null) ?? []).map((c) => [c.id, c.name])),
    );
    courierNames.then((m) => setName(m[id] ?? null), () => setName(null));
  }, [id]);
  return name;
}

export default function SpecimenCard({ row, children, route = true }: { row: SpecimenRow; children?: ReactNode; route?: boolean }) {
  const courier = useCourierName(row.courier_id);
  return (
    <li className="glass rounded-3xl p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={`/specimens/${row.id}`} className="inline-flex min-h-11 items-center font-mono text-lg font-semibold tracking-wider underline-offset-4 hover:underline">
            {row.code}
          </Link>
          <p className="text-sm text-soft">
            {row.test_type} for {row.patient_code}, collected {clock(row.collected_at)}
          </p>
          {route ? (
            <p className="text-sm text-soft">
              {row.origin_name} to {row.lab_name}
              {courier ? `, carried by ${courier}` : ""}
            </p>
          ) : null}
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <StatusPill tone={toneOf(row.status_label)}>{row.status_label}</StatusPill>
          <span className="label-mono text-faint">{STAGE_LABEL[row.stage]}</span>
        </div>
      </div>
      <p className="mt-3 text-sm">{row.status_reason}</p>
      {children}
    </li>
  );
}
