import { Suspense } from "react";
import Navbar from "@/components/ui/Navbar";
import Footer from "@/components/ui/Footer";
import LoginCards from "./LoginCards";
import BrandMark from "@/components/ui/BrandMark";

export const metadata = { title: "Sign in | VeriTrail" };

export default function LoginPage() {
  return (
    <>
      <Navbar links={[{ href: "/", label: "Overview" }, { href: "/login", label: "Sign in" }]} />
      <main id="main" className="mx-auto w-full max-w-6xl flex-1 px-5 py-12 sm:py-16">
        <p className="label-mono flex items-center gap-3 text-soft">
          <BrandMark height={32} />
          Demo sign in
        </p>
        <h1 className="mt-3 font-display text-3xl font-bold sm:text-5xl">
          Pick a role to <span className="text-gradient">step in</span>
        </h1>
        <p className="mt-4 max-w-2xl text-soft">
          One tap signs you in. Open VeriTrail on several phones or tabs at once and sign in as different roles to watch a
          handoff get confirmed from both sides. Every patient, place and person here is fictional.
        </p>
        <Suspense fallback={null}>
          <LoginCards />
        </Suspense>
      </main>
      <Footer />
    </>
  );
}
