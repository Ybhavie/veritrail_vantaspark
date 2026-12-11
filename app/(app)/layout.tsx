import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { ProfileProvider } from "@/components/app/ProfileContext";
import AppShell from "@/components/app/AppShell";
import type { Profile } from "@/lib/types";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const supabase = await supabaseServer();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const { data } = await supabase
    .from("profiles")
    .select("id, full_name, role, facility_id, facilities(name)")
    .eq("id", auth.user.id)
    .maybeSingle();
  if (!data) redirect("/login?reason=no-profile");
  const fac = (data as unknown as { facilities: { name: string } | null }).facilities;
  const profile: Profile = { id: data.id, full_name: data.full_name, role: data.role, facility_id: data.facility_id, facility_name: fac?.name ?? null };
  return (
    <ProfileProvider profile={profile}>
      <AppShell>{children}</AppShell>
    </ProfileProvider>
  );
}
