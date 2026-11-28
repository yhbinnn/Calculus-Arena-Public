import { ArenaReveal } from "@/components/motion/arena-reveal";
import { RatingDisplay } from "@/components/motion/rating-display";
import { Progress } from "@/components/ui/progress";
import { seasonLabel } from "@/features/seasons/rules";
import { rankProgress, rankTransition } from "@/features/seasons/tiers";
import { RankBadge } from "./rank-badge";

export function RankedResult({
  before,
  after,
  matchId,
  seasonId,
  placementCompleted,
}: {
  before: number;
  after: number;
  matchId: string;
  seasonId: string;
  placementCompleted: boolean;
}) {
  const change = rankTransition(before, after, placementCompleted);
  const { nextTier, remainingRp, progress } = rankProgress(after);
  const announcement = change.kind === "placement"
    ? "Placements complete · Rank revealed"
    : change.kind === "promotion"
      ? `Promoted to ${change.current.name}`
      : change.kind === "demotion"
        ? `Demoted to ${change.current.name}`
        : null;
  return (
    <ArenaReveal
      onceKey={`${matchId}:rank-result`}
      className="rounded-lg border border-line bg-background-secondary p-4 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-5">
        <div className="space-y-2">
          <p className="text-xs text-muted">{seasonLabel(seasonId)}</p>
          <RankBadge tier={change.current} large />
          {announcement && <p role="status" className="text-sm font-semibold">{announcement}</p>}
          {change.previous && (
            <p className="text-xs text-muted">Previous tier {change.previous.name}</p>
          )}
        </div>
        <RatingDisplay before={before} after={after} matchId={matchId} label="SEASON RP" seasonal />
      </div>
      <div className="mt-5 space-y-2">
        {nextTier ? (
          <>
            <p className="text-xs text-muted">
              <strong className="text-foreground">{remainingRp.toLocaleString("en-US")} RP</strong>{" "}
              to {nextTier.name}
            </p>
            <Progress aria-label={`Progress toward ${nextTier.name}`} value={progress * 100} />
          </>
        ) : (
          <p className="text-xs text-muted">Highest tier reached</p>
        )}
      </div>
    </ArenaReveal>
  );
}
