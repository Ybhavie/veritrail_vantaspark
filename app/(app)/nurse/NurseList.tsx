"use client";

import Link from "next/link";
import { NurseBundles } from "@/components/bundle/Bundles";
import { useState } from "react";
import { useProfile } from "@/components/app/ProfileContext";
import HandoffForm from "@/components/specimen/HandoffForm";
import SpecimenCard from "@/components/specimen/SpecimenCard";
import { buttonClass } from "@/components/ui/Button";
import { SectionTitle } from "@/components/ui/Card";
import { Empty, ErrorState, Loading } from "@/components/ui/States";
import { Tabs } from "@/components/ui/Tabs";
import { useLive } from "@/lib/live";
import { loadBoardWithHandoffs, LIVE_TABLES } from "@/lib/queries";

type Tab = "send" | "moving" | "done" | "all";

export default function NurseList() {
  const profile = useProfile();
  const [tab, setTab] = useState<Tab>("send");
  const { data, error, loading, reload } = useLive(loadBoardWithHandoffs, LIVE_TABLES);

  if (loading && !data) return <Loading label="Loading your specimens" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const mine = data.rows.filter((r) => r.origin_id === profile.facility_id);
  const toSend = mine.filter((r) => r.stage === "registered" && !data.handoffs[r.id]?.c2c?.sender_event_id);
  const moving = mine.filter((r) => !toSend.includes(r) && ["registered", "in_transit", "at_lab", "accepted"].includes(r.stage));
  const done = mine.filter((r) => ["tested", "authorised", "rejected", "reassigned", "duplicate"].includes(r.stage));
  const list = tab === "send" ? toSend : tab === "moving" ? moving : tab === "done" ? done : mine;

  return (
    <div className="roomy">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionTitle eyebrow={profile.facility_name ?? "Your centre"} title="My specimens">
          Send each sample when the courier collects it. The courier confirms the pickup on their phone.
        </SectionTitle>
        <Link href="/specimens/new" className={buttonClass("primary", "mb-5")}>
          New specimen
        </Link>
      </div>
      <NurseBundles rows={mine} onDone={reload} />
      <Tabs
        label="Filter specimens"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "send", label: "Ready to send", count: toSend.length },
          { value: "moving", label: "On the way", count: moving.length },
          { value: "done", label: "Finished", count: done.length },
          { value: "all", label: "All", count: mine.length },
        ]}
      />
      <ul className="mt-5 space-y-4">
        {list.length === 0 ? (
          <Empty
            title={tab === "send" ? "Nothing waiting to be sent" : "Nothing here yet"}
            action={tab === "send" ? <Link href="/specimens/new" className={buttonClass("glass")}>Register a specimen</Link> : undefined}
          >
            {tab === "send" ? "Every registered sample from your centre has been sent." : "Specimens appear here as they move."}
          </Empty>
        ) : (
          list.map((r) => (
            <SpecimenCard key={r.id} row={r}>
              <div className="mt-3 flex flex-wrap gap-2">
                <Link href={`/specimens/${r.id}/label`} className={buttonClass("glass", "min-h-11")}>
                  Label
                </Link>
                {r.stage === "rejected" && !r.superseded_by ? (
                  <Link href={`/specimens/new?recollect=${r.id}`} className={buttonClass("primary", "min-h-11")}>
                    Collect again
                  </Link>
                ) : null}
              </div>
              {toSend.includes(r) ? <HandoffForm specimenId={r.id} event="dispatched" label="Send to courier" version={r.version} /> : null}
            </SpecimenCard>
          ))
        )}
      </ul>
    </div>
  );
}
