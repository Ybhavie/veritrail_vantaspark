"use client";

import Link from "next/link";
import { CourierBundles } from "@/components/bundle/Bundles";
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

type Tab = "pickup" | "carrying";

export default function CourierList() {
  const profile = useProfile();
  const [tab, setTab] = useState<Tab>("pickup");
  const { data, error, loading, reload } = useLive(loadBoardWithHandoffs, LIVE_TABLES);

  if (loading && !data) return <Loading label="Loading your route" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const open = data.rows.filter((r) => !["duplicate", "reassigned", "rejected"].includes(r.stage));
  const pickup = open.filter((r) => data.handoffs[r.id]?.c2c?.sender_event_id && !data.handoffs[r.id]?.c2c?.receiver_event_id);
  const carrying = open.filter(
    (r) => r.courier_id === profile.id && data.handoffs[r.id]?.c2c?.receiver_event_id && !data.handoffs[r.id]?.c2l?.sender_event_id
  );
  const list = tab === "pickup" ? pickup : carrying;

  return (
    <div className="roomy">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <SectionTitle eyebrow="Courier" title="My route">
          Confirm each pickup and handover with the cool box temperature. The centre and the lab confirm their side, and only then does a handoff count.
        </SectionTitle>
        <Link href="/courier/trip" className={buttonClass("glass", "mb-5")}>
          Trip map
        </Link>
      </div>
      <CourierBundles onDone={reload} />
      <Tabs
        label="Route lists"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: "pickup", label: "Waiting for pickup", count: pickup.length },
          { value: "carrying", label: "In my cool box", count: carrying.length },
        ]}
      />
      <ul className="mt-5 space-y-4">
        {list.length === 0 ? (
          <Empty title={tab === "pickup" ? "No pickups waiting" : "Your cool box is empty"}>
            {tab === "pickup" ? "New pickups appear here the moment a centre sends a specimen." : "Specimens you pick up appear here until you hand them over."}
          </Empty>
        ) : (
          list.map((r) => (
            <SpecimenCard key={r.id} row={r}>
              {tab === "pickup" ? (
                <HandoffForm specimenId={r.id} event="picked_up" label={`Picked up at ${r.origin_name.split(" ")[0]}`} version={r.version} />
              ) : (
                <HandoffForm specimenId={r.id} event="delivered" label={`Handed over at ${r.lab_name.split(" ")[0]}`} version={r.version} />
              )}
            </SpecimenCard>
          ))
        )}
      </ul>
    </div>
  );
}
