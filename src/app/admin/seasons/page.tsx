import type { Metadata } from "next";
import { AdminNavigation } from "@/components/admin/admin-navigation";
import { notFound } from "next/navigation";
import { requireProfile } from "@/features/auth/session";
import { isSeasonId } from "@/features/seasons/rules";
import { AccountShell } from "@/components/layout/account-shell";
import { AdminSeasonPanel } from "@/components/seasons/admin-season-panel";
import { SeasonSelector } from "@/components/seasons/season-selector";

export const metadata: Metadata = {
  title: "Season administration",
  robots: { index: false, follow: false },
};

export default async function SeasonAdmin({ searchParams }: { searchParams: Promise<{ season?: string }> }) {
  const { profile, supabase } = await requireProfile();
  if (profile.role !== "admin") notFound();
  const { season } = await searchParams;
  if (season && !isSeasonId(season)) notFound();
  const { data } = await supabase.rpc("ranked_admin_board", season ? { p_season: season } : {});
  return (
    <AccountShell profile={profile} title="Season administration" eyebrow="Ranked competition">
      <div className="account-page">
        <AdminNavigation current="/admin/seasons" />
        {data ? (
          <>
            <SeasonSelector board={data} admin />
            <AdminSeasonPanel board={data} currentUserId={profile.id} scheduleClock={new Date().toISOString()} />
          </>
        ) : (
          <p className="arena-panel p-6 text-muted" role="status">Season administration is unavailable.</p>
        )}
      </div>
    </AccountShell>
  );
}
