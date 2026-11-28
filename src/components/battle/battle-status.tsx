import { Crosshair, Zap } from "lucide-react";
import { ArenaReveal } from "@/components/motion/arena-reveal";
export function BattleStatus({
  event,
  pressure,
}: {
  event?: string | null;
  pressure?: { final: boolean; clutch: boolean; close: boolean };
}) {
  return (
    <div className="mb-3 flex min-h-9 flex-wrap items-center gap-2">
      {event && (
        <div role="status" aria-live="polite" aria-atomic="true">
          <ArenaReveal key={event}>
            <span className="game-status text-electric">
              <Zap size={13} aria-hidden="true" />
              OPPONENT ADVANCED
            </span>
          </ArenaReveal>
        </div>
      )}
      {pressure?.close && (
        <span className="game-status text-electric">
          <Crosshair size={13} aria-hidden="true" />
          CLOSE MATCH
          <span className="sr-only">
            {" "}
            · Similar submitted progress, not accuracy.
          </span>
        </span>
      )}
      {pressure?.final && (
        <span className="game-status text-warning">
          {pressure.clutch ? "CLUTCH QUESTION" : "FINAL QUESTION"}
        </span>
      )}
    </div>
  );
}
