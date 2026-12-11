import { Suspense } from "react";
import Navbar from "@/components/ui/Navbar";
import LoginCards from "./LoginCards";
import QuickDemo from "./QuickDemo";

export const metadata = { title: "Sign in | VeriTrail" };

export default function LoginPage() {
  return (
    <>
      <Navbar
        links={[
          { href: "/", label: "Overview" },
          { href: "/login", label: "Role sign in" },
          { href: "/home", label: "Dashboard" },
        ]}
        status={{ long: "Demo ready", short: "Demo" }}
        action={<QuickDemo />}
      />
      <main id="main" className="mx-auto w-full max-w-4xl flex-1 px-5 pb-20 pt-10 sm:pt-24">
        <header className="sm:text-center">
          <p className="label-mono text-pink">One-tap role access</p>
          <h1 className="mt-3 font-display text-4xl font-bold leading-tight sm:text-[2.6rem]">Choose your role to sign in</h1>
          <p className="mt-3 text-lg text-soft sm:hidden">Tap any station below to open its workspace.</p>
          <p className="mx-auto mt-3 hidden max-w-xl text-soft sm:block">
            Select a station below to open its live VeriTrail workspace. No password is needed in the demo.
          </p>
        </header>
        <Suspense fallback={null}>
          <LoginCards />
        </Suspense>
      </main>
    </>
  );
}
