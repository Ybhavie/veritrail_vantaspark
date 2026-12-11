import { NextResponse } from "next/server";
import { supabaseServer } from "@/lib/supabase/server";
import { ROLE_INFO, type Role } from "@/lib/demo";

export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { role?: string };
  const role = body.role as Role;
  if (!role || !(role in ROLE_INFO)) {
    return NextResponse.json({ ok: false, message: "Pick one of the four demo roles." }, { status: 400 });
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
  const { error } = await supabase.auth.signInWithPassword({ email: ROLE_INFO[role].email, password });
  if (error) {
    return NextResponse.json(
      { ok: false, message: "Could not sign in to the demo account.", next: "The demo accounts may not exist yet. Run npm run seed, then try again." },
      { status: 401 }
    );
  }
  return NextResponse.json({ ok: true });
}
