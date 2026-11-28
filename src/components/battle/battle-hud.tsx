import type { BattleParticipant } from "@/features/battle/types";
import { BattleOpponent } from "./battle-opponent";
import { BattleProgress } from "./battle-progress";
import { BattleTimer } from "./battle-timer";
export function BattleHUD({
  player,
  opponent,
  completed,
  opponentCompleted,
  total,
  elapsedMs,
  clutch = false,
}: {
  player: BattleParticipant;
  opponent: BattleParticipant;
  completed: number;
  opponentCompleted: number;
  total: number;
  elapsedMs: number;
  clutch?: boolean;
}) {
  return (
    <section
      className={`game-hud ${clutch ? "is-clutch" : ""}`}
      aria-label="Battle HUD"
    >
      <div className="min-w-0 space-y-4">
        <BattleOpponent participant={player} label="YOU" compact />
        <BattleProgress
          label="You"
          completed={completed}
          total={total}
          current
        />
      </div>
      <div className="hud-clock">
        <span className="arena-label text-muted">ROUND TIME</span>
        <BattleTimer elapsedMs={elapsedMs} />
      </div>
      <div className="min-w-0 space-y-4">
        <BattleOpponent participant={opponent} label="OPPONENT" compact />
        <BattleProgress
          label="Opponent"
          completed={opponentCompleted}
          total={total}
        />
      </div>
    </section>
  );
}
