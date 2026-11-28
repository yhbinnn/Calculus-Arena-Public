import type { RivalryRecord } from "@/features/battle/types";
import { Swords } from "lucide-react";
export function BattleRivalry({
  record,
  playerId,
  results = false,
}: {
  record: RivalryRecord | null | undefined;
  playerId: string;
  results?: boolean;
}) {
  if (!record) return null;
  const first =
    record.total_matches === 0 || (results && record.total_matches === 1);
  const own = playerId === record.player_a ? record.wins_a : record.wins_b;
  const opponent = playerId === record.player_a ? record.wins_b : record.wins_a;
  return (
    <div className="mt-6 rounded-lg border border-line bg-background-secondary p-5 text-center">
      <p className="arena-label flex items-center justify-center gap-2 text-electric">
        <Swords size={13} aria-hidden="true" />
        {first
          ? "FIRST MEETING"
          : results
            ? "RIVALRY HISTORY"
            : "RIVALRY MATCH"}
      </p>
      {record.total_matches > 0 && (
        <>
          <p
            aria-label={`Rivalry ${own} — ${opponent}: your wins versus opponent wins`}
            className="mt-3 text-2xl font-bold tabular-nums"
          >
            <span className="text-electric">{own}</span>
            {" — "}
            {opponent}
          </p>
          <p className="mt-2 text-xs leading-5 text-muted">
            Your wins — opponent wins · {record.draws} draws ·{" "}
            {record.total_matches} Battles
          </p>
        </>
      )}
    </div>
  );
}
