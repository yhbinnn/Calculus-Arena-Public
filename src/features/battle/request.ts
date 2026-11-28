// Small, explicit HTTP contract. Extra fields (scores, correctness, identity) are rejected.
export type BattleAction =
  | "restore"
  | "matchmake"
  | "cancel"
  | "answer"
  | "rematch";
export class BattleError extends Error {
  constructor(
    message: string,
    public status = 400,
  ) {
    super(message);
  }
}
export function isUuid(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  );
}
export function validateBattleBody(
  action: BattleAction,
  value: unknown,
): {
  matchId?: string;
  questionId?: string;
  submittedAnswer?: string | number;
  decision?: "request" | "accept" | "decline";
} {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new BattleError("Invalid Battle request.");
  const body = value as Record<string, unknown>;
  const fields =
    action === "matchmake"
      ? []
      : action === "cancel"
        ? ["matchId"]
        : action === "rematch"
          ? ["matchId", "decision"]
          : ["matchId", "questionId", "submittedAnswer"];
  if (
    Object.keys(body).length !== fields.length ||
    fields.some((k) => !Object.hasOwn(body, k))
  )
    throw new BattleError("Invalid Battle request fields.");
  if (action === "matchmake") return {};
  if (!isUuid(body.matchId)) throw new BattleError("Invalid match ID.");
  if (action === "cancel") return { matchId: body.matchId };
  if (action === "rematch") {
    if (
      body.decision !== "request" &&
      body.decision !== "accept" &&
      body.decision !== "decline"
    )
      throw new BattleError("Invalid rematch decision.");
    return { matchId: body.matchId, decision: body.decision };
  }
  if (
    typeof body.questionId !== "string" ||
    !/^battle-q[1-5]$/.test(body.questionId)
  )
    throw new BattleError("Unknown question.");
  if (
    (typeof body.submittedAnswer !== "string" &&
      typeof body.submittedAnswer !== "number") ||
    String(body.submittedAnswer).length > 64
  )
    throw new BattleError("Invalid answer.");
  return {
    matchId: body.matchId,
    questionId: body.questionId,
    submittedAnswer: body.submittedAnswer,
  };
}
export async function readBattleBody(request: Request): Promise<unknown> {
  if (
    request.headers.get("content-type")?.split(";")[0] !== "application/json" ||
    !request.body
  )
    throw new BattleError("Send a JSON Battle request.");
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.byteLength;
    if (bytes > 2048) {
      await reader.cancel();
      throw new BattleError("Battle request is too large.", 413);
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
  } catch {
    throw new BattleError("Invalid JSON request.");
  }
}
