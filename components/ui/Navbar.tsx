"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import { useOnline } from "./States";
import BrandMark from "./BrandMark";

export type NavLink = { href: string; label: string };

export function Logo() {
  return (
    <Link href="/" className="flex min-h-11 items-center gap-2 font-display text-lg font-bold">
      <BrandMark height={28} />
      <span aria-hidden>VeriTrail</span>
    </Link>
  );
}

export default function Navbar({
  links,
  action,
  status,
}: {
  links: NavLink[];
  action?: ReactNode;
  status?: { long: string; short: string };
}) {
  const path = usePathname();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  return (
    <header className="no-print sticky top-3 z-40 px-3">
      <nav aria-label="Main" className="glass mx-auto flex max-w-6xl items-center gap-3 rounded-full py-1.5 pl-5 pr-2">
        <Logo />
        <ul className="nav-scroll mx-auto hidden min-w-0 flex-1 items-center gap-0.5 overflow-x-auto rounded-full bg-white/5 p-1 lg:flex">
          {links.map((l) => {
            const active = path === l.href || (l.href !== "/" && path.startsWith(l.href + "/"));
            return (
              <li key={l.href} className="shrink-0">
                <Link
                  href={l.href}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-11 items-center whitespace-nowrap rounded-full px-2.5 text-[13px] font-semibold transition ${
                    active ? "bg-white/15 text-white" : "text-soft hover:text-white"
                  }`}
                >
                  {l.label}
                </Link>
              </li>
            );
          })}
        </ul>
        {status && online ? (
          <span className="label-mono ml-auto inline-flex items-center gap-2 rounded-full bg-mint px-3 py-1 text-[#0b2a1e] lg:ml-0">
            <span className="h-2 w-2 rounded-full bg-[#0b2a1e]" />
            <span className="sm:hidden">{status.short}</span>
            <span className="hidden sm:inline">{status.long}</span>
          </span>
        ) : (
          <span
            className={`label-mono ml-auto hidden items-center gap-2 rounded-full border px-3 py-1 sm:inline-flex lg:ml-0 ${
              online ? "border-mint/40 bg-mint/10 text-mint" : "border-amber/40 bg-amber/10 text-amber"
            }`}
          >
            <span className={`h-2 w-2 rounded-full ${online ? "bg-mint pulse-dot" : "bg-amber"}`} />
            {online ? "Demo" : "Offline"}
          </span>
        )}
        <div className="ml-auto hidden sm:ml-0 sm:block">{action}</div>
        <button
          className={`flex h-11 w-11 items-center justify-center rounded-full border border-white/15 bg-navy lg:hidden ${status ? "" : "ml-auto sm:ml-0"}`}
          aria-expanded={open}
          aria-controls="mobile-menu"
          aria-label={open ? "Close menu" : "Open menu"}
          onClick={() => setOpen((o) => !o)}
        >
          <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden>
            {open ? (
              <path d="M5 5l10 10M15 5L5 15" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            ) : (
              <path d="M3 6h14M3 10h14M3 14h14" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            )}
          </svg>
        </button>
      </nav>
      {open ? (
        <div id="mobile-menu" className="glass-solid mx-auto mt-2 max-w-6xl rounded-3xl p-3 lg:hidden">
          <ul className="flex flex-col">
            {links.map((l) => (
              <li key={l.href}>
                <Link
                  href={l.href}
                  onClick={() => setOpen(false)}
                  className="flex min-h-12 items-center rounded-2xl px-4 font-semibold hover:bg-white/10"
                >
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
          {action ? <div className="mt-2 px-2 pb-1 sm:hidden">{action}</div> : null}
        </div>
      ) : null}
    </header>
  );
}
