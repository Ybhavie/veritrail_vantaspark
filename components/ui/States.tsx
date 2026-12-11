"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Button } from "./Button";

export function Loading({ label = "Loading" }: { label?: string }) {
  return (
    <div role="status" aria-live="polite" className="space-y-3">
      <span className="sr-only">{label}</span>
      <div className="skeleton h-6 w-1/3" />
      <div className="skeleton h-24 w-full" />
      <div className="skeleton h-24 w-full" />
    </div>
  );
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="glass rounded-3xl p-8 text-center">
      <p className="font-display text-lg font-semibold">{title}</p>
      {children ? <p className="mx-auto mt-2 max-w-md text-soft">{children}</p> : null}
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function ErrorState({ title = "Something went wrong", message, onRetry }: { title?: string; message?: string; onRetry?: () => void }) {
  return (
    <div role="alert" className="rounded-3xl border border-rose/40 bg-rose/10 p-6">
      <p className="font-display font-semibold text-[#ffb3c0]">{title}</p>
      {message ? <p className="mt-1 text-soft">{message}</p> : null}
      {onRetry ? (
        <Button variant="glass" className="mt-4" onClick={onRetry}>
          Try again
        </Button>
      ) : null}
    </div>
  );
}

export function useOnline() {
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  return online;
}

export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return (
    <div role="status" className="no-print fixed inset-x-3 bottom-3 z-50 mx-auto max-w-xl rounded-2xl border border-amber/50 bg-[#2b2210] px-4 py-3 text-sm text-amber shadow-lg">
      You are offline. You can keep reading this page. Actions will not be saved until the connection is back.
    </div>
  );
}
