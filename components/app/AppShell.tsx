"use client";

import HelpPanel from "@/components/app/HelpPanel";
import { useEffect, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Navbar, { type NavLink } from "@/components/ui/Navbar";
import Footer from "@/components/ui/Footer";
import { OfflineBanner } from "@/components/ui/States";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ROLE_INFO, type Role } from "@/lib/demo";
import { useProfile } from "./ProfileContext";

const NAV: Record<Role, NavLink[]> = {
  nurse: [
    { href: "/home", label: "Home" },
    { href: "/specimens/new", label: "New specimen" },
    { href: "/nurse", label: "My specimens" },
    { href: "/recollections", label: "Recollections" },
    { href: "/patients", label: "Record book" },
  ],
  courier: [
    { href: "/home", label: "Home" },
    { href: "/courier", label: "My route" },
    { href: "/courier/trip", label: "Trip map" },
  ],
  lab: [
    { href: "/home", label: "Home" },
    { href: "/lab", label: "Receive" },
  ],
  supervisor: [
    { href: "/overview", label: "Summary" },
    { href: "/home", label: "Home" },
    { href: "/supervisor", label: "Dashboard" },
    { href: "/reports", label: "Report gate" },
    { href: "/audit", label: "Audit trail" },
    { href: "/activity", label: "Activity" },
    { href: "/profiles", label: "Test profiles" },
    { href: "/recollections", label: "Recollections" },
    { href: "/conflicts", label: "Conflicts" },
    { href: "/exceptions", label: "Exceptions" },
    { href: "/outbox", label: "Outbox" },
    { href: "/staff", label: "Staff" },
    { href: "/patients", label: "Record book" },
  ],
};

export default function AppShell({ children }: { children: React.ReactNode }) {
  const profile = useProfile();
  const router = useRouter();
  const pathname = usePathname();
  const [leaving, setLeaving] = useState(false);

  // Time based alerts are checked by the database. Any open screen nudges the check.
  useEffect(() => {
    const sb = supabaseBrowser();
    const tick = () => {
      if (navigator.onLine) sb.rpc("scan_alerts").then(() => undefined);
    };
    tick();
    const id = setInterval(tick, 30000);
    return () => clearInterval(id);
  }, []);

  async function signOut() {
    setLeaving(true);
    await fetch("/api/logout", { method: "POST" }).catch(() => undefined);
    await supabaseBrowser().auth.signOut().catch(() => undefined);
    router.replace("/login");
    router.refresh();
  }

  return (
    <>
      <Navbar
        links={NAV[profile.role]}
        action={
          <div className="flex items-center gap-2">
            <span className="hidden text-right text-xs leading-tight xl:block">
              <span className="block font-semibold">{profile.full_name}</span>
              <span className="text-soft">{ROLE_INFO[profile.role].title}</span>
            </span>
            <button
              onClick={signOut}
              disabled={leaving}
              className="bg-accent min-h-11 rounded-full px-4 text-sm font-semibold disabled:opacity-60"
            >
              {leaving ? "Signing out" : "Sign out"}
            </button>
          </div>
        }
      />
      <main id="main" key={pathname} className="page-fade mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-5 sm:py-10">
        {children}
      </main>
      <Footer />
      <OfflineBanner />
      <HelpPanel role={profile.role} />
    </>
  );
}
