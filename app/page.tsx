import Navbar from "@/components/ui/Navbar";
import Footer from "@/components/ui/Footer";
import { ButtonLink } from "@/components/ui/Button";
import { LabelPill } from "@/components/ui/Pill";

export default function Landing() {
  return (
    <>
      <Navbar
        links={[{ href: "/", label: "Overview" }]}
        action={<ButtonLink href="/login" className="min-h-10 px-4">Sign in</ButtonLink>}
      />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-5 py-16 sm:py-24">
        <LabelPill>Diagnostic sample integrity</LabelPill>
        <h1 className="mt-6 max-w-4xl font-display text-4xl font-bold leading-[1.05] sm:text-6xl">
          Every specimen, every handoff, <span className="text-gradient">verified</span>.
        </h1>
        <p className="mt-6 max-w-2xl text-lg text-soft">
          VeriTrail follows each sample from the village health centre to the laboratory. Both sides confirm every
          handoff, late or clashing records go to a supervisor, and a rejected sample can never get an approved report.
        </p>
        <div className="mt-8 flex flex-wrap gap-3">
          <ButtonLink href="/login">Try the demo</ButtonLink>
        </div>
      </main>
      <Footer />
    </>
  );
}
