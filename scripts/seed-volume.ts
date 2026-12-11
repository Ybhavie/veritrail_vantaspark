// Adds about 110 extra demo samples on top of the 15 named ones, using the real actions,
// so every entry is chained and checked like live work. Run after npm run seed.
// Mix: most complete, some on the road, a few rejected, late, too warm, in conflict, duplicates and bundles.
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { need, DEMO_USERS } from "./env";

type Res = { data: Record<string, unknown>; error: { message: string } | null };
const url = need("NEXT_PUBLIC_SUPABASE_URL");
const anon = need("NEXT_PUBLIC_SUPABASE_ANON_KEY");
const password = need("DEMO_PASSWORD");
const admin = createClient(url, need("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
const key = () => randomUUID();
const ago = (m: number) => new Date(Date.now() - m * 60000).toISOString();

async function signIn(email: string) {
  const cl = createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
  const { error } = await cl.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`Sign in failed for ${email.split("@")[0]}.`);
  return cl;
}
const call = async (cl: SupabaseClient, fn: string, args: Record<string, unknown>) => {
  const r = (await cl.rpc(fn, args)) as unknown as Res;
  if (r.error) throw new Error(`${fn}: ${r.error.message}`);
  return r.data;
};

const FIRST = ["Anusha", "Ravi", "Sunita", "Prakash", "Leena", "Dattaram", "Rekha", "Vinod", "Pooja", "Santosh", "Neha", "Ganesh", "Shilpa", "Mahesh", "Kavita", "Ajay"];
const LAST = ["Naik", "Gaonkar", "Desai", "Kamat", "Parab", "Shetye", "Fernandes", "Pednekar", "Velip", "Gawde"];
const VILLAGE = ["Morjim", "Mandrem", "Keri", "Honda", "Poinguinim", "Agonda", "Chaudi", "Siolim"];

function valueFor(unit: string) {
  if (unit.includes("seen")) return "not seen";
  if (unit.includes("reactive")) return "non reactive";
  if (unit.includes("positive")) return "negative";
  if (unit.includes("titre")) return "1:40";
  return unit === "mg/dL" ? "92" : unit === "g/dL" ? "12.4" : "7.1";
}

async function main() {
  const sup = await signIn(DEMO_USERS.find((u) => u.role === "supervisor")!.email);
  const nurses = await Promise.all(["pernem", "valpoi", "canacona"].map((n) => signIn(`nurse.${n}@veritrail.demo`)));
  const labs = await Promise.all(["panaji", "margao"].map((n) => signIn(`lab.${n}@veritrail.demo`)));
  const couriers = await Promise.all([DEMO_USERS.find((u) => u.role === "courier")!.email, "courier.north@veritrail.demo", "courier.central@veritrail.demo", "courier.south@veritrail.demo"].map(signIn));
  const labIds = await Promise.all(["LAB-PANAJI", "LAB-MARGAO"].map(async (c) => (await sup.from("facilities").select("id").eq("code", c).single()).data!.id as string));
  const profiles = ((await sup.from("test_profiles").select("test_type, params, temp_max")).data ?? []) as { test_type: string; params: { name: string; unit: string }[]; temp_max: number }[];
  const version = async (id: string) => (await sup.from("specimens").select("version").eq("id", id).single()).data!.version as number;

  async function one(i: number) {
    const kind = i % 15;
    const nurse = nurses[i % 3], courier = couriers[i % 4], li = i % 2, lab = labs[li];
    const tp = kind === 13 ? profiles.find((p) => p.test_type === "Haemoglobin")! : profiles[i % profiles.length];
    const pat = (await call(nurse, "create_patient", {
      p_full_name: `${FIRST[i % FIRST.length]} ${LAST[(i * 7) % LAST.length]}`, p_age: 18 + ((i * 13) % 60),
      p_sex: i % 2 ? "female" : "male", p_village: VILLAGE[i % VILLAGE.length],
    })).code as string;
    const collected = kind === 13 ? ago(30 * 60) : ago(60 + (i % 9) * 20);
    const id = (await call(nurse, "register_specimen", { p_patient_code: pat, p_test_type: tp.test_type, p_collected_at: collected, p_lab_id: labIds[li], p_idempotency_key: key() })).specimen_id as string;
    if (kind === 10) {
      if (i % 30 === 10) await call(nurse, "register_specimen", { p_patient_code: pat, p_test_type: tp.test_type, p_collected_at: collected, p_lab_id: labIds[li], p_idempotency_key: key() });
      return;
    }
    const warm = kind === 12 ? Number(tp.temp_max) + 6 : 5;
    await call(nurse, "record_handoff", { p_specimen: id, p_event: "dispatched", p_idempotency_key: key(), p_temp_c: 5 });
    await call(courier, "record_handoff", { p_specimen: id, p_event: "picked_up", p_idempotency_key: key(), p_temp_c: warm });
    if (kind === 7 || kind === 8) return;
    await call(courier, "record_handoff", {
      p_specimen: id, p_event: "delivered", p_idempotency_key: key(), p_temp_c: 5,
      ...(kind === 14 ? { p_device_time: new Date(new Date(collected).getTime() - 10 * 60000).toISOString() } : {}),
    });
    if (kind === 14) return;
    await call(lab, "record_handoff", { p_specimen: id, p_event: "received", p_idempotency_key: key(), p_temp_c: 5 });
    if (kind === 9 || kind === 12 || kind === 13) return;
    if (kind === 11) {
      await call(lab, "lab_decision", { p_specimen: id, p_decision: "rejected", p_reason: ["too_little_blood", "leaking", "too_late"][i % 3], p_idempotency_key: key(), p_expected_version: await version(id) });
      return;
    }
    await call(lab, "lab_decision", { p_specimen: id, p_decision: "accepted", p_idempotency_key: key(), p_expected_version: await version(id) });
    const values = Object.fromEntries(tp.params.map((p) => [p.name, { value: valueFor(p.unit), unit: p.unit }]));
    await call(lab, "record_result", { p_specimen: id, p_result: "", p_test_type: tp.test_type, p_values: values, p_patient_code: pat, p_idempotency_key: key(), p_expected_version: await version(id) });
    if (kind === 0 || kind === 3) await call(sup, "authorise_report", { p_specimen: id, p_idempotency_key: key(), p_expected_version: await version(id) });
  }

  const total = 105;
  let done = 0, failed = 0;
  for (let s = 0; s < total; s += 6) {
    const batch = Array.from({ length: Math.min(6, total - s) }, (_, k) => s + k);
    const r = await Promise.allSettled(batch.map(one));
    for (const x of r) if (x.status === "rejected") { failed++; if (failed <= 3) console.log("Failed:", (x.reason as Error).message); }
    done += batch.length;
    process.stdout.write(`\r${done} of ${total}`);
  }
  console.log("");

  // Three bundles, one from each centre, picked up by different couriers.
  for (let b = 0; b < 3; b++) {
    const tubes: string[] = [];
    for (let t = 0; t < 3; t++) {
      const pat = (await call(nurses[b], "create_patient", { p_full_name: `${FIRST[(b * 3 + t + 5) % FIRST.length]} ${LAST[(b + t) % LAST.length]}`, p_age: 40 + t, p_sex: "female", p_village: VILLAGE[(b + t) % VILLAGE.length] })).code as string;
      tubes.push((await call(nurses[b], "register_specimen", { p_patient_code: pat, p_test_type: profiles[(b + t) % profiles.length].test_type, p_collected_at: ago(50), p_lab_id: labIds[b % 2], p_idempotency_key: key() })).specimen_id as string);
    }
    const code = (await call(nurses[b], "pack_bundle", { p_specimens: tubes, p_lab: labIds[b % 2], p_temp_c: 5, p_idempotency_key: key() })).code as string;
    if (b < 2) await call(couriers[b + 1], "pickup_bundle", { p_code: code, p_temp_c: 5, p_idempotency_key: key() });
  }
  // One patient seen at two centres: VT-1015's patient returns to Valpoi and has agreed to share.
  const back = (await admin.from("specimens").select("patient_code, patient_id").eq("code", "VT-1015").single()).data!;
  await admin.from("patients").update({ consent: true, consent_at: new Date().toISOString() }).eq("id", back.patient_id);
  await call(nurses[1], "register_specimen", { p_patient_code: back.patient_code, p_test_type: "Malaria smear", p_collected_at: ago(45), p_lab_id: labIds[0], p_idempotency_key: key() });
  console.log(`Patient ${back.patient_code} now has samples from Pernem and Valpoi.`);
  await admin.rpc("scan_alerts");
  const n = (await admin.from("specimens").select("id", { count: "exact", head: true })).count;
  console.log(`Volume added. ${n} specimens in total, ${failed} failed.`);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
