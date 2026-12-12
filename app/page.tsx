import Navbar from "@/components/ui/Navbar";
import Footer from "@/components/ui/Footer";
import { ButtonLink } from "@/components/ui/Button";
import { LabelPill, StatusPill } from "@/components/ui/Pill";
import LandingSections from "./LandingSections";

const links = [
  { href: "#problem", label: "Problem" },
  { href: "#how", label: "How it works" },
  { href: "#safeguards", label: "Safeguards" },
  { href: "#team", label: "Team" },
];

const steps = [
  {
    n: "01",
    title: "Register and label",
    body: "The nurse links each sample to a permanent patient code like PID-000123 and picks the test, which shows the right tube and cap colour. VeriTrail gives the sample a code like VT-1042 and a label that shows the patient code, never the name. If the same sample is entered twice, the copy is linked to the original, never deleted.",
  },
  {
    n: "02",
    title: "Both sides confirm each handoff",
    body: "The centre says it sent the sample and the courier says they picked it up. The courier says they handed it over and the lab says it arrived. A handoff only counts when both records exist and agree. Tubes can travel as one bundle, picked up with one scan and passed between couriers only when both confirm.",
  },
  {
    n: "03",
    title: "Clashes go to a supervisor",
    body: "If the lab says it received a sample before the centre sent it, nothing is overwritten. Both records are kept, the sample is flagged, and a supervisor picks the right one with a reason that stays in the history.",
  },
  {
    n: "04",
    title: "Reports pass a gate",
    body: "A report can be signed off only when every handoff is confirmed, the lab accepted the sample, the result matches the sample and its test, nothing is open, and the record checks out. A rejected sample can never show as tested: the centre is asked to collect again and the patient gets a simulated message.",
  },
];

const problems = [
  { t: "Sent but never acknowledged", d: "A centre marks a sample as dispatched and the lab has no matching record." },
  { t: "Clocks that disagree", d: "Records sync late from phones without signal, so times arrive out of order." },
  { t: "The same sample twice", d: "Two facilities enter the same specimen and both copies move forward." },
  { t: "Rejected but shown as done", d: "A sample rejected for quality still appears complete in another record." },
];

export default function Landing() {
  return (
    <>
      <Navbar links={links} action={<ButtonLink href="/login" className="min-h-10 px-4">Sign in</ButtonLink>} />
      <main id="main" className="flex-1">
        {/* Hero */}
        <section className="mx-auto grid w-full max-w-6xl items-center gap-14 px-5 pb-20 pt-14 md:pt-20 xl:grid-cols-[1.15fr_1fr]">
          <div>
            <LabelPill mark>Diagnostic sample integrity</LabelPill>
            <h1 className="mt-6 font-display text-[2.6rem] font-bold leading-[1.02] sm:text-6xl lg:text-7xl">
              Every specimen. Every handoff. <span className="text-gradient">Verified.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg text-soft">
              VeriTrail follows each sample from the village health centre to the laboratory. Both sides confirm every
              handoff, late or clashing records go to a supervisor, and a rejected sample can never get an approved
              report.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <ButtonLink href="/login">Try the demo</ButtonLink>
              <ButtonLink href="#how" variant="glass">See how it works</ButtonLink>
            </div>
          </div>
          <HeroStack />
        </section>

        <LandingSections />

        {/* Problem */}
        <section id="problem" className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 py-16">
          <p className="label-mono text-soft">The problem</p>
          <h2 className="mt-3 max-w-3xl font-display text-3xl font-bold sm:text-4xl">
            Knowing where a sample is does not prove it was received, accepted and tested.
          </h2>
          <p className="mt-4 max-w-2xl text-soft">
            Rural centres send samples to distant labs. Delays, warm cool boxes and patchy networks break the chain, and
            disconnected records can make a bad sample look fine.
          </p>
          <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {problems.map((p) => (
              <div key={p.t} className="glass rounded-3xl p-6">
                <span className="block h-1 w-10 rounded-full bg-accent" />
                <h3 className="mt-4 font-display text-lg font-semibold">{p.t}</h3>
                <p className="mt-2 text-sm text-soft">{p.d}</p>
              </div>
            ))}
          </div>
        </section>

        {/* How it works: stacking cards */}
        <section id="how" className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 py-16">
          <p className="label-mono text-soft">How it works</p>
          <h2 className="mt-3 font-display text-3xl font-bold sm:text-4xl">Four steps, one honest record</h2>
          <div className="mt-10 space-y-6">
            {steps.map((s, i) => (
              <article
                key={s.n}
                className="glass-solid chamfer md:sticky grid gap-4 p-7 shadow-[0_-20px_60px_-30px_rgba(0,0,0,0.8)] sm:p-10 md:grid-cols-[auto_1fr]"
                style={{ top: `${96 + i * 18}px` }}
              >
                <span className="font-display text-5xl font-bold text-gradient">{s.n}</span>
                <div>
                  <h3 className="font-display text-2xl font-semibold">{s.title}</h3>
                  <p className="mt-3 max-w-2xl text-soft">{s.body}</p>
                </div>
              </article>
            ))}
          </div>
        </section>

        {/* Safeguards bento */}
        <section id="safeguards" className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 py-16">
          <p className="label-mono text-soft">Safeguards</p>
          <h2 className="mt-3 font-display text-3xl font-bold sm:text-4xl">Rules the database enforces, not just the screen</h2>
          <div className="mt-10 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div className="glass rounded-3xl p-7 md:col-span-2 xl:row-span-2">
              <p className="label-mono text-soft">Tamper evident history</p>
              <h3 className="mt-3 font-display text-2xl font-semibold">Every step is chained to the one before it</h3>
              <p className="mt-3 text-soft">
                Each custody record carries a fingerprint of the previous one. Change one old entry and the check fails at
                exactly that step. Press Verify journey on any sample to see it for yourself.
              </p>
              <div className="mt-6 space-y-2 font-mono text-xs">
                {["Registered at centre", "Sent by centre", "Picked up by courier", "Received by lab"].map((l, i) => (
                  <div key={l} className="flex items-center gap-3 rounded-xl bg-white/5 px-3 py-2">
                    <span className="text-faint">#{i + 1}</span>
                    <span className="flex-1">{l}</span>
                    <span className="text-mint">checks out</span>
                  </div>
                ))}
              </div>
            </div>
            {[
              ["2", "sides confirm every handoff"],
              ["10", "checks before a report is signed"],
              ["Append only", "Records are append only. Corrections are new entries, never edits."],
              ["1", "tap to see who did what, and when"],
            ].map(([n, t]) => (
              <div key={t} className="glass rounded-3xl p-7">
                <p className={`font-display font-bold text-gradient ${n.length > 2 ? "text-3xl" : "text-5xl"}`}>{n}</p>
                <p className="mt-2 text-soft">{t}</p>
              </div>
            ))}
          </div>
          <p className="mt-6 max-w-3xl text-soft">
            Every custody entry is chained to the one before it, so any edit to history is detectable. Tamper evident, not tamper proof.
          </p>
          <h3 className="mt-12 font-display text-2xl font-semibold">What the demo does today</h3>
          <ul className="mt-4 grid gap-3 text-soft sm:grid-cols-2">
            {[
              "Test profiles: tube type, cap colour, minimum volume, safe temperature and time limit for each test. The lab confirms the cap colour and tube.",
              "Bundles: several tubes packed with one code, picked up with one scan, relayed between couriers with both confirming, and ticked off at the lab.",
              "Exceptions page: late samples, temperature breaks, missing tubes and wrong tubes, each closed with a written reason.",
              "Rejection without phone calls: a recollection request, a simulated patient message and one tap reassignment to another lab.",
              "Staff IDs: every step shows who did it, with a name and an ID such as NUR-0001.",
              "Public proof: a QR on the label opens a check of the record with no patient details, and a printable audit report lists every entry.",
              "Patient record book: opened with the patient code plus a second check, history shared between centres only with consent, every open logged.",
              "Demo mode: all names and data are fictional, and patient messages are simulated, never sent.",
            ].map((f) => (
              <li key={f} className="glass rounded-2xl p-4 text-sm">{f}</li>
            ))}
          </ul>
        </section>

        {/* Team */}
        <section id="team" className="mx-auto w-full max-w-6xl scroll-mt-24 px-5 py-16">
          <p className="label-mono text-soft">Team</p>
          <h2 className="mt-3 font-display text-3xl font-bold sm:text-4xl">
            Built by Team <span className="text-gradient">Vantaspark</span>
          </h2>
          <div className="mt-10 grid gap-4 sm:grid-cols-2">
            {[
              { n: "Vaibhavi R Sawant", r: "Developer and presenter", i: "VS" },
              { n: "Sweta Kevat", r: "Testing and quality", i: "SK" },
            ].map((m) => (
              <div key={m.n} className="glass chamfer flex items-center gap-5 p-7">
                <span className="flex h-16 w-16 shrink-0 items-center justify-center rounded-2xl bg-accent font-display text-xl font-bold">
                  {m.i}
                </span>
                <div>
                  <p className="font-display text-xl font-semibold">{m.n}</p>
                  <p className="text-soft">{m.r}</p>
                </div>
              </div>
            ))}
          </div>
          <div className="glass mt-10 flex flex-col items-start gap-4 rounded-3xl p-8 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h3 className="font-display text-2xl font-semibold">See a sample travel on the map</h3>
              <p className="mt-1 text-soft">Sign in as any of the four roles on any device. The data is fictional.</p>
            </div>
            <ButtonLink href="/login">Open the demo</ButtonLink>
          </div>
        </section>
      </main>
      <Footer />
    </>
  );
}

function HeroStack() {
  const cards = [
    { code: "VT-1004", status: "problem" as const, label: "Conflict", line: "Lab receipt time is earlier than the centre dispatch.", step: "Supervisor deciding" },
    { code: "VT-1008", status: "waiting" as const, label: "Waiting", line: "With the courier. Waiting for delivery to the lab.", step: "Last seen 1 min ago" },
    { code: "VT-1001", status: "verified" as const, label: "Verified", line: "Every handoff confirmed by both sides. Report authorised.", step: "8 of 8 checks passed" },
  ];
  return (
    <div className="relative mx-auto h-[360px] w-full max-w-md sm:h-[400px]" aria-label="Example specimen cards">
      {cards.map((c, i) => {
        const front = i === cards.length - 1;
        return (
          <div
            key={c.code}
            className="chamfer glass-solid absolute inset-x-0 p-6"
            style={{
              top: `${i * 70}px`,
              transform: `rotate(${(i - 1) * -5}deg) translateX(${(1 - i) * 18}px)`,
              zIndex: i,
              filter: front ? undefined : `brightness(${0.5 + i * 0.15}) saturate(0.8)`,
              border: "1px solid rgb(255 255 255 / 0.12)",
            }}
            aria-hidden={!front}
          >
            <div className="flex items-center justify-between">
              <span className="font-mono text-sm tracking-widest">{c.code}</span>
              <StatusPill tone={c.status} pulse={front}>{c.label}</StatusPill>
            </div>
            <p className="mt-4 font-display text-lg font-semibold">{c.line}</p>
            <p className="label-mono mt-4 text-soft">{c.step}</p>
            {front ? (
              <div className="mt-4 flex gap-1.5" aria-hidden>
                {Array.from({ length: 8 }).map((_, j) => (
                  <span key={j} className="h-1.5 flex-1 rounded-full bg-mint" />
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
