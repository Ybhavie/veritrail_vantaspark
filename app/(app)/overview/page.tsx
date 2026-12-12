import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import Summary from "./Summary";

export const metadata = { title: "Summary | VeriTrail" };

// Supervisors only. Every other role goes back to its own home page.
export default async function OverviewPage() {
  const sb = await supabaseServer();
  const { data: auth } = await sb.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data } = await sb.from("profiles").select("role").eq("id", auth.user.id).maybeSingle();
  if (data?.role !== "supervisor") redirect("/home");
  return <Summary />;
}
