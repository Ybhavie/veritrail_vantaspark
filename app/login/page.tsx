import { Suspense } from "react";
import Navbar from "@/components/ui/Navbar";
import LoginCards from "./LoginCards";
import QuickDemo from "./QuickDemo";
import { demoLoginEnabled, facilityChoices } from "@/lib/demoAccounts";

export const metadata = { title: "Sign in | VeriTrail" };

export default function LoginPage() {
  const enabled = demoLoginEnabled();
  // Nurses are tied to one centre, so the nurse card signs in with one tap.
  const choices = { lab: facilityChoices("lab"), courier: facilityChoices("courier") };
  return (
    <>
      <Navbar
        links={[
          { href: "/", label: "Overview" },
          { href: "/login", label: "Role sign in" },
          { href: "/home", label: "Dashboard" },
        ]}
        status={{ long: "Demo ready", short: "Demo" }}
        action={enabled ? <QuickDemo /> : undefined}
      />
      <div aria-hidden className="login-bg">
        <span className="blob blob-a" />
        <span className="blob blob-b" />
        <span className="blob blob-c" />
      </div>
      <main id="main" className="relative z-[1] mx-auto w-full max-w-4xl flex-1 px-5 pb-20 pt-10 sm:pt-24">
        <header className="sm:text-center">
          <p className="label-mono text-pink">Demo accounts, fake data only</p>
          <h1 className="mt-3 font-display text-4xl font-bold leading-tight sm:text-[2.6rem]">Choose your role to sign in</h1>
          <p className="mt-3 text-lg text-soft sm:hidden">Tap any station below to open its workspace.</p>
          <p className="mx-auto mt-3 hidden max-w-xl text-soft sm:block">
            Select a station below to open its demo VeriTrail workspace. No password is needed in the demo.
          </p>
        </header>
        {enabled ? (
          <Suspense fallback={null}>
            <LoginCards choices={choices} />
          </Suspense>
        ) : (
          <p role="status" className="mt-8 rounded-2xl border border-white/15 bg-white/5 p-5 text-soft sm:text-center">
            Demo sign in is turned off on this server.
          </p>
        )}
      </main>
    </>
  );
}
