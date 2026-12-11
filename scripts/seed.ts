// Loads sample-data/veritrail_sample_data.json: facilities, the four fictional demo accounts and the specimens.
import { createClient } from "@supabase/supabase-js";
import { need, DEMO_DATA, DEMO_USERS } from "./env";

const url = need("NEXT_PUBLIC_SUPABASE_URL");
const service = need("SUPABASE_SERVICE_ROLE_KEY");
const password = need("DEMO_PASSWORD");
const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

async function main() {
  // Stop before changing anything if the latest migration has not been run.
  const { error: me } = await admin.from("demo_seed").select("id").limit(1);
  if (me) throw new Error("Run supabase/migrations/009_match_sample_data.sql in the Supabase SQL Editor first. " + me.message);
  const { error: ue } = await admin.from("facilities").upsert(
    DEMO_DATA.facilities.map((f) => ({ code: f.id, name: f.name, kind: f.kind, town: f.name.split(" ")[0], lat: f.lat, lng: f.lng })),
    { onConflict: "code" }
  );
  if (ue) throw new Error("Could not save facilities. Did you run the latest migration? " + ue.message);
  const { data: facilities, error: fe } = await admin.from("facilities").select("id, code");
  if (fe) throw new Error("Could not read facilities. Did you run supabase/schema.sql? " + fe.message);
  const list = await admin.auth.admin.listUsers({ perPage: 200 });
  if (list.error) throw list.error;
  for (const u of DEMO_USERS) {
    let user = list.data.users.find((x) => x.email === u.email);
    if (!user) {
      const created = await admin.auth.admin.createUser({ email: u.email, password, email_confirm: true });
      if (created.error) throw created.error;
      user = created.data.user;
    } else {
      const upd = await admin.auth.admin.updateUserById(user.id, { password, email_confirm: true });
      if (upd.error) throw upd.error;
    }
    const facility_id = u.facility ? facilities!.find((f) => f.code === u.facility)?.id ?? null : null;
    const { error } = await admin.from("profiles").upsert({ id: user!.id, full_name: u.name, role: u.role, facility_id });
    if (error) throw error;
    console.log(`Account ready: ${u.role}`);
  }
  const { error: de } = await admin.from("demo_seed").upsert({ id: 1, data: DEMO_DATA, updated_at: new Date().toISOString() });
  if (de) throw new Error("Could not store the demo file. Run supabase/migrations/009_match_sample_data.sql first. " + de.message);
  const { data, error } = await admin.rpc("reset_demo");
  if (error) throw error;
  console.log(data.message, `(${data.specimens} specimens)`);
}

main().catch((e) => {
  console.error("Seed failed:", e.message ?? e);
  process.exit(1);
});
