import type { SeasonHistoryEntry } from "../seasons/types";
import { achievementDefinitions, type AchievementId } from "./catalog";
export { achievementDefinitions, type AchievementId } from "./catalog";

export function isAchievementId(value: unknown): value is AchievementId {
  return achievementDefinitions.some((definition) => definition.id === value);
}
export function titleName(id: AchievementId | null | undefined): string | null {
  return (
    achievementDefinitions.find((definition) => definition.id === id)?.title ??
    null
  );
}
export function xpForLevel(level: number): number {
  return 50 * (level - 1) * (level + 2);
}

export function deriveLevel(totalXp: number): number {
  if (!Number.isSafeInteger(totalXp) || totalXp < 0)
    throw new Error("Invalid XP.");
  const estimate = Math.floor((Math.sqrt(9 + totalXp * 2 / 25) - 1) / 2);
  // Check adjacent thresholds to correct rounding at very large XP values.
  if (xpForLevel(estimate) > totalXp) return estimate - 1;
  return xpForLevel(estimate + 1) <= totalXp ? estimate + 1 : estimate;
}

export function levelProgress(totalXp: number) {
  const level = deriveLevel(totalXp);
  const floor = xpForLevel(level);
  const nextThreshold = xpForLevel(level + 1);
  return {
    level,
    totalXp,
    nextThreshold,
    earned: totalXp - floor,
    required: nextThreshold - floor,
    remaining: nextThreshold - totalXp,
  };
}
export function completionXp(
  completed: boolean,
  won: boolean,
  correct: number,
) {
  return completed ? 50 + (won ? 25 : 0) + (correct === 5 ? 25 : 0) : 0;
}
export type UnlockedAchievement = {
  achievement_id: AchievementId;
  unlocked_at: string;
};
export type AchievementProgress = {
  value: number;
  accuracy?: number;
};
export type PlayerProgression = {
  total_xp: number;
  equipped_title_id: AchievementId | null;
  achievements: UnlockedAchievement[];
  season_history?: SeasonHistoryEntry[];
  progress?: Partial<Record<AchievementId, AchievementProgress>>;
};
export type ProgressionResult = {
  xp_earned: number;
  xp_before: number;
  total_xp: number;
  level_before: number;
  level_after: number;
  max_momentum: number;
  new_achievements: AchievementId[];
};
