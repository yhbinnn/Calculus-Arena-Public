import { seasonSummary } from "@/features/seasons/types";
import { requireProfile } from "@/features/auth/session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AccountShell } from "@/components/layout/account-shell";
import { isBattleValidationAccount } from "@/features/battle/access.server";
import { TimeAttackArena } from "@/components/time-attack/arena";
import { loadSeasonBoard } from "@/features/seasons/load.server";
export const metadata: Metadata = {
  title: "Lobby",
  robots: { index: false, follow: false },
};
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ mode?: string }>;
}) {
  if ((await searchParams).mode === "ranked") redirect("/battle");
  const { profile, supabase } = await requireProfile();
  const board = await loadSeasonBoard(supabase);
  return (
    <AccountShell profile={profile} eyebrow="Ranked 1v1" title="Lobby">
      {isBattleValidationAccount(profile.email) ? (
        <TimeAttackArena
          season={
            board ? seasonSummary(board) : undefined
          }
          totalXp={profile.total_xp}
          player={{
            id: profile.id,
            nickname: profile.nickname ?? "Student",
            rating: profile.rating,
            hasPhoto: !!profile.profile_image_path,
            photoVersion: profile.updated_at,
            kind: "student",
            titleId: profile.equipped_title_id,
          }}
        />
      ) : (
        <p className="arena-panel p-8 text-muted">
          Your verified account could not be loaded. Please sign in again.
        </p>
      )}
    </AccountShell>
  );
}
