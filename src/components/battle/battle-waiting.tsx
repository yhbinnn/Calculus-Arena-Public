"use client";

import { Check } from "lucide-react";
import { useEffect, useRef } from "react";
import type { BattleParticipant } from "@/features/battle/types";
import { BattleOpponent } from "./battle-opponent";
import { BattleProgress } from "./battle-progress";
import { BattleTimer } from "./battle-timer";

export function BattleWaiting({
  player,
  opponent,
  total,
  opponentCompleted,
  finishedMs,
}: {
  player: BattleParticipant;
  opponent: BattleParticipant;
  total: number;
  opponentCompleted: number;
  finishedMs: number;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <section
      className="arena-panel bg-background-secondary px-5 py-10 sm:p-12"
      aria-labelledby="waiting-heading"
    >
      <div className="text-center">
        <span className="mx-auto flex size-14 items-center justify-center rounded-full border border-victory/40 text-victory">
          <Check size={26} aria-hidden="true" />
        </span>
        <h2
          ref={heading}
          id="waiting-heading"
          tabIndex={-1}
          className="mt-6 text-4xl font-semibold tracking-tight"
        >
          FINISHED
        </h2>
        <p role="status" className="mt-3 text-sm text-muted">
          Waiting for opponent…
        </p>
        <p className="mt-2 text-xs text-muted">
          All five answers are locked. Results reveal together.
        </p>
      </div>
      <div className="mx-auto mt-9 grid max-w-2xl gap-7 border-y border-line py-7 sm:grid-cols-2">
        <div className="space-y-5">
          <BattleOpponent participant={player} label="You" compact />
          <BattleProgress label="You" completed={total} total={total} />
          <BattleTimer elapsedMs={finishedMs} />
        </div>
        <div className="space-y-5">
          <BattleOpponent participant={opponent} label="Opponent" compact />
          <BattleProgress
            label="Opponent"
            completed={opponentCompleted}
            total={total}
          />
          <p className="text-xs text-muted">
            Only submitted progress is visible.
          </p>
        </div>
      </div>
    </section>
  );
}
