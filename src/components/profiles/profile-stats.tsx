import type { SchoolProfile } from "@/lib/supabase/database.types";

export function ProfileStats({
  profile,
}: {
  profile: Pick<
    SchoolProfile,
    "rating" | "wins" | "losses" | "current_streak" | "best_streak"
  >;
}) {
  const decided = profile.wins + profile.losses;
  const stats = [
    ["Legacy career rating", profile.rating],
    ["Wins", profile.wins],
    ["Losses", profile.losses],
    [
      "Win rate",
      decided ? `${Math.round((profile.wins / decided) * 100)}%` : "—",
    ],
    ["Current streak", profile.current_streak],
    ["Best streak", profile.best_streak],
  ] as const;
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
      {stats.map(([label, value]) => (
        <div key={label} className="arena-panel p-5">
          <dt className="arena-label text-muted">{label}</dt>
          <dd className="mt-3 text-3xl font-semibold tabular-nums tracking-tight">
            {value}
          </dd>
        </div>
      ))}
    </dl>
  );
}
