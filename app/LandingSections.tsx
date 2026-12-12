import type { ReactNode } from "react";
import { CountOnView, Reveal } from "@/components/ui/Reveal";

const troubles = [
  ["Sent, never received", "A sample is dispatched from the health centre but the lab never acknowledges it."],
  ["Clocks disagree", "The courier's clock and the lab's clock tell two different stories."],
  ["Same sample, two records", "Several centres record the same sample and nobody knows which one is real."],
  ['Rejected but "completed"', "A rejected sample still shows as done, and its report can go out."],
  ["The cold chain breaks", "A warm box or a late delivery goes unnoticed until the result is wrong."],
  ["Many tubes, many couriers", "Samples travel in bundles through several couriers, and a missing tube is found too late."],
  ["A rejection means phone calls", "Someone has to phone the patient and ask for another sample."],
  ["No code for each person", "Two patients with the same name get mixed up and data is lost."],
];
const stats: { big: ReactNode; text: string }[] = [
  { big: <>Up to <CountOnView to={60} />%</>, text: "of laboratory errors happen before the test, in collection, handling and transport." },
  { big: <><CountOnView to={1.1} decimals={1} />% to <CountOnView to={3} decimals={1} />%</>, text: "rise in blood specimen rejection during the pandemic, across 107,716 specimens." },
  { big: "Volunteer runners", text: "carry samples from health centres to testing centres in Chhattisgarh's Janch Mitan model." },
];
const ideas = [
  ["Proof, not tracking", "A handoff counts only when both sides confirm it."],
  ["Conflicts are kept", "Contradicting records are stored, and a supervisor decides with a written reason."],
  ["The database is the guard", "The report gate runs in Postgres, so no screen can bypass it."],
  ["Tamper you can see", "The audit check names the exact entry that changed, with before and after."],
];
const columns = ["Programme systems", "Lab systems", "Courier and cold chain", "VeriTrail"];
const compare: [string, string[]][] = [
  ["Tracks location and temperature", ["Partly", "Partly", "Yes", "Yes"]],
  ["Both sides confirm every handoff", ["Not shown", "Partly", "Partly", "Yes"]],
  ["Keeps conflicting records for a supervisor", ["Not shown", "Not shown", "Not shown", "Yes"]],
  ["Blocks a report unless the journey is proven", ["Not shown", "Result approval only", "Not shown", "Yes"]],
  ["Tamper evident history with before and after", ["Not shown", "Audit trail", "Not shown", "Yes"]],
  ["Made for health centre to lab handoffs", ["TB only", "Partly", "No", "Yes"]],
];
const features = [
  "Four roles: nurse, courier, lab, supervisor",
  "Test profiles with cap colour, tube and temperature rules",
  "Bundles with one scan pickup and courier relay",
  "Lab tick list that names a missing tube",
  "Exceptions page with filters and a simulated outbox",
  "Rejection, recollection request and one tap reassign",
  "Two sided handshake and a tamper evident hash chain",
  "Report gate enforced in the database",
  "Patient codes and staff IDs, with a consent and access log record book",
  "Public verify page and audit report with QR",
  "About 134 demo samples for volume",
];

function Section({ id, label, title, children }: { id: string; label: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 py-12">
      <Reveal>
        <p className="label-mono text-soft">{label}</p>
        <h2 className="mt-3 max-w-4xl font-display text-3xl font-bold sm:text-4xl">{title}</h2>
        {children}
      </Reveal>
    </section>
  );
}

export default function LandingSections() {
  return (
    <>
      <section id="statement" className="mx-auto w-full max-w-7xl scroll-mt-20 px-5 py-6">
        <Reveal cards>
          <h2 className="font-display text-3xl font-bold">A sample leaves the village. Nobody can prove what happened to it.</h2>
          <p className="mt-2 text-xl text-soft">Theme 4: Diagnostic Sample Integrity Across Disconnected Health Facilities.</p>
          <ol className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {troubles.map(([t, d], i) => (
              <li key={t} className="reveal-card glass relative overflow-hidden rounded-3xl px-5 pb-4 pt-5" style={{ transitionDelay: `${i * 50}ms` }}>
                <span aria-hidden className={`absolute inset-x-0 top-0 h-1 ${i < 4 ? "bg-accent" : "bg-amber"}`} />
                <h3 className="font-display text-xl font-semibold leading-tight">
                  <span className={i < 4 ? "text-pink" : "text-amber"}>0{i + 1}</span> {t}
                </h3>
                <p className="mt-2 text-xl leading-snug text-soft">{d}</p>
              </li>
            ))}
          </ol>
          <p className="mt-5 font-display text-xl font-semibold">VeriTrail solves all eight. See how below.</p>
        </Reveal>
      </section>

      <Section id="numbers" label="The numbers" title="Why the journey matters">
        <ul className="mt-8 grid gap-4 md:grid-cols-3">
          {stats.map((s) => (
            <li key={s.text} className="glass rounded-3xl p-7">
              <p className="font-display text-3xl font-bold text-gradient">{s.big}</p>
              <p className="mt-3 text-soft">{s.text}</p>
            </li>
          ))}
        </ul>
        <p className="mt-4 text-sm text-soft">
          Sources: pre-analytical rejection study (PMC12133014), pre-analytical errors during COVID-19 (PMC8183118), NHSRC
          Janch Mitan poster.
        </p>
        <p className="mt-6 max-w-3xl font-display text-xl font-semibold">
          The weak link is the journey between the village and the lab. That is what VeriTrail protects.
        </p>
      </Section>

      <Section id="new" label="Our USP and what is new" title="Others show where a sample is. VeriTrail shows it was received, accepted and never edited.">
        <ul className="mt-8 grid gap-4 sm:grid-cols-2">
          {ideas.map(([t, d]) => (
            <li key={t} className="glass rounded-3xl p-6">
              <span aria-hidden className="block h-1 w-10 rounded-full bg-accent" />
              <h3 className="mt-4 font-display text-lg font-semibold">{t}</h3>
              <p className="mt-2 text-soft">{d}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="compare" label="Why we are best" title="They track. We prove.">
        <table className="glass mt-8 block w-full rounded-3xl p-4 text-left text-sm md:table md:border-separate md:border-spacing-0 md:p-2">
          <caption className="sr-only">VeriTrail compared with other kinds of systems</caption>
          <thead className="hidden md:table-header-group">
            <tr>
              <td className="p-3" />
              {columns.map((c, i) => (
                <th key={c} scope="col" className={`p-3 font-semibold ${i === 3 ? "rounded-t-2xl bg-iris/30" : "text-soft"}`}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody className="block md:table-row-group">
            {compare.map(([row, cells], r) => (
              <tr key={row} className="block border-b border-white/10 py-3 last:border-0 md:table-row md:py-0">
                <th scope="row" className="block pb-2 font-semibold md:table-cell md:border-t md:border-white/10 md:p-3">{row}</th>
                {cells.map((c, i) => (
                  <td key={columns[i]} className={`flex justify-between gap-4 px-3 py-1.5 md:table-cell md:border-t md:border-white/10 md:p-3 ${
                    i === 3 ? `rounded-xl bg-iris/30 font-semibold md:rounded-none ${r === compare.length - 1 ? "md:rounded-b-2xl" : ""}` : "text-soft"}`}>
                    <span aria-hidden className="md:hidden">{columns[i]}</span><span>{c}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
        <p className="mt-4 text-sm text-soft">
          Based on public descriptions of Ni-kshay, OpenELIS, SENAITE, Onfleet, BinaryMed and Credent. Not a full audit.
        </p>
      </Section>

      <Section id="features" label="Features" title="What you can use today">
        <ul className="mt-8 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {features.map((f) => <li key={f} className="glass rounded-2xl p-4 text-sm">{f}</li>)}
        </ul>
        <p className="mt-4 text-sm text-soft">Simulated in this demo: patient messages, box sensor, PDF attach and the help assistant.</p>
      </Section>
    </>
  );
}
