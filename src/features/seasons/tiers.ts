import { displayRp, placementMatchesRequired } from "./rules";

/** Minimums use displayed seasonal RP. Tier order also defines promotion direction. */
export const rankTierById = {
  bronze: { id: "bronze", name: "Bronze", minimumRp: 0 },
  silver: { id: "silver", name: "Silver", minimumRp: 9700 },
  gold: { id: "gold", name: "Gold", minimumRp: 10000 },
  platinum: { id: "platinum", name: "Platinum", minimumRp: 10300 },
  diamond: { id: "diamond", name: "Diamond", minimumRp: 10650 },
  master: { id: "master", name: "Master", minimumRp: 11000 },
} as const;

export const rankTiers = Object.values(rankTierById);

export type RankTier = (typeof rankTiers)[number];

export function tierAtRp(rp: number) {
  return rankTiers.findLast(tier => rp >= tier.minimumRp) ?? rankTierById.bronze;
}

export function placedTier(elo: number | undefined, countedMatches: number) {
  return elo !== undefined && countedMatches >= placementMatchesRequired
    ? tierAtRp(displayRp(elo))
    : undefined;
}

export function rankProgress(elo: number) {
  const rp = displayRp(elo);
  const tier = tierAtRp(rp);
  const nextTier = rankTiers[rankTiers.indexOf(tier) + 1];
  return {
    tier,
    nextTier,
    remainingRp: nextTier ? nextTier.minimumRp - rp : 0,
    progress: nextTier ? (rp - tier.minimumRp) / (nextTier.minimumRp - tier.minimumRp) : 1,
  };
}

export function rankTransition(before: number, after: number, placementCompleted = false) {
  const previous = tierAtRp(displayRp(before));
  const current = tierAtRp(displayRp(after));
  if (placementCompleted) return { kind: "placement" as const, current };
  if (previous === current) return { kind: "unchanged" as const, current };
  return { kind: after > before ? "promotion" as const : "demotion" as const, previous, current };
}
