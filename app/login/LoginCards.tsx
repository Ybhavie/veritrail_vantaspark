"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ROLES, type Role } from "@/lib/demo";
import { demoLogin } from "@/lib/demoLogin";
import type { FacilityChoice } from "@/lib/demoAccounts";
import { useOnline } from "@/components/ui/States";

type Card = { title: string; tag: string; desc: string; short: string; tone: string; icon: string };

const CARDS: Record<Role, Card> = {
  nurse: {
    title: "Sign in as Nurse",
    tag: "Collection centre",
    desc: "Register patient samples, seal transport pouches, and confirm courier pickups.",
    short: "Register patient samples, seal pouches, and confirm courier pickups.",
    tone: "#f472c0",
    icon: "M7 3v3M5.5 6h3M6 6v11a1 1 0 002 0V6M6 10h2M6 13h2M15 7h3l1 3v9a1 1 0 01-1 1h-3a1 1 0 01-1-1v-9zM14.5 13h4M14.5 16h4M15.5 4h2v3h-2z",
  },
  courier: {
    title: "Sign in as Courier",
    tag: "Transit route",
    desc: "Confirm pickup custody, log cold-box temperature, and hand samples to the lab.",
    short: "Confirm pickup custody, log cold-box temperature, and deliver to lab.",
    tone: "#c9b2ff",
    icon: "M2 6h11v10H2zM13 9h4l3 3v4h-7M6 18.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM17 18.5a1.5 1.5 0 100-3 1.5 1.5 0 000 3z",
  },
  lab: {
    title: "Sign in as Laboratory",
    tag: "Testing bench",
    desc: "Verify incoming seals, check vial counts, and reject compromised samples.",
    short: "Verify incoming seals, check vial counts, and block damaged samples.",
    tone: "#ff7aa8",
    icon: "M10 3l3 1-3 8-3-1zM8 12a5 5 0 008 3M6 20h12M9 17h6M12 17v3",
  },
  supervisor: {
    title: "Sign in as Doctor or Supervisor",
    tag: "Oversight",
    desc: "Resolve conflicting records, track couriers on the map, and oversee report approvals.",
    short: "Resolve conflicts, follow transit on the map, and oversee report approvals.",
    tone: "#34e3a0",
    icon: "M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6zM12 13a2 2 0 100-4 2 2 0 000 4zM8.5 16.5a4 4 0 017 0",
  },
};

function Icon({ card }: { card: Card }) {
  return (
    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-white/15 bg-violet/70 sm:h-[42px] sm:w-[42px]">
      <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden fill="none" stroke={card.tone} strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
        <path d={card.icon} />
      </svg>
    </span>
  );
}

function Arrow({ tone }: { tone: string }) {
  return (
    <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden className="shrink-0 transition group-hover:translate-x-1">
      <path d="M3 10h13M11 5l5 5-5 5" fill="none" stroke={tone} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export default function LoginCards({ choices }: { choices: Partial<Record<Role, FacilityChoice[]>> }) {
  const router = useRouter();
  const params = useSearchParams();
  const online = useOnline();
  const [busy, setBusy] = useState<string | null>(null);
  const [picking, setPicking] = useState<Role | null>(null);
  const [error, setError] = useState<{ message: string; next?: string } | null>(null);

  async function signIn(account: string) {
    setBusy(account);
    setError(null);
    const r = await demoLogin(account);
    if (!r.ok) {
      setError({ message: r.message, next: r.next });
      setBusy(null);
      return;
    }
    const next = params.get("next");
    router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/home");
    router.refresh();
  }

  return (
    <>
      {!online ? (
        <p role="status" className="mt-6 rounded-2xl border border-amber/40 bg-amber/10 p-4 text-amber">
          You are offline. Sign in needs a connection.
        </p>
      ) : null}
      {error ? (
        <div role="alert" className="mt-6 rounded-2xl border border-rose/40 bg-rose/10 p-4">
          <p className="font-semibold text-[#ffb3c0]">{error.message}</p>
          {error.next ? <p className="mt-1 text-soft">{error.next}</p> : null}
        </div>
      ) : null}
      <ul className="mt-8 grid items-start gap-5 sm:mt-10 md:grid-cols-2">
        {ROLES.map((role, i) => {
          const card = CARDS[role];
          return (
            <li key={role} className="card-in flex flex-col" style={{ animationDelay: `${i * 110}ms` }}>
              <button
                onClick={() => {
                  // Roles with more than one facility pick the facility first.
                  if ((choices[role]?.length ?? 0) > 1) setPicking(picking === role ? null : role);
                  else signIn(role);
                }}
                aria-expanded={(choices[role]?.length ?? 0) > 1 ? picking === role : undefined}
                disabled={busy !== null || !online}
                aria-label={card.title}
                className="role-card chamfer group flex w-full flex-1 flex-col rounded-[20px] p-5 text-left transition duration-300 hover:-translate-y-1 hover:shadow-[0_18px_40px_-18px_rgba(237,36,157,0.55)] disabled:opacity-60 sm:p-7"
              >
                {/* Phone layout */}
                <span className="flex items-center gap-4 sm:hidden">
                  <Icon card={card} />
                  <span className="flex-1 font-display text-[1.15rem] font-bold leading-snug">{card.title}</span>
                  <Arrow tone={card.tone} />
                </span>
                <span className="mt-4 text-soft sm:hidden">{busy?.split(".")[0] === role ? "Signing in" : card.short}</span>

                {/* Tablet and desktop layout */}
                <span className="hidden items-start justify-between sm:flex">
                  <Icon card={card} />
                  <span className="label-mono text-xs" style={{ color: role === "supervisor" ? card.tone : "rgb(255 255 255 / 0.8)" }}>
                    {card.tag}
                  </span>
                </span>
                <span className="mt-8 hidden font-display text-xl font-bold sm:block">{card.title}</span>
                <span className="mt-2 hidden flex-1 text-sm text-soft sm:block">{card.desc}</span>
                <span className="mt-6 hidden items-center justify-between border-t border-white/10 pt-4 sm:flex">
                  <span className="label-mono text-xs" style={{ color: card.tone }}>
                    {busy?.split(".")[0] === role ? "Signing in" : (choices[role]?.length ?? 0) > 1 ? role === "courier" ? "Tap to pick a courier" : "Tap to pick a facility" : "Tap to enter"}
                  </span>
                  <Arrow tone={card.tone} />
                </span>
              </button>
              {picking === role ? (
                <div className="mt-3 rounded-[16px] border border-white/15 bg-navy/80 p-4">
                  <p className="text-sm text-soft">{role === "nurse" ? "Which health centre?" : role === "courier" ? "Which courier?" : "Which lab?"}</p>
                  <ul className="mt-3 grid gap-2">
                    {choices[role]!.map((c) => (
                      <li key={c.key}>
                        <button
                          type="button"
                          onClick={() => signIn(c.key)}
                          disabled={busy !== null || !online}
                          className="flex min-h-12 w-full items-center justify-between rounded-[12px] border border-white/15 bg-white/5 px-4 text-left font-semibold transition hover:border-white/40 disabled:opacity-70"
                        >
                          <span>{c.facilityName}</span>
                          <span className="label-mono text-xs text-soft">{busy === c.key ? "Signing in" : "Enter"}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </>
  );
}
