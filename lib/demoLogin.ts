import type { Role } from "./demo";

export type LoginResult = { ok: true } | { ok: false; message: string; next?: string };

// Signs in one of the demo accounts through the server route. The password never reaches the browser.
// Pass a role for its main account, or an account key such as nurse.valpoi for a facility.
export async function demoLogin(account: Role | string): Promise<LoginResult> {
  try {
    const res = await fetch("/api/demo-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ account }),
    });
    const data = await res.json();
    return data.ok ? { ok: true } : { ok: false, message: data.message, next: data.next };
  } catch {
    return { ok: false, message: "Could not reach the server.", next: "Check your connection and try again." };
  }
}
