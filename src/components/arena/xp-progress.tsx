import { levelProgress } from "@/features/progression/rules";
import { Progress } from "@/components/ui/progress";

export function XPProgress({
  totalXp,
  compact = false,
}: {
  totalXp: number;
  compact?: boolean;
}) {
  const { level, earned, required, remaining } = levelProgress(totalXp);
  const percent = (earned / required) * 100;
  return (
    <div className="min-w-0">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <span className="arena-label text-warning">LEVEL {level}</span>
        <span className="text-xs tabular-nums text-muted">
          {earned.toLocaleString("en-US")} / {required.toLocaleString("en-US")} XP to level {level + 1}
        </span>
      </div>
      <Progress
        value={percent}
        aria-label={`Level ${level} progress`}
        className={`${compact ? "h-1.5" : "h-2"} bg-warning/15 [&>[data-slot=progress-indicator]]:bg-warning`}
      />
      <p className="mt-2 text-[11px] text-muted">
        {totalXp.toLocaleString("en-US")} total XP · {remaining.toLocaleString("en-US")} XP remaining
      </p>
    </div>
  );
}
