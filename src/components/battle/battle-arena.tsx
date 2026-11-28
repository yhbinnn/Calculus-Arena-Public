"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import { battleQuestions } from "@/features/battle/questions/catalog";
import { useBattleSession } from "@/features/battle/use-battle-session";
import { battlePressure } from "@/features/battle/mechanics";
import type {
  BattleParticipant,
  BattleResultData,
} from "@/features/battle/types";
import { AnswerFeedback } from "@/components/arena/answer-feedback";
import { BattleLobby } from "./battle-lobby";
import { BattleMatchFound } from "./battle-match-found";
import { BattleQuestion } from "./battle-question";
import { BattleWaiting } from "./battle-waiting";
import { BattleResults } from "./battle-results";
import { BattleHUD } from "./battle-hud";
import { BattleSearching } from "./battle-searching";
import { BattleStatus } from "./battle-status";
import type { SeasonSummary } from "@/features/seasons/types";
import { Button } from "@/components/ui/button";
import { SeasonBanner } from "@/components/seasons/season-banner";

export function BattleArena({
  player,
  level,
  totalXp,
  season,
}: {
  player: BattleParticipant;
  level?: number;
  totalXp?: number;
  season?: SeasonSummary;
}) {
  const session = useBattleSession(player.id);
  const {
    snapshot,
    loading,
    busy,
    error,
    expired,
    reconnecting,
    serverNow,
    refresh,
    mutate,
    opponentEvent,
  } = session;
  const [lockedIndex, setLockedIndex] = useState<number | null>(null);
  const [viewedResult, setViewedResult] = useState<string | null>(null);
  const unlock = useRef<ReturnType<typeof setTimeout> | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const submitting = useRef(false);
  const match = snapshot?.match;
  const own = snapshot?.players.find((p) => p.user_id === player.id);
  const peer = snapshot?.players.find((p) => p.user_id !== player.id);
  const penalty =
    Math.max(0, Date.parse(snapshot?.answer_available_at ?? "") - serverNow) ||
    0;
  const penaltyIndex =
    penalty && own ? Math.max(0, own.submitted_count - 1) : null;
  const index = penaltyIndex ?? lockedIndex ?? own?.submitted_count ?? 0;
  const question = battleQuestions[index];
  const total = battleQuestions.length;
  const pressure = battlePressure(
    index,
    own?.submitted_count ?? 0,
    peer?.submitted_count ?? 0,
  );
  const challenger = own?.participant ?? player;
  const start = match?.started_at ? Date.parse(match.started_at) : 0;
  const elapsed = Math.max(
    0,
    (own?.finished_at ? Date.parse(own.finished_at) : serverNow) - start,
  );
  const countdown = Math.max(
    0,
    Math.min(3, Math.ceil((start - serverNow) / 1000) - 1),
  );
  useEffect(() => {
    heading.current?.focus();
  }, [index, match?.status]);
  useEffect(
    () => () => {
      if (unlock.current) clearTimeout(unlock.current);
    },
    [],
  );
  async function answer(value: string | number) {
    if (!match || !question || submitting.current || busy || penalty) return;
    submitting.current = true;
    const next = await mutate("answer", {
      matchId: match.id,
      questionId: question.id,
      submittedAnswer: value,
    });
    submitting.current = false;
    if (next) {
      setLockedIndex(index);
      unlock.current = setTimeout(() => setLockedIndex(null), 450);
    } else {
      // A timed-out POST may have committed. Restore before allowing the user to retry.
      const restored = await refresh(true);
      if (
        (restored?.players.find((p) => p.user_id === player.id)
          ?.submitted_count ?? 0) > index
      ) {
        session.clearError();
        setLockedIndex(index);
        unlock.current = setTimeout(() => setLockedIndex(null), 450);
      }
    }
  }
  const result = match?.result;
  const yourResult = result?.players.find((p) => p.user_id === player.id);
  const theirResult = result?.players.find((p) => p.user_id !== player.id);
  const viewResult: BattleResultData | null =
    result && yourResult && theirResult
      ? {
          outcome:
            result.winner === null
              ? "draw"
              : result.winner === player.id
                ? "victory"
                : "defeat",
          youCorrect: yourResult.correct,
          opponentCorrect: theirResult.correct,
          youElapsedMs: yourResult.elapsed_ms,
          opponentElapsedMs: theirResult.elapsed_ms,
          ratingChange: {
            before: yourResult.rating_before,
            after: yourResult.rating_after,
          },
          progression: result.progression?.[player.id],
          ranked: result.ranked,
          playerId: player.id,
          questions: result.questions.map((q) => ({
            id: q.id,
            youCorrect: q.correctness[player.id] === true,
            opponentCorrect: q.correctness[theirResult.user_id] === true,
          })),
        }
      : null;
  return (
    <div>
      {match?.status === "cancelled" && (
        <p role="status" className="mb-5 text-sm text-muted">
          Search cancelled or expired. Ready for a new battle.
        </p>
      )}
      {match &&
        match.status !== "completed" &&
        match.status !== "cancelled" &&
        (snapshot?.season ?? season) && (
          <SeasonBanner summary={(snapshot?.season ?? season)!} />
        )}
      {error && (
        <div
          role="alert"
          className="mb-5 rounded-lg border border-red-300/40 p-4 text-sm"
        >
          <p>{error}</p>
          {expired ? (
            <Link href="/login" className="mt-3 inline-block underline">
              Sign in again
            </Link>
          ) : (
            <button
              type="button"
              onClick={() => void refresh()}
              className="mt-3 underline"
            >
              Restore saved progress
            </button>
          )}
        </div>
      )}
      {reconnecting && match && match.status !== "completed" && (
        <p role="status" className="mb-5 text-xs text-muted">
          Live connection is reconnecting. Saved progress is checked
          automatically; reconnecting does not forfeit the match.
        </p>
      )}
      {match?.status === "active" && <BattleStatus event={opponentEvent} />}
      {loading ? (
        <p role="status" className="arena-panel p-8 text-muted">
          Restoring your Battle…
        </p>
      ) : !match ||
        match.status === "cancelled" ||
        (match.status === "completed" &&
          viewedResult !== match.id &&
          session.completedInSession !== match.id) ? (
        <BattleLobby
          player={challenger}
          level={level}
          totalXp={totalXp}
          season={snapshot?.season ?? season}
          secondaryAction={
            match?.status === "completed" ? (
              <Button
                type="button"
                variant="outline"
                className="h-11"
                onClick={() => setViewedResult(match.id)}
              >
                LAST RESULT &amp; REMATCH
              </Button>
            ) : undefined
          }
          pending={busy || expired}
          onFind={() => void mutate("matchmaking", {})}
        />
      ) : match.status === "waiting" ? (
        <BattleSearching
          pending={busy || expired}
          onCancel={() => void mutate("cancel", { matchId: match.id })}
        />
      ) : match.status === "countdown" && peer ? (
        <BattleMatchFound
          player={challenger}
          opponent={peer.participant}
          countdown={countdown}
          matchId={match.id}
          rivalry={snapshot?.rivalry}
        />
      ) : peer &&
        question &&
        (match.status === "active" || lockedIndex !== null) ? (
        <>
          <BattleStatus pressure={pressure} />
          <BattleHUD
            player={challenger}
            opponent={peer.participant}
            completed={own?.submitted_count ?? 0}
            opponentCompleted={peer.submitted_count}
            total={total}
            elapsedMs={elapsed}
            clutch={pressure.clutch}
          />
          <div className="ranked-answer-response">
            <AnswerFeedback
              feedback={snapshot?.feedback}
              availableAt={snapshot?.answer_available_at}
              now={serverNow}
              pending={busy}
              points={1}
            />
          </div>
          <BattleQuestion
            key={question.id}
            pressure={pressure}
            question={question}
            number={index + 1}
            total={total}
            locked={lockedIndex !== null || penalty > 0}
            pending={busy || expired}
            answerFeedback={snapshot?.feedback}
            penalty={penalty > 0}
            onSubmit={(value) => void answer(value)}
            headingRef={heading}
          />
          <div className="mx-auto mt-6 max-w-3xl">
            <div className="mb-2 flex justify-between text-xs text-muted">
              <span>Round progress</span>
              <span>
                {own?.submitted_count ?? 0} of {total} submitted
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="Your round progress"
              aria-valuemin={0}
              aria-valuemax={total}
              aria-valuenow={own?.submitted_count ?? 0}
              className="h-1 overflow-hidden rounded-full bg-line"
            >
              <div
                className="battle-progress-fill h-full bg-accent"
                style={{
                  width: `${((own?.submitted_count ?? 0) / total) * 100}%`,
                }}
              />
            </div>
            <p className="mt-4 flex items-center gap-2 text-xs leading-5 text-muted">
              <LockKeyhole size={12} aria-hidden="true" />
              Your feedback is immediate. Opponent answers stay private until
              both players finish.
            </p>
            <p className="mt-2 text-xs text-muted">
              Momentum stays hidden until Results. Close and Clutch describe
              progress, not accuracy.
            </p>
          </div>
        </>
      ) : match.status === "active" && peer && own?.finished_at ? (
        <BattleWaiting
          player={challenger}
          opponent={peer.participant}
          total={total}
          opponentCompleted={peer.submitted_count}
          finishedMs={elapsed}
        />
      ) : match.status === "completed" && peer && viewResult ? (
        <BattleResults
          player={challenger}
          opponent={peer.participant}
          result={viewResult}
          matchId={match.id}
          serverNow={serverNow}
          pending={busy || expired}
          onAgain={() => void mutate("matchmaking", {})}
          onBack={() => {
            setViewedResult(null);
            session.dismissCompletion();
          }}
          rivalry={result?.rivalry ?? snapshot?.rivalry}
          rematch={snapshot?.rematch}
          onRematch={(decision) =>
            void mutate("rematch", { matchId: match.id, decision })
          }
        />
      ) : (
        <p role="status" className="arena-panel p-8">
          Synchronizing saved match…
        </p>
      )}
    </div>
  );
}
