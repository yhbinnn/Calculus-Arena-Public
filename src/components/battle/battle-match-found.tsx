import type { BattleParticipant, RivalryRecord } from "@/features/battle/types";
import { BattlePlayerCard } from "./battle-player-card";
import { BorderBeam } from "@/components/ui/border-beam";
import { BattleRivalry } from "./battle-rivalry";
import { ArenaReveal } from "@/components/motion/arena-reveal";
export function BattleMatchFound({
  player,
  opponent,
  countdown,
  rivalry,
  matchId,
}: {
  player: BattleParticipant;
  opponent: BattleParticipant;
  countdown: number;
  rivalry?: RivalryRecord | null;
  matchId?: string;
}) {
  return (
    <section
      className="arena-panel arena-grid relative overflow-hidden px-4 py-9 text-center sm:p-12"
      aria-labelledby="match-heading"
    >
      <BorderBeam duration={3} size={120} transition={{ repeat: 0 }} />
      <div className="relative">
        <p className="eyebrow">ARENA // 1V1</p>
        <h2
          id="match-heading"
          className="display-title mt-4 text-4xl sm:text-5xl"
        >
          MATCH FOUND
        </h2>
        <div className="mx-auto mt-9 grid max-w-3xl grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-8">
          <ArenaReveal
            direction={-12}
            onceKey={matchId ? `${matchId}:left` : undefined}
          >
            <BattlePlayerCard player={player} label="YOU" compact />
          </ArenaReveal>
          <ArenaReveal
            onceKey={matchId ? `${matchId}:versus` : undefined}
            delay={0.08}
          >
            <span className="font-display text-2xl font-black italic text-electric sm:text-4xl">
              VS
            </span>
          </ArenaReveal>
          <ArenaReveal
            direction={12}
            onceKey={matchId ? `${matchId}:right` : undefined}
          >
            <BattlePlayerCard player={opponent} label="OPPONENT" compact />
          </ArenaReveal>
        </div>
        <BattleRivalry record={rivalry} playerId={player.id} />
        <div className="mt-7 border-t border-line pt-6">
          <ArenaReveal key={countdown}>
            <p
              role="status"
              aria-live="assertive"
              aria-atomic="true"
              className="font-display text-7xl font-black tabular-nums text-electric"
            >
              {countdown === 0 ? "GO" : countdown}
            </p>
          </ArenaReveal>
          <p className="mt-3 text-xs text-muted">
            Round starts on the shared countdown.
          </p>
        </div>
      </div>
    </section>
  );
}
