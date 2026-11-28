import Link from "next/link";
import { Trophy } from "lucide-react";
import type { SeasonSummary } from "@/features/seasons/types";
import { formatPlacements, formatRp, seasonLabel } from "@/features/seasons/rules";
export function SeasonBanner({ summary }: { summary: SeasonSummary }) {
  const { season, position } = summary;
  return (
    <section
      className="arena-panel mb-6 flex flex-wrap items-center justify-between gap-5 border-electric/40 p-5 sm:p-6"
      aria-label="Current ranked season"
    >
      <div>
        <p className="arena-label text-electric">MONTHLY RANKED · ASIA/SEOUL</p>
        <h2 className="mt-2 text-2xl font-semibold">{seasonLabel(season.id)}</h2>
        <p className="mt-2 text-xs text-muted">
          Season ends{" "}
          {new Intl.DateTimeFormat("en-US", {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: false,
            timeZone: "Asia/Seoul",
          }).format(new Date(season.ends_at))}{" "}
          KST · lifetime XP stays
        </p>
      </div>
      <div className="flex w-full flex-wrap items-center gap-x-8 gap-y-5 sm:w-auto">
        {position && (
          <div>
            <p className="arena-label text-muted">YOUR SEASON RP</p>
            <p className="mt-2 font-display text-5xl font-bold tracking-tight text-electric tabular-nums sm:text-6xl">
              {formatRp(position.rp)}
              <span className="ml-2 font-sans text-xs font-medium tracking-normal text-muted">RP</span>
            </p>
          </div>
        )}
        <div className="border-l border-line pl-7">
          <p className="arena-label text-muted">SEASON RANK</p>
          <p className="mt-2 font-display text-4xl font-bold tabular-nums sm:text-5xl">{position ? `#${position.rank}` : "Unranked"}</p>
          <p className="mt-2 text-xs text-muted">{position ? `${position.matches} ranked battles` : formatPlacements(summary.placementMatches, season.ranking_rules.placement_matches)}</p>
        </div>
        <Link
          href="/leaderboard"
          className="inline-flex min-h-11 items-center gap-2 text-xs text-electric"
        >
          <Trophy size={16} aria-hidden="true" />
          Standings
        </Link>
      </div>
    </section>
  );
}
