// Fires many simultaneous requests at the live database and checks that exactly the right ones succeed.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { need, DEMO_USERS } from "./env";

const url = need("NEXT_PUBLIC_SUPABASE_URL");
const anon = need("NEXT_PUBLIC_SUPABASE_ANON_KEY");
const password = need("DEMO_PASSWORD");
const N = Number(process.env.CONCURRENCY ?? 50);

type Res = { data: any; error: { code?: string; message: string } | null };
const clients: Record<string, SupabaseClient> = {};
const results: { test: string; fired: number; accepted: number; rejected: number; expected: string; pass: boolean }[] = [];

async function signIn(role: string, email: string) {
  const c = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`Sign in failed for ${role}: ${error.message}. Run npm run seed first.`);
  clients[role] = c;
}
const rpc = (role: string, fn: string, args: Record<string, unknown>) => clients[role].rpc(fn, args) as unknown as Promise<Res>;
const key = () => randomUUID();
const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();
// Every sample needs a confirmed patient, so each test creates a fictional one first.
async function patient() {
  const r = await rpc("nurse", "create_patient", { p_full_name: "Test patient", p_age: 40, p_sex: "female", p_village: "Testpur" });
  return must(r, "create patient").code as string;
}
function must(r: Res, what: string) {
  if (r.error || r.data?.ok === false) throw new Error(`${what} failed: ${r.error?.message ?? r.data?.why}`);
  return r.data;
}
async function version(id: string) {
  const { data } = await clients.supervisor.from("specimens").select("version").eq("id", id).single();
  return data!.version as number;
}
function record(test: string, rs: Res[], accepted: number, expected: string, pass: boolean) {
  results.push({ test, fired: rs.length, accepted, rejected: rs.length - accepted, expected, pass });
  const reasons = new Map<string, number>();
  rs.forEach((r) => {
    const m = r.error ? `${r.error.code}: ${r.error.message}` : r.data?.replay ? "replayed earlier result" : r.data?.state ? `stored as ${r.data.state}` : "ok";
    reasons.set(m, (reasons.get(m) ?? 0) + 1);
  });
  console.log(`\n${pass ? "PASS" : "FAIL"}  ${test}`);
  reasons.forEach((n, m) => console.log(`      ${n} x ${m}`));
}

async function labId() {
  const { data } = await clients.supervisor.from("facilities").select("id").eq("code", "LAB-PANAJI").single();
  return data!.id as string;
}

async function freshAtLab(lab: string) {
  const reg = must(await rpc("nurse", "register_specimen", { p_patient_code: await patient(), p_test_type: "Malaria smear", p_collected_at: ago(30), p_lab_id: lab, p_idempotency_key: key() }), "register");
  const id = reg.specimen_id as string;
  must(await rpc("nurse", "record_handoff", { p_specimen: id, p_event: "dispatched", p_idempotency_key: key(), p_device_time: ago(20), p_temp_c: 5 }), "dispatch");
  must(await rpc("courier", "record_handoff", { p_specimen: id, p_event: "picked_up", p_idempotency_key: key(), p_device_time: ago(19), p_temp_c: 5 }), "pickup");
  must(await rpc("courier", "record_handoff", { p_specimen: id, p_event: "delivered", p_idempotency_key: key(), p_device_time: ago(5), p_temp_c: 5 }), "deliver");
  must(await rpc("lab", "record_handoff", { p_specimen: id, p_event: "received", p_idempotency_key: key(), p_device_time: ago(4), p_temp_c: 5 }), "receive");
  return id;
}

async function main() {
  await Promise.all(DEMO_USERS.map((u) => signIn(u.role, u.email)));
  const lab = await labId();
  console.log(`Firing ${N} simultaneous requests per test.`);

  // 1. Same specimen registered N times at once with different request ids.
  {
    const p = await patient();
    const at = ago(10);
    const rs = await Promise.all(Array.from({ length: N }, () => rpc("nurse", "register_specimen", { p_patient_code: p, p_test_type: "Fasting blood sugar", p_collected_at: at, p_lab_id: lab, p_idempotency_key: key() })));
    const originals = rs.filter((r) => !r.error && !r.data.duplicate_of);
    const dups = rs.filter((r) => !r.error && r.data.duplicate_of);
    const linkedOk = originals.length === 1 && dups.every((r) => r.data.duplicate_of === originals[0].data.specimen_id);
    record("Duplicate registration: one original, the rest linked as duplicates", rs, originals.length, "1 original, others linked", linkedOk && originals.length + dups.length === N);
  }

  // 2. Double tap: N requests with the same request id.
  {
    const p = await patient();
    const k = key();
    const at = ago(10);
    const rs = await Promise.all(Array.from({ length: N }, () => rpc("nurse", "register_specimen", { p_patient_code: p, p_test_type: "TB sputum test", p_collected_at: at, p_lab_id: lab, p_idempotency_key: k })));
    const ids = new Set(rs.filter((r) => !r.error).map((r) => r.data.specimen_id));
    const fresh = rs.filter((r) => !r.error && r.data.replay === false).length;
    const { count } = await clients.supervisor.from("specimens").select("id", { count: "exact", head: true }).eq("patient_code", p);
    record("Double tap with the same request id: saved once", rs, fresh, "1 saved, others replay it", fresh === 1 && ids.size === 1 && count === 1 && rs.every((r) => !r.error));
  }

  // 3. Stale updates: N lab decisions against the same version.
  {
    const id = await freshAtLab(lab);
    const v = await version(id);
    const rs = await Promise.all(Array.from({ length: N }, () => rpc("lab", "lab_decision", { p_specimen: id, p_decision: "accepted", p_idempotency_key: key(), p_expected_version: v })));
    const ok = rs.filter((r) => !r.error && r.data.ok).length;
    const stale = rs.filter((r) => r.error?.code === "VT409").length;
    record("Stale updates on the same version: one wins", rs, ok, "1 accepted, others stale", ok === 1 && stale === N - 1);
  }

  // 4. Report authorisation on a rejected specimen.
  {
    const id = await freshAtLab(lab);
    must(await rpc("lab", "lab_decision", { p_specimen: id, p_decision: "rejected", p_reason: "leaking", p_idempotency_key: key(), p_expected_version: await version(id) }), "reject");
    const v = await version(id);
    const rs = await Promise.all(Array.from({ length: N }, () => rpc("supervisor", "authorise_report", { p_specimen: id, p_idempotency_key: key(), p_expected_version: v })));
    const ok = rs.filter((r) => !r.error).length;
    const { data: rep } = await clients.supervisor.from("reports").select("status").eq("specimen_id", id).maybeSingle();
    record("Report authorisation on a rejected specimen: all refused", rs, ok, "0 accepted", ok === 0 && !rep && rs.every((r) => r.error?.code === "VT423"));
  }

  // 5. Same handoff recorded N times at once: chain must not fork.
  {
    const reg = must(await rpc("nurse", "register_specimen", { p_patient_code: await patient(), p_test_type: "Dengue NS1", p_collected_at: ago(30), p_lab_id: lab, p_idempotency_key: key() }), "register");
    const id = reg.specimen_id as string;
    const at = ago(3);
    const rs = await Promise.all(Array.from({ length: N }, () => rpc("nurse", "record_handoff", { p_specimen: id, p_event: "dispatched", p_idempotency_key: key(), p_device_time: at, p_temp_c: 5 })));
    const applied = rs.filter((r) => !r.error && r.data.state === "applied").length;
    const ver = await rpc("supervisor", "verify_journey", { p_specimen: id });
    record("Same handoff sent at once: counted once, chain intact", rs, applied, "1 applied, others repeats", applied === 1 && ver.data?.ok === true && ver.data?.checked === N + 1);
  }

  console.log("\nSummary");
  console.table(results);
  const failed = results.filter((r) => !r.pass).length;
  console.log(failed ? `${failed} test(s) failed.` : `All ${results.length} tests passed with ${results.reduce((a, r) => a + r.fired, 0)} requests.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
