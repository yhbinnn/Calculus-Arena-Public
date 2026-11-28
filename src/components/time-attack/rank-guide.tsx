"use client";

import { BookOpen } from "lucide-react";
import { RankBadge } from "@/components/seasons/rank-badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { formatRp, placementMatchesRequired } from "@/features/seasons/rules";
import { rankTiers } from "@/features/seasons/tiers";

// The monthly rollover seeds new seasons at this Elo. The current season can
// retain its own starting policy and existing player ratings.
const newSeasonStartingElo = 1000;
const rpNumber = new Intl.NumberFormat("en-US");

export function RankGuide() {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" size="sm" className="ml-auto min-h-9">
          <BookOpen aria-hidden="true" />
          Rank Guide
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[calc(100dvh-2rem)] gap-4 overflow-y-auto p-4 sm:p-6 [&>[data-slot=dialog-close]]:top-2 [&>[data-slot=dialog-close]]:right-2 [&>[data-slot=dialog-close]]:grid [&>[data-slot=dialog-close]]:size-11 [&>[data-slot=dialog-close]]:place-items-center">
        <DialogHeader className="pr-10 text-left">
          <DialogTitle className="text-xl">Rank Guide</DialogTitle>
          <DialogDescription>
            Your Season RP determines your tier once you finish placements.
          </DialogDescription>
        </DialogHeader>

        <ul aria-label="Rank tiers and RP thresholds" className="divide-y divide-border rounded-lg border border-border bg-muted/25">
          <li className="flex items-center justify-between gap-3 px-3 py-2">
            <RankBadge />
            <span className="text-right text-xs text-muted-foreground">Before placements</span>
          </li>
          {rankTiers.map((tier, index) => {
            const next = rankTiers[index + 1];
            const minimum = rpNumber.format(tier.minimumRp);
            const range = next ? `${minimum}–${rpNumber.format(next.minimumRp - 1)}` : `${minimum}+`;
            return (
              <li key={tier.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <RankBadge tier={tier} />
                <span className="text-right text-xs font-medium tabular-nums">{range} RP</span>
              </li>
            );
          })}
        </ul>

        <dl className="space-y-2.5 text-xs leading-relaxed text-muted-foreground">
          <div>
            <dt className="font-semibold text-foreground">Placements</dt>
            <dd>Complete {placementMatchesRequired} counted ranked matches each season to reveal your tier.</dd>
          </div>
          <div>
            <dt className="font-semibold text-foreground">Monthly reset</dt>
            <dd>RP resets to {formatRp(newSeasonStartingElo)} when a new monthly season starts. Ratings already earned in the current season are preserved until it ends.</dd>
          </div>
          <div>
            <dt className="font-semibold text-foreground">Elo-based RP</dt>
            <dd>Counted results adjust RP based on the outcome and your opponent’s rating. Beating a higher-rated opponent earns more, and losing to a lower-rated opponent costs more.</dd>
          </div>
        </dl>
      </DialogContent>
    </Dialog>
  );
}
