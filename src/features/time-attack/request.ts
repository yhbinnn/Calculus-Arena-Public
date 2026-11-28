import { BattleError, isUuid } from "@/features/battle/request";
import { rankedBattleSettings } from "./rules";
import type { TimeCommand } from "./types";
import { isRankedUnitScope, isUnitScope } from "./unit-scope";
export function validateTimeCommand(value: unknown): TimeCommand {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new BattleError("Invalid Time Attack command.");
  const b = value as Record<string, unknown>;
  const fields =
    b.action === "rematch"
      ? ["action", "match_id", "decision"]
      : b.action === "matchmake"
        ? [
            "action", "mode", "duration_seconds",
            ...(Object.hasOwn(b, "unit_scope") ? ["unit_scope"] : []),
          ]
        : b.action === "answer"
          ? ["action", "match_id", "instance_id", "choice_id"]
          : b.action === "item"
            ? ["action", "match_id", "item_id"]
            : ["action", "match_id"];
  if (
    Object.keys(b).length !== fields.length ||
    fields.some((k) => !Object.hasOwn(b, k))
  )
    throw new BattleError("Unexpected Time Attack fields.");
  if (b.action === "matchmake") {
    if (
      b.mode !== rankedBattleSettings.mode ||
      b.duration_seconds !== rankedBattleSettings.durationSeconds ||
      (Object.hasOwn(b, "unit_scope") && !isUnitScope(b.unit_scope))
    )
      throw new BattleError("Ranked battles require Item Battle, 210 seconds and a valid unit selection.");
    if (Object.hasOwn(b, "unit_scope") && !isRankedUnitScope(b.unit_scope))
      throw new BattleError("This ranked unit is Coming Soon.", 409);
  } else {
    if (!isUuid(b.match_id)) throw new BattleError("Invalid match ID.");
    if (b.action === "rematch") {
      if (!["request", "accept", "decline"].includes(String(b.decision)))
        throw new BattleError("Invalid rematch decision.");
    } else if (b.action === "answer") {
      if (!isUuid(b.instance_id) || !isUuid(b.choice_id))
        throw new BattleError("Invalid question or choice.");
    } else if (b.action === "item") {
      if (!isUuid(b.item_id)) throw new BattleError("Invalid item.");
    } else if (!["ready", "cancel", "leave"].includes(String(b.action)))
      throw new BattleError("Unknown Time Attack command.");
  }
  return b as TimeCommand;
}
