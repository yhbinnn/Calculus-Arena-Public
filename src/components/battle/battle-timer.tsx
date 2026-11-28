import { Timer } from "lucide-react";
import { formatBattleTime } from "@/features/battle/format";

export function BattleTimer({ elapsedMs }: { elapsedMs: number }) {
  return (
    <div className="flex items-center gap-2.5 text-muted">
      <Timer size={15} aria-hidden="true" />
      <span className="sr-only">Elapsed time</span>
      <span className="font-mono text-sm tabular-nums text-foreground">
        {formatBattleTime(elapsedMs)}
      </span>
    </div>
  );
}
