import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { AdminNavigation } from "@/components/admin/admin-navigation";
import { RegisteredUsers } from "@/components/admin/registered-users";
import { AccountShell } from "@/components/layout/account-shell";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "User management",
  robots: { index: false, follow: false },
};

export default async function UserManagementPage() {
  if (!getPublicSupabaseConfig()) redirect("/login");
  const supabase = await createClient();
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) redirect("/login");

  // Read the caller's own profile via RLS, without running profile provisioning.
  const { data: profile } = await supabase.from("profiles").select("*").eq("id", user.id).maybeSingle();
  if (profile?.role !== "admin") notFound();
  if (!profile.onboarding_completed) redirect("/onboarding");

  const { data, error } = await supabase.rpc("admin_registered_google_users");
  if (error?.code === "42501") notFound();

  return (
    <AccountShell profile={profile} title="User management" eyebrow="Administration">
      <div className="account-page">
        <AdminNavigation current="/admin/users" />
        {error || !data ? (
          <p className="arena-panel p-6 text-muted" role="status">User management is temporarily unavailable.</p>
        ) : (
          <RegisteredUsers users={data} asOf={new Date().toISOString()} />
        )}
      </div>
    </AccountShell>
  );
}
