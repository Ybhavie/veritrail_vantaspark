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

export const DEMO_USERS = [
  { role: "nurse", email: "nurse@veritrail.demo", name: "Asha Naik", facility: "C-MAN" },
  { role: "courier", email: "courier@veritrail.demo", name: "Rohan Gaonkar", facility: null },
  { role: "lab", email: "lab@veritrail.demo", name: "Meera Kamat", facility: "L-PAN" },
  { role: "supervisor", email: "supervisor@veritrail.demo", name: "Dr. Vivek Shet", facility: null },
] as const;
