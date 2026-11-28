import { requireProfile } from "@/features/auth/session";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AccountShell } from "@/components/layout/account-shell";
import { ButtonLink } from "@/components/ui/button-link";
import { loadSeasonBoard } from "@/features/seasons/load.server";
import { isSeasonId } from "@/features/seasons/rules";
import { SeasonSelector } from "@/components/seasons/season-selector";
import { RankedLeaderboard } from "@/components/seasons/ranked-leaderboard";
export const metadata: Metadata = {
  title: "Ranked seasons",
  robots: { index: false, follow: false },
};
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ season?: string }>;
}) {
  const { profile, supabase } = await requireProfile();
  const { season } = await searchParams;
  if (season && !isSeasonId(season)) notFound();
  const adminBoard = profile.role === "admin"
    ? (await supabase.rpc("ranked_admin_board", season ? { p_season: season } : {})).data
    : null;
  const board = adminBoard ?? await loadSeasonBoard(supabase, season);
  return (
    <AccountShell
      profile={profile}
      eyebrow="Ranked competition"
      title="Leaderboard"
    >
      <div className="account-page leaderboard-page">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <p className="text-sm text-muted">
            Season RP resets each season. Lifetime XP and achievements stay.
          </p>
          <ButtonLink href="/battle">NEW BATTLE</ButtonLink>
        </div>
        {board ? (
          <>
            <SeasonSelector board={board} />
            <RankedLeaderboard board={board} currentUserId={profile.id} identities={adminBoard?.identities} />
          </>
        ) : (
          <p role="status" className="arena-panel p-7 text-muted">
            Ranked standings are temporarily unavailable. Please try again soon.
          </p>
        )}
      </div>
    </AccountShell>
  );
}
