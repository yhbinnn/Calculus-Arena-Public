"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { GameClientFrame } from "@/components/layout/game-client-frame";
import { TimeBattleScreen } from "@/components/time-attack/battle-screen";
import { TimeResults } from "@/components/time-attack/results";
import {
  reviewSnapshot,
  reviewStates,
  reviewPlayer,
  reviewNow,
  type ReviewState,
} from "./fixtures";
export function TimeAttackPreview({
  initialStage = "Item Battle",
}: {
  initialStage?: ReviewState;
}) {
  const [stage, setStage] = useState<ReviewState>(initialStage),
    [notice, setNotice] = useState(""),
    [elapsed, setElapsed] = useState(0),
    [replay, setReplay] = useState(0);
  useEffect(() => {
    const start = performance.now();
    const interval = setInterval(() => {
      const delta = performance.now() - start;
      setElapsed(delta);
      if (delta >= (stage === "Shield" || stage === "Shield blocked" ? 21000 : 6500)) clearInterval(interval);
    }, 100);
    return () => clearInterval(interval);
  }, [stage, replay]);
  const snapshot = reviewSnapshot(stage);
  // Separate presentation epochs expire the preceding state's toast without
  // remounting the question (selection must survive a Blackout preview).
  const offset = replay * 10000;
  const shift = (stamp: string | null) =>
    stamp ? new Date(Date.parse(stamp) + offset).toISOString() : null;
  snapshot.server_now = shift(snapshot.server_now)!;
  const match = snapshot.match!;
  match.created_at = shift(match.created_at)!;
  match.started_at = shift(match.started_at);
  match.ends_at = shift(match.ends_at);
  match.finalized_at = shift(match.finalized_at);
  if (snapshot.rematch) {
    snapshot.rematch.created_at = shift(snapshot.rematch.created_at)!;
    snapshot.rematch.expires_at = shift(snapshot.rematch.expires_at)!;
  }
  if (snapshot.question)
    snapshot.question.issued_at = shift(snapshot.question.issued_at)!;
  if (snapshot.feedback) {
    snapshot.feedback.at = shift(snapshot.feedback.at)!;
    snapshot.feedback.id += `:${replay}`;
  }
  if (snapshot.own?.effect)
    snapshot.own.effect.until = shift(snapshot.own.effect.until)!;
  if (snapshot.own) {
    snapshot.own.shield_until = shift(snapshot.own.shield_until ?? null);
    snapshot.own.protected_until = shift(snapshot.own.protected_until);
    snapshot.own.answer_available_at = shift(
      snapshot.own.answer_available_at ?? null,
    );
  }
  snapshot.events = snapshot.events?.map((e) => ({
    ...e,
    id: `${e.id}:${replay}`,
    at: shift(e.at)!,
  }));
  const selectStage = (value: ReviewState) => {
    setStage(value);
    setElapsed(0);
    setReplay((n) => n + 1);
    setNotice("");
  };
  const reviewControls = (
    <>
      <Link href="/dev/lobby-preview?view=lobby">App</Link>
      <select
        aria-label="Preview state"
        value={stage}
        onChange={(e) => selectStage(e.target.value as ReviewState)}
      >
        {reviewStates.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
      <button onClick={() => selectStage(stage)}>REPLAY</button>
      <small role="status">{notice || "Sample match · No game commands"}</small>
    </>
  );
  return (
    <GameClientFrame
      authenticated
      eyebrow="Battle design review"
      title={stage}
      identity={<span className="arena-label text-muted">Sample match</span>}
      navigation={
        <div className="flex w-full flex-col gap-4">
          <Link
            href="/dev/lobby-preview?view=lobby"
            className="account-inline-link"
          >
            Back to app →
          </Link>
          <label className="field-label" htmlFor="battle-review-state">
            Review state
          </label>
          <select
            id="battle-review-state"
            className="text-field"
            value={stage}
            onChange={(e) => selectStage(e.target.value as ReviewState)}
          >
            {reviewStates.map((state) => (
              <option key={state} value={state}>
                {state}
              </option>
            ))}
          </select>
        </div>
      }
    >
      <p className="lobby-preview-notice">
        Design review · Sample match · No game commands
      </p>
      {notice && (
        <p role="status" className="mb-5 text-sm text-warning">
          {notice}
        </p>
      )}
      {snapshot.match!.status === "completed" ? (
        <TimeResults
          snapshot={snapshot}
          playerId={reviewPlayer}
          busy={false}
          reviewControls={reviewControls}
          reviewSoundKey={`review:${stage}:${replay}`}
          serverNow={reviewNow + offset}
          onRematch={(decision) =>
            setNotice(`Preview only: ${decision} rematch suppressed.`)
          }
          onAgain={() => selectStage("Item Battle")}
          onBack={() => selectStage("Ready")}
        />
      ) : (
        <TimeBattleScreen
          snapshot={snapshot}
          playerId={reviewPlayer}
          now={reviewNow + offset + elapsed}
          busy={false}
          reconnecting={stage === "Reconnecting"}
          error={
            stage === "Command error"
              ? "Connection interrupted. Your last action may already have been saved."
              : null
          }
          onRestore={() =>
            setNotice("Preview only: restore request suppressed.")
          }
          reviewControls={reviewControls}
          onCommand={(command) =>
            setNotice(
              `Preview only: ${command.action.toUpperCase()} command suppressed.`,
            )
          }
        />
      )}
    </GameClientFrame>
  );
}
