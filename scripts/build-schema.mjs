// Combines the numbered migrations into supabase/schema.sql for the SQL Editor.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = "supabase/migrations";
const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
const parts = files.map((f) => `-- ===== ${f} =====\n` + readFileSync(join(dir, f), "utf8").trim() + "\n");
const header = "-- VeriTrail combined schema. Paste into the Supabase SQL Editor and run once. Safe to run again.\n\n";
writeFileSync("supabase/schema.sql", header + parts.join("\n"));
console.log(`Wrote supabase/schema.sql from ${files.length} files`);
