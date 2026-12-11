import "server-only";
import { createClient } from "@supabase/supabase-js";

// Service role client. Server code and scripts only.
export function supabaseAdmin() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase server settings are missing. Fill .env.local.");
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}
