"use client";
import { MathText } from "@/components/questions/math-text";
import type { ReactNode } from "react";
import { ArrowLeft, ArrowRight, Crosshair, Trophy } from "lucide-react";
import { ProfilePhoto } from "@/components/profiles/profile-photo";
import { XPProgress } from "@/components/arena/xp-progress";
import { formatPlacements, visibleMatchRp } from "@/features/seasons/rules";
import { accuracy } from "@/features/time-attack/rules";
import type { TimeSnapshot } from "@/features/time-attack/types";
import { unitScopeLabel } from "@/features/time-attack/unit-scope";
import { AchievementCard } from "@/components/arena/achievement-card";
import { RankedResult } from "@/components/seasons/ranked-result";
import { ArenaReveal } from "@/components/motion/arena-reveal";
import { RatingDisplay } from "@/components/motion/rating-display";
import { RankBadge } from "@/components/seasons/rank-badge";
import { placedTier } from "@/features/seasons/tiers";
import { BattleRematch } from "@/components/battle/battle-rematch";
import { ArenaViewport } from "./arena-viewport";
import { ResultSound, SoundControls } from "@/components/audio/sound-controls";
export function TimeResults({
  snapshot,
  playerId,
  busy,
  onAgain,
  onBack,
  reviewControls,
  onRematch,
  serverNow,
  reviewSoundKey,
}: {
  snapshot: TimeSnapshot;
  playerId: string;
  busy: boolean;
  onAgain: () => void;
  onBack: () => void;
  reviewControls?: ReactNode;
  onRematch?: (decision: "request" | "accept" | "decline") => void;
  serverNow?: number;
  reviewSoundKey?: string;
}) {
  const result = snapshot.match!.result!,
    own = result.players.find((p) => p.user_id === playerId),
    cancelled = snapshot.match!.status === "cancelled";
  const ranked = result.ranked || null;
  const rp = visibleMatchRp(ranked, playerId, snapshot.season);
  const season = snapshot.season;
  const placementMatches = ranked?.placements?.[playerId] ??
    (season && !season.position && ranked?.season_id === season.season.id
      ? season.placementMatches ?? 0
      : undefined);
  const resultPosition = season?.season.id === ranked?.season_id ? season?.position : null;
  const resultTier = placedTier(rp?.after, ranked?.placements?.[playerId] ?? 0);
  const placementTarget = ranked?.placement_target ?? season?.season.ranking_rules.placement_matches;
  const outcome = cancelled
    ? "MATCH CANCELLED"
    : result.winner === playerId
      ? "VICTORY"
      : result.winner
        ? "DEFEAT"
        : "DRAW";
  const resultAge =
    (serverNow ?? Date.parse(snapshot.server_now)) -
    Date.parse(snapshot.match!.finalized_at ?? "");
  return (
    <ArenaViewport
      label="Time Attack result"
      description="Final match scores and earned XP. Start a new battle or return to the lobby."
      reviewControls={reviewControls}
    >
      <section
        className="combat-result"
        data-outcome={outcome}
        aria-label="Time Attack result"
      >
        <ResultSound
          id={reviewSoundKey ?? snapshot.match!.id}
          outcome={
            cancelled
              ? null
              : result.winner === playerId
                ? "victory"
                : result.winner
                  ? "defeat"
                  : "draw"
          }
          fresh={resultAge >= 0 && resultAge < 10000}
          replayable={!!reviewSoundKey}
        />
        <div className="combat-result-command">
          <span className="combat-wordmark">
            <Crosshair size={16} />
            CALCULUS <b>ARENA</b>
          </span>
          <div className="combat-result-utilities">
            <span className="combat-micro">
              MATCH COMPLETE //{" "}
              {snapshot.match!.mode === "items" ? "ITEM BATTLE" : "NORMAL"}
            </span>
            <SoundControls />
          </div>
        </div>
        <div className="combat-result-hero">
          <div className="combat-result-emblem">
            <Trophy size={38} aria-hidden="true" />
          </div>
          <span className="combat-micro">
            {cancelled ? "MATCH CLOSED" : "MATCH COMPLETE"}
          </span>
          <h2>{outcome}</h2>
          <p>
            {result.reason.replaceAll("_", " ")}{" "}
            <span>· {ranked?.counted ? "COUNTED RANKED" : ranked ? "UNCOUNTED" : "HISTORICAL RESULT"}</span>
            <span className="block">
              {unitScopeLabel(snapshot.match!.unit_scope)}
            </span>
          </p>
          <i />
        </div>
        <div className="combat-result-scores">
          {result.players.map((p) => {
            const identity = snapshot.players.find(
                (x) => x.user_id === p.user_id,
              ),
              isYou = p.user_id === playerId;
            return (
              <article
                key={p.user_id}
                data-winner={result.winner === p.user_id}
              >
                <div className="combat-result-identity">
                  <ProfilePhoto
                    id={p.user_id}
                    name={identity?.nickname ?? "Student"}
                    hasPhoto={!!identity?.hasPhoto}
                    size={42}
                  />
                  <div>
                    <span className="combat-micro">
                      {isYou ? "YOU" : "OPPONENT"}
                    </span>
                    <h3>{identity?.nickname ?? "Student"}</h3>
                  </div>
                  {result.winner === p.user_id && (
                    <Trophy
                      size={16}
                      className="combat-result-crown"
                      aria-label="Winner"
                    />
                  )}
                </div>
                <strong className="combat-result-score">
                  {p.score.toLocaleString("en-US")}
                  <span>POINTS</span>
                </strong>
                <dl>
                  {[
                    ["CORRECT", `${p.correct}/${p.attempted}`],
                    ["ACCURACY", `${accuracy(p.correct, p.attempted)}%`],
                    ...(snapshot.match!.mode === "items"
                      ? [["ITEMS USED", p.items_used]]
                      : []),
                  ].map(([label, value]) => (
                    <div key={label}>
                      <dt>{label}</dt>
                      <dd>{value}</dd>
                    </div>
                  ))}
                </dl>
              </article>
            );
          })}
        </div>
        <div
          className="mx-auto w-full max-w-3xl px-5 pb-5"
          aria-label="Season RP result"
        >
          {rp && ranked?.counted ? (
            resultTier ? (
              <RankedResult
                before={rp.before}
                after={rp.after}
                matchId={snapshot.match!.id}
                seasonId={ranked.season_id}
                placementCompleted={ranked.placement_completed?.includes(playerId) ?? false}
              />
            ) : (
              <RatingDisplay before={rp.before} after={rp.after} matchId={snapshot.match!.id} label="SEASON RP" seasonal />
            )
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-2 text-sm text-muted">
              {placementMatches !== undefined ? (
                <>
                  <RankBadge />
                  <span>{formatPlacements(placementMatches, placementTarget)}</span>
                  {ranked && !ranked.counted && <span>· {ranked.reason.replaceAll("_", " ")}</span>}
                </>
              ) : ranked?.counted ? (
                <span>RP change not recorded</span>
              ) : ranked ? (
                <>
                  {resultPosition && <RankBadge tier={placedTier(resultPosition.rp, resultPosition.matches)} />}
                  <span>Season RP unchanged · {ranked.reason.replaceAll("_", " ")}</span>
                </>
              ) : (
                <span>Archived result · no retroactive Season RP</span>
              )}
            </div>
          )}
          {onRematch && !cancelled && (
            <BattleRematch
              request={snapshot.rematch}
              playerId={playerId}
              pending={busy}
              onDecision={onRematch}
              serverNow={serverNow}
            />
          )}
        </div>
        {own && (
          <div className="combat-result-progression">
            <div>
              <strong>
                +{own.xp_earned}
                <span> XP</span>
              </strong>
              {own.level_after > own.level_before && (
                <ArenaReveal onceKey={`${snapshot.match!.id}:level-up`} className="mt-1">
                  <p className="combat-micro text-warning" role="status">
                    Level up · {own.level_before} → {own.level_after}
                  </p>
                </ArenaReveal>
              )}
            </div>
            <XPProgress totalXp={own.total_xp} compact />
            {!!own.new_achievements?.length && (
              <section className="mt-4" aria-label="New achievements">
                <h3 className="text-sm font-semibold" role="status">
                  {own.new_achievements.length === 1 ? "Achievement unlocked" : `${own.new_achievements.length} achievements unlocked`}
                </h3>
                <ul className="mt-3 grid gap-3 sm:grid-cols-2">
                  {own.new_achievements.map((id) => (
                    <li key={id}>
                      <AchievementCard id={id} unlocked celebration />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </div>
        )}
        {snapshot.feedback && (
          <details className="mx-auto w-full max-w-3xl px-5 pb-5">
            <summary>
              Last submitted answer ·{" "}
              {snapshot.feedback.correct ? "Correct" : "Incorrect"}
              {snapshot.feedback.awarded_points !== undefined &&
                ` · +${snapshot.feedback.awarded_points} points`}
            </summary>
            <MathText text={snapshot.feedback.explanation} />
          </details>
        )}
        <footer className="combat-result-actions">
          <button onClick={onBack} className="combat-return-button">
            <ArrowLeft size={16} />
            BACK TO LOBBY
          </button>
          <button
            className="combat-lock-button"
            onClick={onAgain}
            disabled={busy}
          >
            NEW BATTLE
            <ArrowRight size={17} />
          </button>
        </footer>
      </section>
    </ArenaViewport>
  );
}
