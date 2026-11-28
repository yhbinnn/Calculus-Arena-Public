"use client";
import { Shield, Shuffle, Undo2 } from "lucide-react";
import type { BattleNotice } from "@/features/time-attack/feedback";
import type { TimeSnapshot } from "@/features/time-attack/types";
export function ArenaEffects({
  snapshot,
  now,
  notices,
}: {
  snapshot: TimeSnapshot;
  now: number;
  notices: BattleNotice[];
}) {
  const effect = snapshot.own?.effect;
  const impact = notices
    .filter(
      (n) =>
        now - n.at < 1000 && (n.sound === "blocked" || n.sound === "reflected"),
    )
    .at(-1);
  const answer =
    snapshot.feedback && now - Date.parse(snapshot.feedback.at) < 650
      ? snapshot.feedback
      : null;
  const shuffle = effect?.kind === "shuffle" && Date.parse(effect.until) > now;
  const sinceStart = now - Date.parse(snapshot.match?.started_at ?? "");
  return (
    <>
      {answer && (
        <div
          key={`answer:${answer.id}`}
          className={`combat-answer-impact ${answer.correct ? "combat-answer-correct" : "combat-answer-wrong"}`}
          aria-hidden="true"
        />
      )}
      {impact && (
        <div
          key={`impact:${impact.id}`}
          className={`combat-defense-impact ${impact.sound === "reflected" ? "combat-reflect-impact" : "combat-shield-impact"}`}
          aria-hidden="true"
        >
          {impact.sound === "reflected" ? <Undo2 /> : <Shield />}
          <span className="combat-impact-ring" />
          <span className="combat-impact-ring combat-impact-ring-two" />
        </div>
      )}
      {shuffle && (
        <div
          key={effect.id}
          className="combat-scramble-overlay"
          aria-hidden="true"
        >
          <Shuffle />
          <span>REALIGNING CHOICES</span>
          <i />
          <i />
          <i />
        </div>
      )}
      {snapshot.match?.status === "active" &&
        sinceStart >= 0 &&
        sinceStart < 1100 && (
          <div className="combat-battle-start" aria-hidden="true">
            BATTLE!
          </div>
        )}
    </>
  );
}
