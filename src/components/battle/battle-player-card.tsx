import type { BattleParticipant } from "@/features/battle/types";
import { BattleOpponent } from "./battle-opponent";
import { Badge } from "@/components/ui/badge";
import { XPProgress } from "@/components/arena/xp-progress";
import { BorderBeam } from "@/components/ui/border-beam";

export function BattlePlayerCard({
  player,
  level,
  totalXp,
  label = "YOU",
  beam = false,
  compact = false,
}: {
  player: BattleParticipant;
  level?: number;
  totalXp?: number;
  label?: string;
  beam?: boolean;
  compact?: boolean;
}) {
  return (
    <div
      className={`game-player-slot relative overflow-hidden ${compact ? "is-compact" : ""}`}
    >
      <div className="mb-8 flex items-center justify-between">
        <span className="arena-label text-muted">PLAYER SLOT</span>
        {level !== undefined && <Badge variant="outline">LV {level}</Badge>}
      </div>
      <div className="player-crest" aria-hidden="true">
        <span>∫</span>
        <i />
      </div>
      <div className="relative mt-[-22px]">
        <BattleOpponent participant={player} label={label} size={64} />
      </div>
      {totalXp !== undefined && (
        <div className="mt-7 border-t border-line pt-5">
          <XPProgress totalXp={totalXp} compact />
        </div>
      )}
      {beam && <BorderBeam duration={4} size={80} transition={{ repeat: 0 }} />}
    </div>
  );
}
