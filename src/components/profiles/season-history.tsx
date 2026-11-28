import Link from "next/link";
import { RankBadge } from "@/components/seasons/rank-badge";
import { formatRp, seasonLabel } from "@/features/seasons/rules";
import { placedTier } from "@/features/seasons/tiers";
import type { SeasonHistoryEntry } from "@/features/seasons/types";

export function SeasonHistory({ entries }: { entries: SeasonHistoryEntry[] }) {
  return (
    <section className="arena-panel account-section" aria-label="Season history">
      <h2 className="text-lg font-semibold">Season history</h2>
      {entries.length === 0 ? (
        <p className="account-caption mt-2">No finalized season standings yet.</p>
      ) : (
        <ul className="mt-3 divide-y divide-line">
          {entries.map(entry => {
            const tier = placedTier(entry.rp, entry.matches ?? 0);
            const record = [
              entry.wins === undefined ? null : `${entry.wins}W`,
              entry.losses === undefined ? null : `${entry.losses}L`,
              entry.draws === undefined ? null : `${entry.draws}D`,
            ].filter(Boolean).join(" · ");
            return (
              <li key={entry.season_id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
                <div>
                  <Link href={`/leaderboard?season=${entry.season_id}`} className="text-sm font-semibold hover:text-electric">
                    {seasonLabel(entry.season_id)}
                  </Link>
                  <p className="account-caption">{entry.official ? "Official" : "Unofficial"}{record && ` · ${record}`}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-sm tabular-nums">
                  {tier && <RankBadge tier={tier} />}
                  <span aria-label={`Final position ${entry.rank}`}>#{entry.rank}</span>
                  {entry.rp !== undefined && <strong>{formatRp(entry.rp)} RP</strong>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
