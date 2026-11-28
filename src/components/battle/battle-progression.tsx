"use client";
import { useState } from "react";
import { NumberTicker } from "@/components/ui/number-ticker";
import { Flame, X } from "lucide-react";
import { type ProgressionResult } from "@/features/progression/rules";
import { XPProgress } from "@/components/arena/xp-progress";
import { AchievementCard } from "@/components/arena/achievement-card";
import { ArenaReveal } from "@/components/motion/arena-reveal";
export function BattleProgression({
  result,
  matchId,
}: {
  result: ProgressionResult | undefined;
  matchId?: string;
}) {
  const [dismissed, setDismissed] = useState(false);
  if (!result)
    return (
      <p className="mt-6 text-xs text-muted">
        Progression rewards begin with Battles completed after the
        game-mechanics update.
      </p>
    );
  return (
    <section
      className="mt-6 border-t border-line pt-6"
      aria-label="Battle progression rewards"
    >
      <ArenaReveal
        onceKey={matchId ? `${matchId}:progression` : undefined}
        delay={0.12}
      >
        <div className="grid grid-cols-2 gap-4">
          <div>
            <p className="arena-label text-muted">XP EARNED</p>
            <p className="mt-3 text-3xl font-bold tabular-nums text-warning">
              <span className="sr-only">+{result.xp_earned} XP</span>
              <span aria-hidden="true">
                +
                <NumberTicker
                  value={result.xp_earned}
                  animationKey={matchId ? `${matchId}:xp` : undefined}
                />{" "}
                XP
              </span>
            </p>
          </div>
          <div>
            <p className="arena-label flex items-center gap-2 text-muted">
              <Flame size={13} aria-hidden="true" />
              BEST MOMENTUM
            </p>
            <p className="mt-3 text-3xl font-bold tabular-nums">
              x{result.max_momentum}
            </p>
          </div>
        </div>
        <div className="mt-6">
          <XPProgress totalXp={result.total_xp} />
        </div>
        {result.level_after > result.level_before && (
          <p className="mt-4 text-sm font-semibold text-victory">
            LEVEL UP · {result.level_before} → {result.level_after}
          </p>
        )}
      </ArenaReveal>
      {result.new_achievements.length > 0 && !dismissed && (
        <ArenaReveal
          onceKey={matchId ? `${matchId}:achievements` : undefined}
          delay={0.2}
          className="mt-6"
        >
          <div className="mb-4 flex items-center justify-between gap-3">
            <p className="arena-label text-victory">ACHIEVEMENT UNLOCKED</p>
            <button
              type="button"
              aria-label="Dismiss achievement celebration"
              onClick={() => setDismissed(true)}
              className="inline-flex size-11 items-center justify-center rounded border border-line text-muted"
            >
              <X size={15} aria-hidden="true" />
            </button>
          </div>
          <ul className="grid gap-3 sm:grid-cols-2">
            {result.new_achievements.map((id) => (
              <li key={id}>
                <AchievementCard id={id} unlocked celebration />
              </li>
            ))}
          </ul>
          <p className="mt-4 text-xs text-muted">
            Equip unlocked titles from your Profile.
          </p>
        </ArenaReveal>
      )}
    </section>
  );
}
