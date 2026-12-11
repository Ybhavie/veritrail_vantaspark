// Demo accounts, built from the fictional demo file. No passwords here: the server reads DEMO_PASSWORD.
import data from "../sample-data/veritrail_sample_data.json";
import type { Role } from "./demo";

export type DemoAccount = {
  key: string;
  role: Role;
  email: string;
  name: string;
  facilityCode: string | null;
  facilityName: string | null;
  /** What the sign in picker shows for accounts without a facility, such as couriers. */
  pickLabel?: string;
};

const facilityName = (code: string | null) => data.facilities.find((f) => f.id === code)?.name ?? null;
// Fictional staff names for the extra accounts, so every greeting uses a real looking name.
const STAFF: Record<string, string> = {
  "nurse.pernem": "Kiran Shirodkar",
  "nurse.valpoi": "Savita Gaonkar",
  "nurse.canacona": "Maria Fernandes",
  "lab.panaji": "Rohini Sardesai",
  "lab.margao": "Anil Dessai",
};

// The town is the first word of the facility name: Pernem, Valpoi, Canacona, Panaji, Margao.
const town = (name: string) => name.split(" ")[0];

export const DEMO_ACCOUNTS: DemoAccount[] = [
  // The four role accounts from the demo file.
  ...data.demo_users.map((u) => ({
    key: u.role,
    role: u.role as Role,
    email: u.email,
    name: u.name,
    facilityCode: u.facility,
    facilityName: facilityName(u.facility),
    pickLabel: u.role === "courier" ? `${u.name}, Pernem route` : undefined,
  })),
  // Three more couriers, so bundles can be relayed from one courier to another.
  ...[
    ["courier.north", "Sameer Kerkar", "North route"],
    ["courier.central", "Nikita Parab", "Central route"],
    ["courier.south", "Joel Pereira", "South route"],
  ].map(([key, name, route]) => ({
    key,
    role: "courier" as Role,
    email: `${key}@veritrail.demo`,
    name,
    facilityCode: null,
    facilityName: null,
    pickLabel: `${name}, ${route}`,
  })),
  // One more account for every facility: a nurse at each centre and a lab user at each lab.
  ...data.facilities.map((f) => {
    const role: Role = f.kind === "centre" ? "nurse" : "lab";
    const t = town(f.name);
    return {
      key: `${role}.${t.toLowerCase()}`,
      role,
      email: `${role}.${t.toLowerCase()}@veritrail.demo`,
      name: STAFF[`${role}.${t.toLowerCase()}`] ?? `${role === "nurse" ? "Nurse" : "Lab"} ${t}`,
      facilityCode: f.id,
      facilityName: f.name,
    };
  }),
];

export type FacilityChoice = { key: string; facilityName: string };

/**
 * The facilities a role can sign in at, one account each, for the picker on the sign in page.
 * The named role account covers its own facility; the extra accounts cover the rest.
 */
export function facilityChoices(role: Role): FacilityChoice[] {
  const seen = new Set<string>();
  const out: FacilityChoice[] = [];
  for (const a of [...DEMO_ACCOUNTS.filter((x) => x.key === role), ...DEMO_ACCOUNTS.filter((x) => x.role === role && x.key !== role)]) {
    const label = a.facilityName ?? a.pickLabel;
    const id = a.facilityCode ?? a.key;
    if (!label || seen.has(id)) continue;
    seen.add(id);
    out.push({ key: a.key, facilityName: label });
  }
  return out;
}

export function findDemoAccount(key: string) {
  return DEMO_ACCOUNTS.find((a) => a.key === key) ?? null;
}

/** Demo sign in is on unless DEMO_LOGIN_ENABLED is set to false. Server only. */
export function demoLoginEnabled() {
  return (process.env.DEMO_LOGIN_ENABLED ?? "").trim().toLowerCase() !== "false";
}
