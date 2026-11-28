"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { AccountShell } from "@/components/layout/account-shell";
import type { ReviewDestination } from "@/components/layout/account-navigation";
import { RankedLobby } from "@/components/time-attack/ranked-lobby";
import { DashboardOverview } from "@/components/dashboard/dashboard-overview";
import { ProfileForm } from "@/components/profiles/profile-form";
import { PhotoUpload } from "@/components/profiles/photo-upload";
import { ProfileOverview } from "@/components/profiles/profile-overview";
import { RankedLeaderboard } from "@/components/seasons/ranked-leaderboard";
import { SeasonSelector } from "@/components/seasons/season-selector";
import {
  fixtureBoard,
  finalizedBoard,
  fixtureId,
} from "@/dev/season-preview/fixtures";
import type { Profile } from "@/lib/supabase/database.types";
import type { UnitScope } from "@/features/time-attack/unit-scope";
import type { PlayerProgression } from "@/features/progression/rules";
import { statsPreview } from "./fixtures";
const profile: Profile = {
  id: fixtureId,
  nickname: "VECTOR_01",
  email: "fixture@example.invalid",
  real_name: "Fixture Player",
  role: "student",
  onboarding_completed: true,
  profile_image_path: null,
  rating: 1000,
  wins: 8,
  losses: 2,
  current_streak: 1,
  best_streak: 3,
  total_xp: 275,
  equipped_title_id: "perfect_run",
  created_at: "2026-10-08T00:00:00Z",
  updated_at: "2026-10-08T00:00:00Z",
};
const progression: PlayerProgression = {
  total_xp: profile.total_xp,
  equipped_title_id: profile.equipped_title_id,
  achievements: [
    { achievement_id: "first_blood", unlocked_at: profile.created_at },
    { achievement_id: "perfect_run", unlocked_at: profile.created_at },
  ],
};
const labels = {
  lobby: ["Lobby", "Ranked 1v1"],
  stats: ["Stats", "Performance Analytics"],
  leaderboard: ["Leaderboard", "Monthly competition"],
  profile: ["Profile", "Identity & progression"],
} as const;
export function LobbyPreview({ view = "lobby" }: { view?: ReviewDestination }) {
  const router = useRouter();
  const [scope, setScope] = useState<UnitScope>("all");
  const [notice, setNotice] = useState("");
  const [archivedSeason, setArchivedSeason] = useState(false);
  const board = archivedSeason ? finalizedBoard : fixtureBoard;
  const season = {
    season: fixtureBoard.season,
    position: fixtureBoard.your_position,
  };
  return (
    <AccountShell
      profile={profile}
      eyebrow={labels[view][1]}
      title={labels[view][0]}
      reviewPage={view}
    >
      <p className="lobby-preview-notice">
        Design review · Sample records · Account and game actions disabled.{" "}
        <Link href="/dev/time-attack-preview" className="account-inline-link">
          Review battle UI →
        </Link>
        {notice && (
          <span role="status" className="block mt-2">
            {notice}
          </span>
        )}
      </p>
      <div
        onClickCapture={(e) => {
          const link = (e.target as Element).closest("a");
          const path = link?.getAttribute("href");
          const next = path?.startsWith("/profile")
            ? "profile"
            : path === "/leaderboard"
              ? "leaderboard"
              : path === "/dashboard"
                ? "stats"
                : null;
          if (next) {
            e.preventDefault();
            e.stopPropagation();
            router.push(`/dev/lobby-preview?view=${next}`);
          }
        }}
      >
        {view === "lobby" && (
          <RankedLobby
            player={{
              id: fixtureId,
              nickname: profile.nickname!,
              hasPhoto: false,
              rating: 1000,
              kind: "student",
              titleId: "perfect_run",
            }}
            totalXp={profile.total_xp}
            season={season}
            unitScope={scope}
            onUnitScope={setScope}
            onFind={() =>
              setNotice("Preview only: no matchmaking request sent.")
            }
            loading={false}
            busy={false}
          >
            <Link
              href="/dev/lobby-preview?view=stats"
              className="account-inline-link"
            >
              View match history in Stats →
            </Link>
          </RankedLobby>
        )}
        {view === "stats" && (
          <DashboardOverview
            profile={profile}
            season={statsPreview.season}
            matches={statsPreview.matches}
          />
        )}
        {view === "profile" && (
          <div className="account-page profile-page">
            <ProfileOverview
              profile={profile}
              progression={progression}
              editable
              readOnly
            />
            <section className="arena-panel account-section">
              <h2>Account settings</h2>
              <p className="account-caption mt-3">
                Sample controls are disabled. Account changes remain on the
                authenticated Profile page.
              </p>
              <fieldset disabled className="mt-6 grid gap-5 lg:grid-cols-2">
                <ProfileForm
                  onboarding={false}
                  realName={profile.real_name}
                  nickname={profile.nickname}
                />
                <PhotoUpload
                  id={profile.id}
                  name={profile.nickname!}
                  hasPhoto={false}
                  version={profile.updated_at}
                />
              </fieldset>
            </section>
          </div>
        )}
        {view === "leaderboard" && (
          <div className="account-page leaderboard-page">
            <SeasonSelector
              board={board}
              onSelect={(id) =>
                setArchivedSeason(id !== fixtureBoard.season.id)
              }
            />
            <RankedLeaderboard board={board} currentUserId={fixtureId} />
          </div>
        )}
      </div>
    </AccountShell>
  );
}
