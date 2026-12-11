import { randomBytes, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { supabaseServer } from "@/lib/supabase/server";

const ROLES = ["nurse", "courier", "lab", "supervisor"] as const;

// Supervisors create staff accounts here. The account is made on the server with the service key,
// so sign up stays closed for everyone else. No password is shown or sent.
export async function POST(request: Request) {
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) return NextResponse.json({ ok: false, message: "Sign in first." }, { status: 401 });
  const { data: me } = await sb.from("profiles").select("role").eq("id", auth.user.id).maybeSingle();
  if (me?.role !== "supervisor") return NextResponse.json({ ok: false, message: "Only a supervisor can create staff IDs." }, { status: 403 });

  const body = (await request.json().catch(() => ({}))) as { name?: string; role?: string; centre?: string };
  const name = (body.name ?? "").trim();
  const role = ROLES.find((r) => r === body.role);
  if (name.length < 2 || name.length > 80) return NextResponse.json({ ok: false, message: "Enter the full name." }, { status: 400 });
  if (!role) return NextResponse.json({ ok: false, message: "Pick a role." }, { status: 400 });

  const admin = supabaseAdmin();
  let facility: string | null = null;
  if (role === "nurse" || role === "lab") {
    const { data: f } = await admin.from("facilities").select("id, kind").eq("id", body.centre ?? "").maybeSingle();
    if (!f || f.kind !== (role === "nurse" ? "centre" : "lab")) {
      return NextResponse.json({ ok: false, message: role === "nurse" ? "Pick the health centre." : "Pick the lab." }, { status: 400 });
    }
    facility = f.id;
  }
  const email = `staff-${randomUUID().slice(0, 8)}@veritrail.staff`;
  const { data: created, error } = await admin.auth.admin.createUser({ email, password: randomBytes(24).toString("base64url"), email_confirm: true });
  if (error || !created.user) return NextResponse.json({ ok: false, message: "The account could not be created. Try again." }, { status: 500 });
  const { data: prof, error: pe } = await admin
    .from("profiles")
    .insert({ id: created.user.id, full_name: name, role, facility_id: facility })
    .select("staff_id")
    .single();
  if (pe || !prof) {
    await admin.auth.admin.deleteUser(created.user.id);
    return NextResponse.json({ ok: false, message: "The staff record could not be saved. Try again." }, { status: 500 });
  }
  return NextResponse.json({ ok: true, message: `Created ${name}, ${prof.staff_id}. They sign in once the invite step is built.`, staff_id: prof.staff_id });
}
