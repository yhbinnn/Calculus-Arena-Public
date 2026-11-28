"use client";

import { useEffect, useRef } from "react";
import {
  ArrowRight,
  Check,
  Minus,
  RotateCcw,
  Swords,
  Trophy,
  X,
} from "lucide-react";
import type {
  BattleParticipant,
  BattleResultData,
  RematchRequest,
  RivalryRecord,
} from "@/features/battle/types";
import { formatBattleTime } from "@/features/battle/format";
import { ButtonLink } from "@/components/ui/button-link";
import { BattleOpponent } from "./battle-opponent";
import { BattleRivalry } from "./battle-rivalry";
import { BattleRematch } from "./battle-rematch";
import { BattleProgression } from "./battle-progression";
import { ArenaReveal } from "@/components/motion/arena-reveal";
import { RatingDisplay } from "@/components/motion/rating-display";
import { Button } from "@/components/ui/button";
import { BorderBeam } from "@/components/ui/border-beam";
import { seasonLabel } from "@/features/seasons/rules";

function ResultMark({ correct }: { correct: boolean }) {
  return (
    <span
      className={`inline-flex items-center justify-center gap-2 text-xs ${correct ? "text-victory" : "text-defeat"}`}
    >
      {correct ? (
        <Check size={15} aria-hidden="true" />
      ) : (
        <X size={15} aria-hidden="true" />
      )}
      <span>{correct ? "Correct" : "Incorrect"}</span>
    </span>
  );
}

export function BattleResults({
  result,
  player,
  opponent,
  onAgain,
  pending,
  rivalry,
  rematch,
  onRematch,
  matchId,
  serverNow,
  onBack,
}: {
  result: BattleResultData;
  player: BattleParticipant;
  opponent: BattleParticipant;
  onAgain: () => void;
  pending: boolean;
  rivalry?: RivalryRecord | null;
  rematch?: RematchRequest | null;
  onRematch: (decision: "request" | "accept" | "decline") => void;
  matchId?: string;
  serverNow?: number;
  onBack?: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const total = result.questions.length;
  const rankedRating = result.playerId
    ? result.ranked?.players[result.playerId]
    : undefined;
  const Icon =
    result.outcome === "victory"
      ? Trophy
      : result.outcome === "draw"
        ? Minus
        : Swords;
  return (
    <section
      className="arena-panel relative overflow-hidden"
      aria-labelledby="results-heading"
    >
      {result.outcome !== "draw" && (
        <BorderBeam
          duration={3}
          size={100}
          colorFrom={`var(--color-${result.outcome === "victory" ? "warning" : "defeat"})`}
          colorTo="var(--color-accent)"
          transition={{ repeat: 0 }}
        />
      )}
      {result.outcome === "victory" && (
        <div className="victory-lamp" aria-hidden="true" />
      )}
      <ArenaReveal
        onceKey={matchId ? `${matchId}:result` : undefined}
        className="relative px-5 py-10 text-center sm:px-10"
      >
        <Icon
          size={30}
          strokeWidth={1.5}
          aria-hidden="true"
          className={`mx-auto ${result.outcome === "victory" ? "text-warning" : result.outcome === "defeat" ? "text-defeat" : "text-electric"}`}
        />
        <p className="eyebrow mt-5">MATCH COMPLETE</p>
        <h2
          id="results-heading"
          ref={heading}
          tabIndex={-1}
          className={`display-title mt-4 text-5xl sm:text-7xl ${result.outcome === "victory" ? "text-warning" : result.outcome === "defeat" ? "text-defeat" : "text-electric"}`}
        >
          {result.outcome.toUpperCase()}
        </h2>
        <div className="mx-auto mt-9 grid max-w-xl grid-cols-2 divide-x divide-line">
          {[
            {
              participant: player,
              label: "You",
              correct: result.youCorrect,
              time: result.youElapsedMs,
            },
            {
              participant: opponent,
              label: "Opponent",
              correct: result.opponentCorrect,
              time: result.opponentElapsedMs,
            },
          ].map(({ participant, label, correct, time }) => (
            <div key={label} className="px-3 sm:px-8">
              <BattleOpponent
                participant={participant}
                label={label}
                size={48}
                showRating={false}
              />
              <p className="mt-5 text-3xl font-semibold tabular-nums">
                {correct}
                <span className="text-lg text-muted"> / {total}</span>
              </p>
              <p className="mt-1 text-xs text-muted">correct</p>
              <p className="mt-3 font-mono text-sm tabular-nums">
                {formatBattleTime(time)}
              </p>
            </div>
          ))}
        </div>
      </ArenaReveal>
      <div className="border-t border-line px-5 py-7 sm:px-10">
        <h3 className="text-base font-medium">Question Breakdown</h3>

        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-72 text-left text-sm">
            <caption className="sr-only">
              Correctness for each player, revealed after the round ends
            </caption>
            <thead className="border-b border-line text-xs text-muted">
              <tr>
                <th scope="col" className="pb-3 font-normal">
                  Question
                </th>
                <th scope="col" className="pb-3 text-center font-normal">
                  You
                </th>
                <th scope="col" className="pb-3 text-center font-normal">
                  Opponent
                </th>
              </tr>
            </thead>
            <tbody>
              {result.questions.map((question, index) => (
                <tr key={question.id} className="border-b border-line/60">
                  <th scope="row" className="py-4 font-normal">
                    <span className="font-mono text-xs text-muted">
                      Q{index + 1}
                    </span>
                  </th>
                  <td className="py-4 text-center">
                    <ResultMark correct={question.youCorrect} />
                  </td>
                  <td className="py-4 text-center">
                    <ResultMark correct={question.opponentCorrect} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {result.ratingChange ? (
          <ArenaReveal
            onceKey={matchId ? `${matchId}:rating-panel` : undefined}
            className="mt-6 rounded-lg border border-line bg-background-secondary p-5"
            delay={0.08}
          >
            {rankedRating && result.ranked?.counted && (
              <div className="mb-6 border-b border-line pb-6">
                <p className="mb-3 text-xs text-electric">
                  {seasonLabel(result.ranked.season_id)}
                </p>
                <RatingDisplay
                  before={rankedRating.before}
                  after={rankedRating.after}
                  matchId={`${matchId}:season`}
                  label="SEASON RP"
                  seasonal
                />
              </div>
            )}
            {result.ranked && !result.ranked.counted && (
              <p className="mb-5 text-xs text-warning">
                This completion does not count toward seasonal RP or reward
                eligibility ({result.ranked.reason.replaceAll("_", " ")}).
                Lifetime progression is retained.
              </p>
            )}
            <RatingDisplay
              before={result.ratingChange.before}
              after={result.ratingChange.after}
              matchId={matchId}
              label="CAREER RATING"
              unit="rating"
            />
          </ArenaReveal>
        ) : (
          <p className="mt-6 text-xs text-muted">
            Rating updates are saved after both players finish.
          </p>
        )}
        <BattleProgression
          key={matchId}
          result={result.progression}
          matchId={matchId}
        />
        <BattleRivalry record={rivalry} playerId={player.id} results />
        <BattleRematch
          serverNow={serverNow}
          request={rematch}
          playerId={player.id}
          pending={pending}
          onDecision={onRematch}
        />
        <div className="mt-7 flex flex-col gap-3 sm:flex-row">
          <Button
            type="button"
            onClick={onAgain}
            disabled={pending}
            className="h-12 px-6 text-sm"
          >
            <RotateCcw size={16} aria-hidden="true" />
            Battle Again
          </Button>
          {onBack ? (
            <Button
              type="button"
              variant="outline"
              onClick={onBack}
              className="h-12 min-w-44 px-6 text-sm"
            >
              Back to Lobby
              <ArrowRight size={16} aria-hidden="true" />
            </Button>
          ) : (
            <ButtonLink href="/dashboard" variant="secondary">
              Back to Dashboard
              <ArrowRight size={16} aria-hidden="true" />
            </ButtonLink>
          )}
        </div>
      </div>
    </section>
  );
}
