// End to end flow on the live database with fresh fictional samples. The named demo samples are not touched.
// Checks: full journey to an authorised report, a result naming the wrong patient is blocked,
// refusals leave a row in the activity log, and VT-1015 still passes the report gate.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { need, DEMO_USERS } from "./env";

type Res = { data: Record<string, unknown> & { ok?: boolean }; error: { code?: string; message: string } | null };
const url = need("NEXT_PUBLIC_SUPABASE_URL");
const anon = need("NEXT_PUBLIC_SUPABASE_ANON_KEY");
const password = need("DEMO_PASSWORD");
const c: Record<string, SupabaseClient> = {};
const rpc = (role: string, fn: string, args: Record<string, unknown>) => c[role].rpc(fn, args) as unknown as Promise<Res>;
const key = () => randomUUID();
const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();
const results: { test: string; pass: boolean; note: string }[] = [];
const check = (test: string, pass: boolean, note: string) => {
  results.push({ test, pass, note });
  console.log(`${pass ? "PASS" : "FAIL"}  ${test}  ${note}`);
};
function must(r: Res, what: string) {
  if (r.error) throw new Error(`${what}: ${r.error.message}`);
  return r.data;
}
async function version(id: string) {
  const { data } = await c.supervisor.from("specimens").select("version").eq("id", id).single();
  return data!.version as number;
}
async function gate(id: string) {
  return must(await rpc("supervisor", "report_gate", { p_specimen: id }), "gate") as { ok: boolean; checks: { key: string; ok: boolean }[] };
}

async function main() {
  for (const u of DEMO_USERS) {
    c[u.role] = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
    const { error } = await c[u.role].auth.signInWithPassword({ email: u.email, password });
    if (error) throw new Error(`Sign in failed for the ${u.role} demo account.`);
  }
  const lab = (await c.supervisor.from("facilities").select("id").eq("code", "LAB-PANAJI").single()).data!.id as string;

  async function journey(tag: string) {
    const pat = must(await rpc("nurse", "create_patient", { p_full_name: `Flow ${tag}`, p_age: 30, p_sex: "male", p_village: "Testpur" }), "patient").code as string;
    const id = must(await rpc("nurse", "register_specimen", { p_patient_code: pat, p_test_type: "Haemoglobin", p_collected_at: ago(40), p_lab_id: lab, p_idempotency_key: key() }), "register").specimen_id as string;
    must(await rpc("nurse", "record_handoff", { p_specimen: id, p_event: "dispatched", p_idempotency_key: key(), p_temp_c: 5 }), "dispatch");
    must(await rpc("courier", "record_handoff", { p_specimen: id, p_event: "picked_up", p_idempotency_key: key(), p_temp_c: 5 }), "pickup");
    must(await rpc("courier", "record_handoff", { p_specimen: id, p_event: "delivered", p_idempotency_key: key(), p_temp_c: 5 }), "deliver");
    must(await rpc("lab", "record_handoff", { p_specimen: id, p_event: "received", p_idempotency_key: key(), p_temp_c: 5 }), "receive");
    must(await rpc("lab", "lab_decision", { p_specimen: id, p_decision: "accepted", p_idempotency_key: key(), p_expected_version: await version(id) }), "accept");
    return { id, pat };
  }

  // 1. Normal path: result with the right patient code, gate passes, report authorised.
  const a = await journey("ok");
  must(await rpc("lab", "record_result", { p_specimen: a.id, p_result: "", p_test_type: "Haemoglobin", p_values: { Haemoglobin: { value: "12.1", unit: "g/dL" } }, p_patient_code: a.pat, p_idempotency_key: key(), p_expected_version: await version(a.id) }), "result");
  const g1 = await gate(a.id);
  check("Gate passes after a correct result", g1.ok, g1.ok ? `${g1.checks.length} checks` : `failed: ${g1.checks.filter((x) => !x.ok).map((x) => x.key).join(", ")}`);
  const auth = await rpc("supervisor", "authorise_report", { p_specimen: a.id, p_idempotency_key: key(), p_expected_version: await version(a.id) });
  check("Supervisor authorises the report", !auth.error, auth.error?.message ?? "authorised");

  // 2. Wrong patient on the tube: kept, alerted, and the gate refuses.
  const b = await journey("mismatch");
  must(await rpc("lab", "record_result", { p_specimen: b.id, p_result: "", p_test_type: "Haemoglobin", p_values: { Haemoglobin: { value: "9.0", unit: "g/dL" } }, p_patient_code: "PID-999999", p_idempotency_key: key(), p_expected_version: await version(b.id) }), "result");
  const g2 = await gate(b.id);
  const pcheck = g2.checks.find((x) => x.key === "patient");
  check("Gate refuses a result naming another patient", !g2.ok && pcheck?.ok === false, pcheck ? "patient check failed" : "no patient check");
  const refused = await rpc("supervisor", "authorise_report", { p_specimen: b.id, p_idempotency_key: key(), p_expected_version: await version(b.id) });
  check("Authorise is refused for that sample", refused.error?.code === "VT423", refused.error?.message ?? "was accepted");

  // 2b. Test profile rules: a missing value and the wrong test are refused; a wrong tube raises an alert.
  const m = await journey("profile");
  const miss = await rpc("lab", "record_result", { p_specimen: m.id, p_result: "", p_test_type: "Haemoglobin", p_values: {}, p_patient_code: m.pat, p_idempotency_key: key(), p_expected_version: await version(m.id) });
  check("A result with a missing value is refused", miss.error?.code === "VT422", miss.error?.message ?? "was accepted");
  const wrong = await rpc("lab", "record_result", { p_specimen: m.id, p_result: "", p_test_type: "Widal test", p_values: {}, p_patient_code: m.pat, p_idempotency_key: key(), p_expected_version: await version(m.id) });
  check("A result for the wrong test is refused", wrong.error?.code === "VT422", wrong.error?.message ?? "was accepted");
  const tube = must(await rpc("lab", "confirm_tube", { p_specimen: m.id, p_cap: "Red", p_tube: "Plain tube" }), "tube");
  check("A wrong tube raises an alert", tube.ok === false, String(tube.message));

  // 3. Refusal log: the app records the refusal in a separate request; the supervisor can read it.
  if (refused.error) {
    const logged = await rpc("supervisor", "log_refusal", { p_action: "authorise_report", p_code: refused.error.code, p_reason: refused.error.message, p_specimen: b.id });
    const list = await rpc("supervisor", "recent_refusals", { p_limit: 20 });
    const rows = (list.data as unknown as { action: string; specimen: string | null }[]) ?? [];
    const code = (await c.supervisor.from("specimens").select("code").eq("id", b.id).single()).data!.code as string;
    check("Refusal leaves a row in the activity log", !logged.error && rows.some((r) => r.action === "authorise_report" && r.specimen === code),
      logged.error?.message ?? list.error?.message ?? `${code} listed`);
    const stale = await rpc("lab", "lab_decision", { p_specimen: b.id, p_decision: "accepted", p_idempotency_key: key(), p_expected_version: 1 });
    check("A stale update is refused", stale.error?.code === "VT409", stale.error?.message ?? "was accepted");
  }

  // 4. Two patients with the same name and different tests stay separate everywhere.
  const found = must(await rpc("nurse", "find_patients", { p_query: "Asha Naik" }), "search") as unknown as { code: string; same_name: number }[];
  const codes = new Set(found.map((x) => x.code));
  check("Same name search lists two separate patients", found.length >= 2 && codes.size === found.length && codes.has("PID-000023") && codes.has("PID-000024") && found.every((x) => x.same_name === found.length), [...codes].join(", "));
  const pair = (await c.nurse.from("specimen_board").select("code, patient_code, test_type").in("code", ["VT-1016", "VT-1017"])).data ?? [];
  const sep = pair.length === 2 && pair[0].patient_code !== pair[1].patient_code && pair[0].test_type !== pair[1].test_type;
  check("Same name samples keep their own patient and test in the nurse list", sep, pair.map((x) => `${x.code} ${x.patient_code} ${x.test_type}`).join(" | "));
  const views = await Promise.all(["VT-1016", "VT-1017"].map(async (code) => {
    const id = (await c.supervisor.from("specimens").select("id").eq("code", code).single()).data!.id as string;
    return must(await rpc("supervisor", "specimen_patient", { p_specimen: id }), "patient") as unknown as { code: string; age: number };
  }));
  check("Journey header shows each sample's own patient", views[0].code !== views[1].code && views[0].age !== views[1].age, views.map((v) => `${v.code} age ${v.age}`).join(" | "));

  // 5. Bundles: one scan moves every tube, a relay needs both couriers, a missing tube raises an alert.
  c.courier2 = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  if ((await c.courier2.auth.signInWithPassword({ email: "courier.north@veritrail.demo", password })).error) throw new Error("Sign in failed for the second courier.");
  const tubes: string[] = [];
  for (const t of ["Haemoglobin", "Widal test"]) {
    const pat = must(await rpc("nurse", "create_patient", { p_full_name: "Bundle test", p_age: 30, p_sex: "male", p_village: "Testpur" }), "patient").code as string;
    tubes.push(must(await rpc("nurse", "register_specimen", { p_patient_code: pat, p_test_type: t, p_collected_at: ago(20), p_lab_id: lab, p_idempotency_key: key() }), "register").specimen_id as string);
  }
  const bcode = must(await rpc("nurse", "pack_bundle", { p_specimens: tubes, p_lab: lab, p_temp_c: 5, p_idempotency_key: key() }), "pack").code as string;
  must(await rpc("courier", "pickup_bundle", { p_code: bcode, p_temp_c: 5, p_idempotency_key: key() }), "pickup");
  const st = (await c.supervisor.from("specimens").select("stage").in("id", tubes)).data ?? [];
  check("One bundle scan moves every tube", st.length === 2 && st.every((x) => x.stage === "in_transit"), st.map((x) => x.stage).join(", "));
  const c2id = (await c.courier2.auth.getUser()).data.user!.id;
  const early = must(await rpc("courier2", "take_bundle", { p_code: bcode, p_place: "Mapusa", p_idempotency_key: key() }), "take");
  check("A relay waits until both couriers confirm", String(early.message).startsWith("Waiting"), String(early.message));
  must(await rpc("courier", "relay_bundle", { p_code: bcode, p_to: c2id, p_place: "Mapusa", p_idempotency_key: key() }), "relay");
  must(await rpc("courier2", "deliver_bundle", { p_code: bcode, p_temp_c: 5, p_idempotency_key: key() }), "deliver");
  const chk = must(await rpc("lab", "check_bundle", { p_code: bcode, p_received: [tubes[0]], p_extra: [], p_temp_c: 5, p_idempotency_key: key() }), "check");
  check("A missing tube raises an alert", chk.ok === false && String(chk.message).includes("missing"), String(chk.message));

  // 6. Rejection: recollection request and a simulated patient message; reassignment keeps the chain;
  //    an open alert blocks the report until it is resolved with a reason.
  const r = await journey("reject");
  const rid = r.id;
  const vr = await version(rid);
  must(await rpc("lab", "lab_decision", { p_specimen: rid, p_decision: "rejected", p_reason: "too_little_blood", p_idempotency_key: key(), p_expected_version: vr }), "reject");
  const rcode = (await c.supervisor.from("specimens").select("code").eq("id", rid).single()).data!.code as string;
  const rec = (await c.supervisor.from("recollections").select("status").eq("specimen_id", rid)).data ?? [];
  const box = (must(await rpc("supervisor", "list_outbox", { p_limit: 20 }), "outbox") as unknown as { specimen: string; body: string }[]).find((m) => m.specimen === rcode);
  check("Rejection creates a recollection request and a patient message", rec.length === 1 && !!box, box?.body ?? "no message");
  const margao = (await c.supervisor.from("facilities").select("id").eq("code", "LAB-MARGAO").single()).data!.id as string;
  const re = await rpc("supervisor", "reassign_specimen", { p_specimen: rid, p_new_lab: margao, p_reason: "Rejected, send the new sample to Margao", p_idempotency_key: key(), p_expected_version: await version(rid) });
  const ver = must(await rpc("supervisor", "verify_journey", { p_specimen: rid }), "verify");
  check("Reassignment keeps the chain intact", !re.error && ver.ok === true, re.error?.message ?? "chain intact");
  const e = await journey("alert");
  must(await rpc("lab", "confirm_tube", { p_specimen: e.id, p_cap: "Red", p_tube: "Plain tube" }), "tube");
  must(await rpc("lab", "record_result", { p_specimen: e.id, p_result: "", p_test_type: "Haemoglobin", p_values: { Haemoglobin: { value: "13", unit: "g/dL" } }, p_patient_code: e.pat, p_idempotency_key: key(), p_expected_version: await version(e.id) }), "result");
  const blocked = await gate(e.id);
  const exc = (await c.supervisor.from("exceptions").select("id").eq("specimen_id", e.id).eq("status", "open")).data ?? [];
  for (const x of exc) must(await rpc("supervisor", "resolve_exception", { p_exception: x.id, p_note: "Tube checked again by the supervisor", p_idempotency_key: key() }), "resolve");
  const open = await gate(e.id);
  check("An open alert blocks the report until resolved with a reason", !blocked.ok && open.ok, `before ${blocked.ok}, after ${open.ok}`);

  // 7. The named ready sample still passes.
  const v15 = (await c.supervisor.from("specimens").select("id").eq("code", "VT-1015").single()).data;
  const g3 = v15 ? await gate(v15.id as string) : null;
  check("VT-1015 still passes the report gate", !!g3?.ok, g3 ? `${g3.checks.length} checks` : "VT-1015 missing");

  const failed = results.filter((r) => !r.pass).length;
  console.log(failed ? `${failed} of ${results.length} checks failed.` : `All ${results.length} checks passed.`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error(e.message ?? e);
  process.exit(1);
});
