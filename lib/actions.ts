"use client";

import { useCallback, useRef, useState } from "react";
import { supabaseBrowser } from "./supabase/client";

export type Outcome = { ok: boolean; message: string; why?: string | null; next?: string | null; data?: Record<string, unknown> };

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`;
}

export async function callRpc(fn: string, args: Record<string, unknown>): Promise<Outcome> {
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    return { ok: false, message: "You are offline, so nothing was saved.", next: "Try again when the connection is back. Your entry is still on the screen." };
  }
  try {
    const { data, error } = await supabaseBrowser().rpc(fn, args);
    if (error) {
      const code = (error as { code?: string }).code ?? "";
      if (code.startsWith("VT")) {
        // A refused action leaves no row, so record the refusal separately. Never blocks the screen.
        void supabaseBrowser()
          .rpc("log_refusal", {
            p_action: fn,
            p_code: code,
            p_reason: error.message,
            p_specimen: typeof args.p_specimen === "string" ? args.p_specimen : null,
          })
          .then(() => undefined, () => undefined);
        return { ok: false, message: error.message, why: (error as { details?: string }).details, next: (error as { hint?: string }).hint };
      }
      if (code === "PGRST301" || /JWT/i.test(error.message)) {
        return { ok: false, message: "Your sign in has expired.", next: "Sign in again from the login page." };
      }
      return { ok: false, message: "The server could not save this.", why: error.message, next: "Try again in a moment." };
    }
    const d = (data ?? {}) as Record<string, unknown>;
    return {
      ok: d.ok !== false,
      message: (d.message as string) ?? "Saved.",
      why: (d.why as string) ?? null,
      next: (d.next as string) ?? null,
      data: d,
    };
  } catch {
    return { ok: false, message: "Could not reach the server.", next: "Check your connection and try again." };
  }
}

// One request id per intended action. A retry after a network error reuses it, so it is never counted twice.
export function useAction(fn: string) {
  const key = useRef<string>(newKey());
  const [busy, setBusy] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const run = useCallback(
    async (args: Record<string, unknown>) => {
      setBusy(true);
      const res = await callRpc(fn, { ...args, p_idempotency_key: key.current });
      const networkFailure = !res.ok && (res.message.startsWith("Could not reach") || res.message.startsWith("You are offline"));
      if (!networkFailure) key.current = newKey();
      setOutcome(res);
      setBusy(false);
      return res;
    },
    [fn]
  );
  return { run, busy, outcome, clear: () => setOutcome(null) };
}
