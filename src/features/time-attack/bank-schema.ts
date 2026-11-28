/** Runtime schema for trusted import tooling. Never import the private JSON from a client module. */
export const answerKeys = ["A", "B", "C", "D"] as const;
export type AnswerKey = (typeof answerKeys)[number];
export type BankQuestion = {
  id: string;
  unit: number;
  topic: string;
  difficulty: number;
  target_seconds: number;
  question: string;
  choices: Record<AnswerKey, string>;
  correct_answer: AnswerKey;
  explanation: string;
};
export type QuestionBank = {
  version: string;
  questions: BankQuestion[];
};
const object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const validText = (v: unknown): v is string =>
  typeof v === "string" && v.trim().length > 0 && v.length <= 2000;
export function parseQuestionBank(value: unknown): QuestionBank {
  if (
    !object(value) ||
    !validText(value.version) ||
    !Array.isArray(value.questions) ||
    value.questions.length === 0
  )
    throw new Error(
      "Question bank requires a version and nonempty questions array.",
    );
  const ids = new Set<string>();
  const questions = value.questions.map((q, index): BankQuestion => {
    if (
      !object(q) ||
      !validText(q.id) ||
      !/^[A-Z0-9-]{1,80}$/.test(q.id) ||
      ids.has(q.id)
    )
      throw new Error(`Invalid/duplicate question ID at ${index}.`);
    ids.add(q.id);
    for (const key of ["unit", "difficulty", "target_seconds"])
      if (
        !Number.isSafeInteger(q[key]) ||
        Number(q[key]) < 1 ||
        Number(q[key]) >
          (key === "target_seconds" ? 300 : key === "difficulty" ? 5 : 100)
      )
        throw new Error(`${q.id}: invalid ${key}.`);
    if (
      ![q.topic, q.question, q.explanation].every(validText) ||
      !object(q.choices) ||
      Object.keys(q.choices).sort().join() !== "A,B,C,D" ||
      !answerKeys.every((k) =>
        validText((q.choices as Record<string, unknown>)[k]),
      ) ||
      !answerKeys.includes(q.correct_answer as AnswerKey)
    )
      throw new Error(
        `${q.id}: four choices, text and one valid answer key required.`,
      );
    if (
      new Set(Object.values(q.choices).map((v) => String(v).trim())).size !== 4
    )
      throw new Error(`${q.id}: duplicate choices.`);
    return q as BankQuestion;
  });
  return { version: value.version, questions };
}
