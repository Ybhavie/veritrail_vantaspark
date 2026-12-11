"use client";

import { useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ROLE_INFO, ROLES, type Role } from "@/lib/demo";
import { useOnline } from "@/components/ui/States";

const icons: Record<Role, string> = {
  nurse: "M12 4v16M4 12h16",
  courier: "M3 16h2a2 2 0 104 0h6a2 2 0 104 0h2v-4l-3-5h-5v9M3 16V7h11",
  lab: "M9 3h6M10 3v6l-5 9a2 2 0 002 3h10a2 2 0 002-3l-5-9V3",
  supervisor: "M12 3l8 4v5c0 5-3.5 8-8 9-4.5-1-8-4-8-9V7z M9 12l2 2 4-4",
};

export default function LoginCards() {
  const router = useRouter();
  const params = useSearchParams();
  const online = useOnline();
  const [busy, setBusy] = useState<Role | null>(null);
  const [error, setError] = useState<{ message: string; next?: string } | null>(null);

  async function signIn(role: Role) {
    setBusy(role);
    setError(null);
    try {
      const res = await fetch("/api/demo-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role }),
      });
      const data = await res.json();
      if (!data.ok) {
        setError({ message: data.message, next: data.next });
        setBusy(null);
        return;
      }
      const next = params.get("next");
      router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/home");
      router.refresh();
    } catch {
      setError({ message: "Could not reach the server.", next: "Check your connection and try again." });
      setBusy(null);
    }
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
      <ul className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {ROLES.map((role) => {
          const info = ROLE_INFO[role];
          return (
            <li key={role}>
              <button
                onClick={() => signIn(role)}
                disabled={busy !== null || !online}
                className="glass chamfer group flex h-full min-h-56 w-full flex-col p-6 text-left transition hover:-translate-y-1 hover:bg-white/10 disabled:opacity-60"
              >
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-accent">
                  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d={icons[role]} />
                  </svg>
                </span>
                <span className="label-mono mt-5 text-soft">{info.title}</span>
                <span className="mt-1 font-display text-xl font-bold">{info.person}</span>
                <span className="text-sm text-soft">{info.place}</span>
                <span className="mt-3 flex-1 text-sm text-soft">{info.does}</span>
                <span className="mt-5 inline-flex min-h-11 items-center gap-2 font-semibold text-white">
                  {busy === role ? "Signing in" : `Sign in as ${info.title.toLowerCase()}`}
                  <span aria-hidden className="transition group-hover:translate-x-1">&rarr;</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}
