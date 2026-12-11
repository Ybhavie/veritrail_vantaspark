"use client";

import Link from "next/link";
import { useProfile } from "@/components/app/ProfileContext";
import { buttonClass } from "@/components/ui/Button";
import { ErrorState, Loading } from "@/components/ui/States";
import { StatusPill } from "@/components/ui/Pill";
import { useLive } from "@/lib/live";
import { loadBoardWithHandoffs, LIVE_TABLES } from "@/lib/queries";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ROLE_INFO } from "@/lib/demo";
import type { SpecimenRow } from "@/lib/types";

type Next = { title: string; body: string; href: string; cta: string; tone: "verified" | "waiting" | "problem"; tag: string };

export default function NextCard() {
  const profile = useProfile();
  const { data, error, loading, reload } = useLive(async () => {
    const board = await loadBoardWithHandoffs();
    const { count } = await supabaseBrowser().from("recollections").select("id", { count: "exact", head: true }).eq("status", "open");
    return { ...board, openRecollections: count ?? 0 };
  }, [...LIVE_TABLES, "recollections"]);

  if (loading && !data) return <Loading label="Loading your next task" />;
  if (error) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return null;

  const { rows, handoffs } = data;
  const live = (r: SpecimenRow) => !["duplicate", "reassigned"].includes(r.stage);
  const by = (f: (r: SpecimenRow) => boolean) => rows.filter((r) => live(r) && f(r));
  let next: Next;
  let others: { label: string; n: number }[] = [];

  if (profile.role === "nurse") {
    const recol = rows.filter((r) => r.stage === "rejected" && !r.superseded_by);
    const toSend = by((r) => r.stage === "registered" && !handoffs[r.id]?.c2c?.sender_event_id);
    const waiting = by((r) => r.status_label === "Waiting");
    others = [
      { label: "Ready to send", n: toSend.length },
      { label: "Need collecting again", n: recol.length },
      { label: "On their way", n: waiting.length },
    ];
    if (recol.length)
      next = { tag: "Recollection", tone: "problem", title: `Collect ${recol[0].patient_code} again`, body: `${recol[0].code} was rejected: ${recol[0].status_reason}`, href: "/recollections", cta: "Open recollections" };
    else if (toSend.length)
      next = { tag: "Ready to send", tone: "waiting", title: `Send ${toSend[0].code} to ${toSend[0].lab_name}`, body: `${toSend[0].test_type} for ${toSend[0].patient_code}. Hand it to the courier and tap Send.`, href: "/nurse", cta: "Go to my specimens" };
    else next = { tag: "All sent", tone: "verified", title: "Register a new specimen", body: "Everything from your centre is on its way. Register the next sample when you collect it.", href: "/specimens/new", cta: "New specimen" };
  } else if (profile.role === "courier") {
    const pickup = by((r) => !!handoffs[r.id]?.c2c?.sender_event_id && !handoffs[r.id]?.c2c?.receiver_event_id);
    const carrying = by((r) => !!handoffs[r.id]?.c2c?.receiver_event_id && !handoffs[r.id]?.c2l?.sender_event_id && r.courier_id === profile.id);
    others = [
      { label: "Waiting for pickup", n: pickup.length },
      { label: "In your cool box", n: carrying.length },
    ];
    if (carrying.length)
      next = { tag: "Hand over", tone: "waiting", title: `Hand over ${carrying[0].code} at ${carrying[0].lab_name}`, body: "Record the cool box temperature when you hand it over. The lab confirms on their side.", href: "/courier", cta: "Open my route" };
    else if (pickup.length)
      next = { tag: "Pick up", tone: "waiting", title: `Pick up ${pickup[0].code} at ${pickup[0].origin_name}`, body: "The centre has sent it. Confirm the pickup and the temperature.", href: "/courier", cta: "Open my route" };
    else next = { tag: "Clear", tone: "verified", title: "Nothing to pick up right now", body: "New pickups appear here the moment a centre sends a specimen.", href: "/courier/trip", cta: "Open trip map" };
  } else if (profile.role === "lab") {
    const incoming = by((r) => !!handoffs[r.id]?.c2l?.sender_event_id && !handoffs[r.id]?.c2l?.receiver_event_id);
    const decide = by((r) => r.stage === "at_lab");
    const result = by((r) => r.stage === "accepted");
    others = [
      { label: "Handed over, not received", n: incoming.length },
      { label: "Waiting for accept or reject", n: decide.length },
      { label: "Waiting for a result", n: result.length },
    ];
    if (incoming.length)
      next = { tag: "Receive", tone: "waiting", title: `Confirm receipt of ${incoming[0].code}`, body: "The courier says it was handed over. Check the tube and confirm.", href: "/lab", cta: "Open receiving" };
    else if (decide.length)
      next = { tag: "Decide", tone: "waiting", title: `Accept or reject ${decide[0].code}`, body: `${decide[0].test_type}. Check volume, temperature and the seal.`, href: "/lab", cta: "Open receiving" };
    else if (result.length)
      next = { tag: "Result", tone: "waiting", title: `Record the result for ${result[0].code}`, body: `${result[0].test_type} for ${result[0].patient_code}.`, href: "/lab", cta: "Open receiving" };
    else next = { tag: "Clear", tone: "verified", title: "Nothing waiting at the lab", body: "Specimens appear here as soon as a courier hands them over.", href: "/lab", cta: "Open receiving" };
  } else {
    const conflicts = rows.filter((r) => r.open_conflicts > 0);
    const alerts = rows.filter((r) => r.open_alerts > 0);
    const ready = rows.filter((r) => r.stage === "tested" && r.status_label === "Verified");
    others = [
      { label: "Conflicts", n: conflicts.length },
      { label: "Specimens with alerts", n: alerts.length },
      { label: "Ready to sign off", n: ready.length },
      { label: "Recollections open", n: data.openRecollections },
    ];
    if (conflicts.length)
      next = { tag: "Conflict", tone: "problem", title: `Settle the conflict on ${conflicts[0].code}`, body: conflicts[0].status_reason, href: `/specimens/${conflicts[0].id}`, cta: "Review side by side" };
    else if (alerts.length)
      next = { tag: "Alert", tone: "problem", title: `Check ${alerts[0].code}`, body: alerts[0].status_reason, href: "/supervisor", cta: "Open dashboard" };
    else if (ready.length)
      next = { tag: "Sign off", tone: "verified", title: `Sign off the report for ${ready[0].code}`, body: "Every handoff is confirmed and the result is in.", href: `/specimens/${ready[0].id}`, cta: "Open journey" };
    else next = { tag: "All clear", tone: "verified", title: "Nothing needs you right now", body: "New conflicts and alerts appear here live.", href: "/supervisor", cta: "Open dashboard" };
  }

  return (
    <div className="space-y-6">
      <div>
        <p className="label-mono text-soft">{ROLE_INFO[profile.role].title}{profile.facility_name ? ` at ${profile.facility_name}` : ""}</p>
        <h1 className="mt-2 font-display text-3xl font-bold">Hello, {profile.full_name.split(" ").slice(-2, -1)[0] === "Dr." ? profile.full_name : profile.full_name.split(" ")[0]}</h1>
      </div>
      <section aria-labelledby="next-title" className="glass-solid chamfer p-7 sm:p-9">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="label-mono text-soft">What to do next</p>
          <StatusPill tone={next.tone} pulse>{next.tag}</StatusPill>
        </div>
        <h2 id="next-title" className="mt-4 font-display text-2xl font-bold sm:text-3xl">{next.title}</h2>
        <p className="mt-3 max-w-2xl text-soft">{next.body}</p>
        <Link href={next.href} className={buttonClass("primary", "mt-6")}>
          {next.cta}
        </Link>
      </section>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {others.map((o) => (
          <li key={o.label} className="glass rounded-2xl p-4">
            <p className="font-display text-3xl font-bold">{o.n}</p>
            <p className="text-sm text-soft">{o.label}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
