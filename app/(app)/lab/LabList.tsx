"use client";

import { useState } from "react";
import { LabBundles } from "@/components/bundle/Bundles";
import { useProfile } from "@/components/app/ProfileContext";
import DecisionPanel from "@/components/specimen/DecisionPanel";
import HandoffForm from "@/components/specimen/HandoffForm";
import ResultForm from "@/components/specimen/ResultForm";
import TubeCheck from "@/components/specimen/TubeCheck";
import { useProfiles } from "@/lib/profiles";
import SpecimenCard from "@/components/specimen/SpecimenCard";
import { SectionTitle } from "@/components/ui/Card";
import { Empty, ErrorState, Loading } from "@/components/ui/States";
import { Tabs } from "@/components/ui/Tabs";
import { useLive } from "@/lib/live";
import { loadBoardWithHandoffs, LIVE_TABLES } from "@/lib/queries";

type Tab = "incoming" | "decide" | "result";

export default function LabList() {
  const profile = useProfile();
  const [tab, setTab] = useState<Tab>("incoming");
  const { data, error, loading, reload } = useLive(loadBoardWithHandoffs, LIVE_TABLES);
  const { profiles } = useProfiles();

  if (loading && !data) return <Loading label="Loading incoming specimens" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const mine = data.rows.filter((r) => r.lab_id === profile.facility_id && !["duplicate", "reassigned"].includes(r.stage));
  const incoming = mine.filter((r) => ["registered", "in_transit"].includes(r.stage) && !data.handoffs[r.id]?.c2l?.receiver_event_id);
  const decide = mine.filter((r) => r.stage === "at_lab");
  const result = mine.filter((r) => r.stage === "accepted");
  const list = tab === "incoming" ? incoming : tab === "decide" ? decide : result;

  return (
    <div>
      <SectionTitle eyebrow={profile.facility_name ?? "Laboratory"} title="Receive and inspect">
        Confirm receipt when the tube is in your hands. Then accept it, or reject it with a reason. A rejected specimen goes back to the centre for collection again.
      </SectionTitle>
      <LabBundles onDone={reload} />
      <Tabs
        label="Lab lists"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "incoming", label: "Incoming", count: incoming.length },
          { value: "decide", label: "Inspect", count: decide.length },
          { value: "result", label: "Record result", count: result.length },
        ]}
      />
      <ul className="mt-5 space-y-4">
        {list.length === 0 ? (
          <Empty title="Nothing here right now">Specimens move into this list as soon as the step before is confirmed.</Empty>
        ) : (
          list.map((r) => (
            <SpecimenCard key={r.id} row={r}>
              {tab === "incoming" ? (
                data.handoffs[r.id]?.c2l?.sender_event_id ? (
                  <HandoffForm specimenId={r.id} event="received" label="Received" version={r.version} />
                ) : (
                  <p className="mt-4 text-sm text-soft">Waiting for the courier handover.</p>
                )
              ) : null}
              {tab === "decide" ? <TubeCheck specimenId={r.id} profile={profiles?.[r.test_type]} /> : null}
              {tab === "decide" ? <DecisionPanel specimenId={r.id} version={r.version} /> : null}
              {tab === "result" ? <ResultForm specimenId={r.id} version={r.version} testType={r.test_type} profile={profiles?.[r.test_type]} /> : null}
            </SpecimenCard>
          ))
        )}
      </ul>
    </div>
  );
}
