import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { loadSeasonBoard } from "@/features/seasons/load.server";
import type { SeasonSummary } from "@/features/seasons/types";
import { requireProfile } from "@/features/auth/session";
import { isUuid } from "@/features/profiles/validation";
import { AccountShell } from "@/components/layout/account-shell";
import { ProfileOverview } from "@/components/profiles/profile-overview";

export const metadata: Metadata = {
  title: "Student profile",
  robots: { index: false, follow: false },
};

export default async function StudentProfilePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { profile: viewer, supabase } = await requireProfile();
  const { id } = await params;
  if (!isUuid(id)) notFound();
  const { data, error } = await supabase.rpc("get_school_profile_page", {
    p_id: id,
  });
  if (error) throw new Error("The student profile is temporarily unavailable.");
  const profile = data?.[0];
  if (!profile) notFound();
  const [progression, board] = await Promise.all([
    supabase.rpc("get_player_progression", { p_id: id }),
    loadSeasonBoard(supabase),
  ]);
  const season: SeasonSummary | undefined = board ? {
    season: board.season,
    position: board.entries.find(entry => entry.user_id === id) ?? null,
    placementMatches: id === viewer.id ? board.your_placement_matches : undefined,
  } : undefined;
  if (progression.error || !progression.data)
    throw new Error("Player progression is temporarily unavailable.");
  return (
    <AccountShell
      profile={viewer}
      eyebrow="Your school community"
      title={profile.nickname ?? "Student profile"}
    >
      <div className="account-page profile-page">
        <ProfileOverview profile={profile} realName={profile.real_name} progression={progression.data} season={season} />
      </div>
    </AccountShell>
  );
}
