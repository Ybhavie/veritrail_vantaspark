import { readFileSync } from "node:fs";
import { config } from "dotenv";
config({ path: ".env.local" });

export function need(name: string): string {
  const v = process.env[name];
  if (!v) {
    console.error(`Missing ${name}. Fill it in .env.local first.`);
    process.exit(1);
  }
  return v;
}

// The demo file is the source of truth for facilities, users and specimens.
export type DemoData = {
  settings: Record<string, number>;
  facilities: { id: string; kind: "centre" | "lab"; name: string; lat: number; lng: number }[];
  demo_users: { role: "nurse" | "courier" | "lab" | "supervisor"; email: string; name: string; facility: string | null }[];
  specimens: { code: string; expected_status: string; [key: string]: unknown }[];
};
export const DEMO_DATA: DemoData = JSON.parse(readFileSync("sample-data/veritrail_sample_data.json", "utf8"));
export const DEMO_USERS = DEMO_DATA.demo_users;
