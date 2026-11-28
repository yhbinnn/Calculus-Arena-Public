import { seasonSummary } from "@/features/seasons/types";
import { loadSeasonBoard } from "@/features/seasons/load.server";
import type { Metadata } from "next";
import { requireProfile } from "@/features/auth/session";
import { AccountShell } from "@/components/layout/account-shell";
import { DashboardOverview } from "@/components/dashboard/dashboard-overview";
import { loadRankedStatsHistory } from "@/features/stats/load.server";

export const metadata: Metadata = {
  title: "Stats",
  robots: { index: false, follow: false },
};

export default async function DashboardPage() {
  const { profile, supabase } = await requireProfile();
  const [board, history] = await Promise.all([
    loadSeasonBoard(supabase),
    loadRankedStatsHistory(supabase, profile.id),
  ]);
  return (
    <AccountShell profile={profile} eyebrow="Performance Analytics" title="Stats">
      <DashboardOverview
        season={board ? seasonSummary(board) : undefined}
        profile={profile}
        matches={history}
      />
    </AccountShell>
  );
}
