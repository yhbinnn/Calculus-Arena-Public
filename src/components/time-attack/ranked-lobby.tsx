"use client";

import Link from "next/link";
import styles from "./ranked-lobby.module.css";
import type { ReactNode } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  ChevronRight,
  Clock3,
  ShieldCheck,
  Swords,
  Trophy,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { ProfilePhoto } from "@/components/profiles/profile-photo";
import { XPProgress } from "@/components/arena/xp-progress";
import { deriveLevel, titleName } from "@/features/progression/rules";
import { rankedBattleSettings } from "@/features/time-attack/rules";
import { seasonLabel } from "@/features/seasons/rules";
import { RankBadge } from "@/components/seasons/rank-badge";
import { RankGuide } from "./rank-guide";
import { placedTier } from "@/features/seasons/tiers";
import { formatPlacements, formatRp } from "@/features/seasons/rules";
import type { SeasonSummary } from "@/features/seasons/types";
import type { BattleParticipant } from "@/features/battle/types";
import {
  isRankedUnitScope,
  unitScopes,
  unitScopeLabel,
  type UnitScope,
} from "@/features/time-attack/unit-scope";

/** Presentation only. The arena owns all selections and game commands. */
export function RankedLobby({
  player,
  totalXp,
  season,
  unitScope,
  onUnitScope,
  onFind,
  loading,
  busy,
  legacyActive,
  children,
}: {
  player: BattleParticipant;
  totalXp: number;
  season?: SeasonSummary;
  unitScope: UnitScope;
  onUnitScope: (scope: UnitScope) => void;
  onFind: () => void;
  loading: boolean;
  busy: boolean;
  legacyActive?: boolean;
  children?: ReactNode;
}) {
  const title = titleName(player.titleId ?? null);
  const position = season?.position;
  return (
    <div className={`ranked-lobby ${styles.compactLobby}`}>
      {season && (
        <section className="lobby-season" aria-label="Current ranked season">
          <div className="lobby-season-icon">
            <Trophy size={19} aria-hidden="true" />
          </div>
          <div className="lobby-season-name">
            <span className="lobby-kicker">Ranked season</span>
            <strong>{seasonLabel(season.season.id, season.season.starts_at)}</strong>
          </div>
          <p>
            {season.season.phase === "scheduled" ? "Starts " : "Ends "}
            {new Intl.DateTimeFormat("en-US", {
              month: "short",
              day: "numeric",
              hour: "2-digit",
              minute: "2-digit",
              hourCycle: "h23",
              timeZone: "Asia/Seoul",
            }).format(new Date(season.season.phase === "scheduled" ? season.season.starts_at : season.season.ends_at))}{" "}
            KST
          </p>
          <Link href="/leaderboard">
            View standings <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        </section>
      )}

      <div className="lobby-columns">
        <section className="lobby-setup" aria-labelledby="battle-setup-title">
          <div className="lobby-setup-heading">
            <span className="lobby-icon-box">
              <Swords size={21} aria-hidden="true" />
            </span>
            <div>
              <h2 id="battle-setup-title">Item Battle</h2>
            </div>
            <span className="lobby-ranked-tag">RANKED 1V1</span>
          </div>
          <div
            className="lobby-settings"
            style={{ gridTemplateColumns: "minmax(0, 1fr)" }}
          >
            <label htmlFor="lobby-pool">
              <span className="lobby-field-label">Question pool</span>
              <select
                id="lobby-pool"
                aria-label="Question pool"
                value={unitScope}
                onChange={(e) =>
                  onUnitScope(
                    e.target.value === "all"
                      ? "all"
                      : (Number(e.target.value) as UnitScope),
                  )
                }
                className="text-field"
              >
                {unitScopes.map((scope) => (
                  <option key={scope} value={scope} disabled={!isRankedUnitScope(scope)}>
                    {scope === "all" ? "All Units (Units 1–4)" :
                      isRankedUnitScope(scope) ? unitScopeLabel(scope) : `Unit ${scope} — Coming Soon`}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="lobby-launch">
            <div className="lobby-selection-summary">
              <Clock3 size={14} aria-hidden="true" />
              <span>{rankedBattleSettings.durationLabel}</span>
              <span aria-hidden="true">·</span>
              <span>Item battle</span>
              <span aria-hidden="true">·</span>
              <span>{unitScopeLabel(unitScope)}</span>
            </div>
            <Button
              className="lobby-launch-button"
              type="button"
              disabled={loading || busy || legacyActive}
              onClick={onFind}
            >
              <Swords size={19} aria-hidden="true" />
              {loading ? "Restoring…" : busy ? "Joining…" : "New battle"}
              <ArrowRight size={19} aria-hidden="true" />
            </Button>
            <p>Compete for Season RP in ranked Item Battle.</p>
          </div>
          {legacyActive && (
            <p className="lobby-legacy-notice">
              A retired match is awaiting administrative cutover. Restore after
              the update completes.
            </p>
          )}
        </section>

        <aside className="lobby-player-rail" aria-label="Your player overview">
          <section className="lobby-player-card">
            <div className="lobby-player-card-heading">
              <span className="lobby-kicker">Player</span>
              <RankGuide />
              <Link href="/profile" aria-label="View player profile">
                <ArrowUpRight size={17} aria-hidden="true" />
              </Link>
            </div>
            <div className="lobby-avatar">
              <ProfilePhoto
                id={player.id}
                name={player.nickname}
                hasPhoto={player.hasPhoto}
                version={player.photoVersion}
                size={72}
              />
              <span>Level {deriveLevel(totalXp)}</span>
            </div>
            <h3>{player.nickname}</h3>
            {title && (
              <p className="lobby-player-title identity-title">{title}</p>
            )}
            <div className="lobby-rating">
              <span className="lobby-kicker">{position ? "Season RP" : "Season rank"}</span>
              {position && <strong>{formatRp(position.rp)} RP</strong>}
              {season && <RankBadge tier={placedTier(position?.rp, position?.matches ?? 0)} />}
              {season && !position && (
                <small>{formatPlacements(season.placementMatches, season.season.ranking_rules.placement_matches)}</small>
              )}
            </div>
            <dl className="lobby-player-stats">
              {position && (
                <div><dt>Season rank</dt><dd>#{position.rank}</dd></div>
              )}
              <div>
                <dt>Ranked battles</dt>
                <dd>{position?.matches ?? season?.placementMatches ?? "—"}</dd>
              </div>
            </dl>
            <div className="lobby-xp">
              <XPProgress totalXp={totalXp} compact />
            </div>
            <Link className="lobby-profile-link" href="/profile">
              Your profile <ChevronRight size={15} aria-hidden="true" />
            </Link>
          </section>
        </aside>

        <div className="lobby-bottom">
          <div className="lobby-history">{children}</div>
          <details className="lobby-rules">
            <summary>
              <ShieldCheck size={16} aria-hidden="true" />
              <span>
                Match rules<small>Ranked eligibility</small>
              </span>
              <ChevronRight size={17} aria-hidden="true" />
            </summary>
            <p>
              Continuous calculus. One official timer. Correct answers earn
              points with difficulty and answer streak multipliers. Match with the same
              question pool. Every battle lasts 3 minutes 30 seconds. Every pool
              shares the same Season RP ladder.
            </p>
            <p>
              Both players ready → 3-second countdown. Disconnect grace: 45
              seconds. Once play starts, a unilateral forfeit or disconnect counts
              as a loss. Timed matches need at least one submitted answer to
              count. Counted timed matches award XP to players with 5+ attempts.
            </p>
            <p>
              Same pair: {season?.season.ranking_rules.daily_pair_cap ?? 20}{" "}
              counted matches per KST day including rematches; no
              season limit. Lifetime XP stays between seasons.
            </p>
          </details>
        </div>
      </div>
    </div>
  );
}
