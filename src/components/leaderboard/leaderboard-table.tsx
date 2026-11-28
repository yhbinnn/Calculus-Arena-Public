import Link from "next/link";
import { Trophy } from "lucide-react";
import type { SchoolProfile } from "@/lib/supabase/database.types";
import { ProfilePhoto } from "@/components/profiles/profile-photo";
import { EmptyState } from "@/components/ui/empty-state";
export type LeaderboardEntry = {
  rank: number;
  profile: Pick<
    SchoolProfile,
    "id" | "nickname" | "profile_image_path" | "rating" | "wins" | "losses"
  >;
};
// Rankings must come from an authorized complete ranking source; never rank partial profile reads.
export function LeaderboardTable({
  entries,
  currentUserId,
}: {
  entries: readonly LeaderboardEntry[];
  currentUserId: string;
}) {
  const winRate = (profile: LeaderboardEntry["profile"]) =>
    profile.wins + profile.losses
      ? `${Math.round((profile.wins / (profile.wins + profile.losses)) * 100)}%`
      : "—";
  return (
    <div className="arena-panel overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-5 sm:px-7">
        <div>
          <p className="arena-label text-electric">COMPETITIVE RANKINGS</p>
          <h2 className="mt-2 text-xl font-semibold">School standings</h2>
        </div>
        <span className="arena-tag">SCHOOL ARENA</span>
      </div>
      <div className="hidden md:block">
        <table className="w-full text-left text-sm">
          <caption className="sr-only">
            School leaderboard ranked by the competition service
          </caption>
          <thead className="border-b border-line bg-background-secondary text-xs text-muted">
            <tr>
              {["Rank", "Player", "Rating", "Wins", "Losses", "Win Rate"].map(
                (label) => (
                  <th
                    key={label}
                    scope="col"
                    className={`px-3 py-4 font-normal lg:px-5 ${["Rating", "Wins", "Losses", "Win Rate"].includes(label) ? "text-right" : ""}`}
                  >
                    {label}
                  </th>
                ),
              )}
            </tr>
          </thead>
          {entries.length > 0 && (
            <tbody>
              {entries.map(({ rank, profile }) => (
                <tr
                  key={profile.id}
                  className={`border-b border-line/60 ${profile.id === currentUserId ? "bg-accent/10" : ""}`}
                >
                  <td className="px-3 py-5 font-mono text-muted lg:px-5">
                    {rank.toString().padStart(2, "0")}
                  </td>
                  <th scope="row" className="px-3 py-5 font-normal lg:px-5">
                    <Link
                      href={`/profile/${profile.id}`}
                      className="nav-link flex items-center gap-3"
                    >
                      <ProfilePhoto
                        id={profile.id}
                        name={profile.nickname ?? "Student"}
                        hasPhoto={!!profile.profile_image_path}
                        size={36}
                      />
                      <span className="break-words">
                        {profile.nickname ?? "Student"}
                        {profile.id === currentUserId && (
                          <span className="ml-2 text-xs text-electric">
                            You
                          </span>
                        )}
                      </span>
                    </Link>
                  </th>
                  <td className="px-3 py-5 text-right font-semibold tabular-nums lg:px-5">
                    {profile.rating.toLocaleString("en-US")}
                  </td>
                  <td className="px-3 py-5 text-right tabular-nums text-muted lg:px-5">
                    {profile.wins}
                  </td>
                  <td className="px-3 py-5 text-right tabular-nums text-muted lg:px-5">
                    {profile.losses}
                  </td>
                  <td className="px-3 py-5 text-right tabular-nums text-muted lg:px-5">
                    {winRate(profile)}
                  </td>
                </tr>
              ))}
            </tbody>
          )}
        </table>
      </div>
      <ol className="divide-y divide-line md:hidden">
        {entries.map(({ rank, profile }) => (
          <li
            key={profile.id}
            className={`p-4 ${profile.id === currentUserId ? "bg-accent/10" : ""}`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="font-mono text-sm text-muted">#{rank}</span>
              <ProfilePhoto id={profile.id} name={profile.nickname ?? "Student"} hasPhoto={!!profile.profile_image_path} size={36} />
              <Link
                href={`/profile/${profile.id}`}
                className="nav-link min-w-0 flex-1 break-words text-sm"
              >
                {profile.nickname ?? "Student"}
                {profile.id === currentUserId && (
                  <span className="ml-2 text-xs text-electric">You</span>
                )}
              </Link>
              <span className="font-semibold tabular-nums">
                {profile.rating}
              </span>
            </div>
            <details className="mt-2 text-xs text-muted">
              <summary className="inline-flex min-h-11 cursor-pointer items-center">
                View match statistics
              </summary>
              <dl className="mt-2 flex gap-5">
                {[
                  ["Wins", profile.wins],
                  ["Losses", profile.losses],
                  ["Win rate", winRate(profile)],
                ].map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd className="mt-2 text-foreground">{value}</dd>
                  </div>
                ))}
              </dl>
            </details>
          </li>
        ))}
      </ol>
      {entries.length === 0 && (
        <div className="px-5 py-8 sm:px-7">
          <EmptyState
            icon={Trophy}
            title="Your climb starts in the arena."
            description="School standings are not yet published. Your saved rating reflects completed Battles; no rank is assigned here."
          />
        </div>
      )}
    </div>
  );
}
