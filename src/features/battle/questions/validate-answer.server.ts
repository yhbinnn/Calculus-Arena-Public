import "server-only";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { battleQuestions } from "./catalog";
import {
  assertAnswerKeyConfigured,
  getBattleAnswerKey,
} from "./answer-key.server";
import { normalizeAnswer } from "./normalize";
export async function assertQuestionsReady() {
  assertAnswerKeyConfigured();
  await Promise.all(
    battleQuestions.map((q) =>
      access(join(process.cwd(), "public", q.imageSrc)),
    ),
  );
}
export function gradeAnswer(questionId: string, submitted: unknown) {
  const key = getBattleAnswerKey();
  assertAnswerKeyConfigured(key);
  const question = battleQuestions.find((q) => q.id === questionId);
  if (!question) throw new Error("Unknown question.");
  const answer = normalizeAnswer(question.type, submitted);
  if (answer === null) throw new Error("Invalid answer.");
  return {
    answer,
    correct:
      answer === normalizeAnswer(question.type, key[question.id]),
  };
}
