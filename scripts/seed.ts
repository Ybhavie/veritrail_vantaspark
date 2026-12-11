// Creates the four fictional demo accounts and loads the demo specimens.
import { createClient } from "@supabase/supabase-js";
import { need, DEMO_USERS } from "./env";

const url = need("NEXT_PUBLIC_SUPABASE_URL");
const service = need("SUPABASE_SERVICE_ROLE_KEY");
const password = need("DEMO_PASSWORD");
const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });

async function main() {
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
  const { data, error } = await admin.rpc("reset_demo");
  if (error) throw error;
  console.log(data.message, `(${data.specimens} specimens)`);
}

main().catch((e) => {
  console.error("Seed failed:", e.message ?? e);
  process.exit(1);
});
