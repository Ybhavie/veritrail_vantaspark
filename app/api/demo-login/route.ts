import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { demoLoginEnabled, findDemoAccount } from "@/lib/demoAccounts";

export async function POST(request: Request) {
  if (!demoLoginEnabled()) {
    return NextResponse.json({ ok: false, message: "Demo sign in is turned off on this server." }, { status: 403 });
  }
  const body = (await request.json().catch(() => ({}))) as { account?: string; role?: string };
  // A role alone means that role's main demo account.
  const account = findDemoAccount(String(body.account ?? body.role ?? ""));
  if (!account) {
    return NextResponse.json({ ok: false, message: "Pick one of the demo accounts." }, { status: 400 });
  }
  const password = process.env.DEMO_PASSWORD;
  if (!password || !process.env.NEXT_PUBLIC_SUPABASE_URL) {
    return NextResponse.json(
      { ok: false, message: "Demo sign in is not set up on this server yet.", next: "Add the Supabase settings and DEMO_PASSWORD, then run the seed." },
      { status: 503 }
    );
  }
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  const { error } = await supabase.auth.signInWithPassword({ email: account.email, password });
  if (error) {
    return NextResponse.json(
      { ok: false, message: "Could not sign in to the demo account.", next: "The demo accounts may not exist yet. Run npm run seed, then try again." },
      { status: 401 }
    );
  }
  return NextResponse.json({ ok: true });
}
