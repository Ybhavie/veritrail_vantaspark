import type { Role } from "./demo";

export type LoginResult = { ok: true } | { ok: false; message: string; next?: string };

// Signs in one of the demo accounts through the server route. The password never reaches the browser.
export async function demoLogin(role: Role): Promise<LoginResult> {
  try {
    const res = await fetch("/api/demo-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role }),
    });
    const data = await res.json();
    return data.ok ? { ok: true } : { ok: false, message: data.message, next: data.next };
  } catch {
    return { ok: false, message: "Could not reach the server.", next: "Check your connection and try again." };
  }
}
