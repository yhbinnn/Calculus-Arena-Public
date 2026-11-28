import Link from "next/link";
import { ArrowUpRight, Crosshair, Flame, Swords, TrendingUp, Trophy } from "lucide-react";
import { RankBadge } from "@/components/seasons/rank-badge";
import {
  formatPlacements,
  formatRp,
  formatRpChange,
  placementMatchesRequired,
  seasonLabel,
} from "@/features/seasons/rules";
import { rankProgress } from "@/features/seasons/tiers";
import type { SeasonSummary } from "@/features/seasons/types";
import { accuracyPercent, getRankedStats, type StatsMatch } from "@/features/stats/ranked-stats";
import type { Profile } from "@/lib/supabase/database.types";
import { RatingChart, UnitAccuracyChart, WinRateChart } from "./stats-charts";
import styles from "./stats.module.css";

const dateFormat = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "Asia/Seoul",
});

export function DashboardOverview({
  profile,
  season,
  matches,
}: {
  profile: Profile;
  season?: SeasonSummary;
  matches?: StatsMatch[] | null;
}) {
  const stats = getRankedStats(matches ?? [], profile.id, season);
  const position = season?.position;
  const rank = position ? rankProgress(position.rp) : undefined;
  const placementTarget = season?.season.ranking_rules.placement_matches ?? placementMatchesRequired;
  const placements = Math.min(season?.placementMatches ?? 0, placementTarget);
  const change = stats.trend.length ? stats.trend.at(-1)!.value - stats.trend[0]!.value : undefined;
  const metrics = [
    { label: "Peak RP", value: stats.peakRp === undefined ? "—" : formatRp(stats.peakRp), icon: TrendingUp },
    { label: "Answer accuracy", value: stats.accuracy ? `${accuracyPercent(stats.accuracy)}%` : "—", icon: Crosshair },
    { label: "Best win streak", value: stats.bestStreak ?? "—", icon: Flame },
    { label: "Distinct opponents", value: position?.distinct_opponents ?? "—", icon: Swords },
  ];
  const careerDecided = profile.wins + profile.losses;
  return (
    <div className={styles.page}>
      <section className={`${styles.panel} ${styles.season}`} aria-labelledby="stats-season">
        <header className={styles.panelHeading}>
          <h2 id="stats-season">{season ? seasonLabel(season.season.id) : "Season overview"}</h2>
          <span className={styles.seasonTag}>Current season</span>
        </header>
        {season ? (
          <>
            <div className={styles.rankRow}>
              <div className={styles.rankIdentity}>
                <RankBadge tier={rank?.tier} large />
                {position ? (
                  <div className={styles.rankValue}>
                    <span>Season RP</span>
                    <strong>{formatRp(position.rp)} <small>RP</small></strong>
                  </div>
                ) : (
                  <div className={styles.rankValue}>
                    <span>Rank placement</span>
                    <strong className={styles.placementValue}>{formatPlacements(placements, placementTarget)}</strong>
                  </div>
                )}
              </div>
              <div className={styles.position}>
                <span>Leaderboard position</span>
                <strong>{position ? `#${position.rank}` : "—"}</strong>
                <Link href="/leaderboard">Leaderboard <ArrowUpRight size={13} aria-hidden="true" /></Link>
              </div>
            </div>
            <div className={styles.progressBlock}>
              <div
                className={styles.progressTrack}
                role="progressbar"
                aria-label={rank?.nextTier ? `Progress toward ${rank.nextTier.name}` : rank ? "Highest tier reached" : "Rank placements"}
                aria-valuenow={Math.round(100 * (rank?.progress ?? placements / placementTarget))}
              >
                <span style={{ width: `${100 * (rank?.progress ?? placements / placementTarget)}%` }} />
              </div>
              <div className={styles.progressLabels}>
                <span>{rank?.tier.name ?? "Placements"}</span>
                <span>{rank?.nextTier
                  ? `${rank.remainingRp.toLocaleString("en-US")} RP to ${rank.nextTier.name}`
                  : rank ? "Highest tier reached" : "Complete placements to unlock RP"}</span>
              </div>
            </div>
          </>
        ) : (
          <p className={styles.empty} role="status">Current season statistics are temporarily unavailable.</p>
        )}
      </section>

      <div className={styles.charts}>
        {stats.trend.length > 0 && (
          <section className={`${styles.panel} ${styles.trendPanel}`} aria-labelledby="stats-rating">
            <header className={styles.panelHeading}>
              <h2 id="stats-rating">RP history</h2>
              {change !== undefined && (
                <span className={styles.changeTag} data-tone={change > 0 ? "win" : change < 0 ? "loss" : "draw"}>
                  {formatRpChange(change)} RP
                </span>
              )}
            </header>
            <RatingChart points={stats.trend} />
          </section>
        )}
        <section className={`${styles.panel} ${styles.winPanel}`} aria-labelledby="stats-win-rate">
          <header className={styles.panelHeading}><h2 id="stats-win-rate">Win rate</h2></header>
          {stats.outcomes?.matches ? <WinRateChart {...stats.outcomes} /> : (
            <p className={styles.empty}>{stats.outcomes ? "Complete a ranked match to see your win rate." : "Season results are unavailable."}</p>
          )}
        </section>
      </div>

      <dl className={styles.metrics} aria-label="Season statistics">
        {metrics.map(({ label, value, icon: Icon }) => (
          <div key={label} className={`${styles.panel} ${styles.metric}`}>
            <dt><Icon size={15} aria-hidden="true" />{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <div className={styles.detailsGrid}>
        <section className={`${styles.panel} ${styles.historyPanel}`} aria-labelledby="stats-history">
          <header className={styles.panelHeading}>
            <h2 id="stats-history">Recent ranked battles</h2>
            {stats.recent.length > 0 && <span className={styles.subtle}>Latest {stats.recent.length}</span>}
          </header>
          {matches === null ? (
            <p className={styles.empty} role="status">
              Ranked match records couldn’t be loaded. <a href="/dashboard">Reload Stats</a>
            </p>
          ) : !stats.recent.length ? (
            <p className={styles.empty}>No completed ranked battles yet.</p>
          ) : (
            <ol className={styles.history}>
              {stats.recent.map((match) => {
                const rpChange = match.rp ? match.rp.after - match.rp.before : undefined;
                const tone = match.outcome === "Victory" ? "win" : match.outcome === "Defeat" ? "loss" : "draw";
                return (
                  <li key={match.id} data-tone={tone}>
                    <div className={styles.matchIdentity}>
                      <strong>{match.outcome}</strong>
                      <span>{match.unit == null ? "All Units" : `Unit ${match.unit}`}</span>
                    </div>
                    <time dateTime={match.date}>{dateFormat.format(new Date(match.date))}</time>
                    <span className={styles.score} aria-label="Your score and opponent score">
                      {match.own.score.toLocaleString("en-US")} <span>–</span> {match.opponentScore?.toLocaleString("en-US") ?? "—"}
                    </span>
                    <span className={styles.matchRp} data-tone={rpChange && rpChange > 0 ? "win" : rpChange && rpChange < 0 ? "loss" : "draw"}>
                      {rpChange === undefined ? (
                        <span aria-label={season && !position && match.seasonId === season.season.id ? "Placement match" : "RP unavailable"}>—</span>
                      ) : <>{formatRpChange(rpChange)} <small>RP</small></>}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
        </section>

        {stats.units.length > 0 && (
          <section className={`${styles.panel} ${styles.unitsPanel}`} aria-labelledby="stats-units">
            <header className={styles.panelHeading}><h2 id="stats-units">Unit performance</h2></header>
            <UnitAccuracyChart units={stats.units} />
            <p className={styles.unitNote}>Accuracy in single-unit ranked battles</p>
          </section>
        )}
      </div>

      <details className={`${styles.panel} ${styles.career}`}>
        <summary><Trophy size={15} aria-hidden="true" />Recorded career performance</summary>
        <dl className={styles.careerGrid}>
          {[
            ["Wins", profile.wins],
            ["Losses", profile.losses],
            ["Win rate (decided)", careerDecided ? `${Math.round(profile.wins / careerDecided * 100)}%` : "—"],
            ["Current win streak", profile.current_streak],
            ["Best win streak", profile.best_streak],
          ].map(([label, value]) => (
            <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
          ))}
        </dl>
      </details>
    </div>
  );
}
