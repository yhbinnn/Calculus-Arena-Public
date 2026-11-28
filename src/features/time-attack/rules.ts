export const itemTypes = [
  "blackout",
  "shuffle",
  "shield",
  "double_points",
  "fifty_fifty",
] as const;
export type ObtainableItem = (typeof itemTypes)[number];
/** Retired kinds remain readable in historical snapshots and events only. */
export type ItemType = ObtainableItem | "reflect" | "freeze";
export const rankedBattleSettings = {
  mode: "items",
  durationSeconds: 210,
  durationLabel: "3 min 30 sec",
} as const;
export const timeAttackRules = {
  points_correct: 100,
  charge_correct: 40,
  charge_incorrect: 10,
  charge_threshold: 100,
  max_charge: 200,
  inventory_capacity: 2,
  countdown_seconds: 3,
  blackout_seconds: 5.5,
  shield_seconds: 20,
  shuffle_seconds: 0.75,
  immunity_seconds: 8,
  disconnect_seconds: 45,
  room_ttl_seconds: 120,
  minimum_answer_ms: 600,
  xp_minimum_attempts: 5,
  weights: {
    blackout: 15,
    shuffle: 15,
    shield: 25,
    double_points: 15,
    fifty_fifty: 15,
  },
} as const;
export const itemLabels: Record<ItemType, string> = {
  blackout: "BLACKOUT",
  shuffle: "SHUFFLE",
  shield: "SHIELD",
  reflect: "REFLECT (RETIRED)",
  freeze: "FREEZE (RETIRED)",
  double_points: "DOUBLE POINTS",
  fifty_fifty: "50/50",
};
export function accuracy(correct: number, attempted: number) {
  return attempted ? Math.round((correct / attempted) * 100) : 0;
}
export function pickWeightedItem(
  draw: number,
  weights: Record<ObtainableItem, number> = timeAttackRules.weights,
): ObtainableItem {
  if (
    !(draw >= 0 && draw < 1) ||
    itemTypes.some((t) => !Number.isFinite(weights[t]) || weights[t] < 0)
  )
    throw new Error("Invalid random draw/weights.");
  const total = itemTypes.reduce((sum, t) => sum + weights[t], 0);
  if (!total) throw new Error("Empty item distribution.");
  let remaining = draw * total;
  for (const item of itemTypes) {
    remaining -= weights[item];
    if (remaining < 0) return item;
  }
  return "fifty_fifty";
}
