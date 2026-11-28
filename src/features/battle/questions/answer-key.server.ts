import "server-only";
import { battleQuestions } from "./catalog";
import { normalizeAnswer } from "./normalize";

export function getBattleAnswerKey(): Readonly<Record<string, string>> {
  let key: unknown;
  try {
    key = JSON.parse(process.env.CLASSIC_BATTLE_ANSWER_KEY_JSON ?? "");
  } catch {
    throw new Error("Battle answer key is not configured.");
  }
  if (!key || typeof key !== "object" || Array.isArray(key)) {
    throw new Error("Battle answer key is not configured.");
  }
  const entries = Object.entries(key);
  if (entries.some(([, value]) => typeof value !== "string")) {
    throw new Error("Battle answer key is not configured.");
  }
  return Object.fromEntries(entries);
}

export function assertAnswerKeyConfigured(key = getBattleAnswerKey()): void {
  for (const question of battleQuestions) {
    const value = key[question.id];
    if (
      !value ||
      value === "TODO" ||
      normalizeAnswer(question.type, value) === null
    )
      throw new Error(
        "Battle answer key is not configured. Ask the administrator to finish setup.",
      );
  }
}
