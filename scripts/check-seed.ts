// Checks that every demo specimen shows the status the demo file expects.
// "Conflict" means the status is Problem with an open conflict for a supervisor.
import { createClient } from "@supabase/supabase-js";
import { need, DEMO_DATA } from "./env";

const admin = createClient(need("NEXT_PUBLIC_SUPABASE_URL"), need("SUPABASE_SERVICE_ROLE_KEY"), {
  auth: { persistSession: false, autoRefreshToken: false },
});

type Row = { code: string; status_label: string; status_reason: string; open_conflicts: number };

async function main() {
  const { data, error } = await admin.from("specimen_board").select("code, status_label, status_reason, open_conflicts");
  if (error) throw error;
  const rows = data as Row[];
  let pass = 0;
  for (const s of DEMO_DATA.specimens) {
    const r = rows.find((x) => x.code === s.code);
    const want = s.expected_status;
    const got = !r ? "missing" : r.open_conflicts > 0 && r.status_label === "Problem" ? "Conflict" : r.status_label;
    const ok = got === want;
    if (ok) pass++;
    console.log(`${ok ? "PASS" : "FAIL"}  ${s.code}  expected ${want}, got ${got}${r && !ok ? ` (${r.status_reason})` : ""}`);
  }
  console.log(`${pass} of ${DEMO_DATA.specimens.length} specimens match the demo file.`);
  if (pass !== DEMO_DATA.specimens.length) process.exit(1);
}

main().catch((e) => {
  console.error("Check failed:", e.message ?? e);
  process.exit(1);
});
