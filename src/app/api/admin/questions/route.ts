import { assertAssetsReady } from "@/features/question-bank/assets.server";
import { requireQuestionAdmin } from "@/features/question-bank/admin.server";
import {
  contentKey,
  isObject,
  parseBankImport,
} from "@/features/question-bank/schema";
import { getSiteOrigin } from "@/features/auth/origin";
import { BattleError } from "@/features/battle/request";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
export async function GET() {
  try {
    const { supabase } = await requireQuestionAdmin();
    const { data, error } = await supabase.rpc("question_bank_list");
    if (error)
      throw new BattleError(
        "Question bank unavailable. Check the migration.",
        503,
      );
    return Response.json({ questions: data }, { headers });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(request: Request) {
  try {
    const context = await requireQuestionAdmin();
    const origin = getSiteOrigin();
    if (!origin || request.headers.get("origin") !== origin)
      throw new BattleError("Request not allowed.", 403);
    // Bound the actual stream as well as Content-Length; do not buffer unbounded uploads.
    const reader = request.body?.getReader();
    if (!reader) throw new BattleError("JSON body required.", 400);
    const chunks: Uint8Array[] = [];
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > 2_000_000) {
        await reader.cancel();
        throw new BattleError("File limit is 2 MB.", 413);
      }
      chunks.push(value);
    }
    let body: unknown;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      throw new BattleError("Malformed JSON.", 400);
    }
    if (!isObject(body)) throw new BattleError("Invalid command.", 400);
    if (body.action === "preview" || body.action === "import") {
      let bank;
      try {
        bank = parseBankImport(body.bank);
        await assertAssetsReady(bank.questions);
      } catch (e) {
        throw new BattleError(
          e instanceof Error ? e.message : "Invalid bank.",
          400,
        );
      }
      const { data: existing, error } =
        await context.supabase.rpc("question_bank_list");
      if (error || !existing)
        throw new BattleError(
          "Question bank unavailable. Check the migration.",
          503,
        );
      const ids = new Set(existing.map((q) => q.question_id)),
        content = new Set(existing.map(contentKey));
      for (const q of bank.questions)
        if (ids.has(q.question_id) || content.has(contentKey(q)))
          throw new BattleError(
            `${q.question_id}: existing ID or duplicate question content. Nothing imported.`,
            409,
          );
      if (body.action === "preview")
        return Response.json({ questions: bank.questions }, { headers });
      const result = await context.supabase.rpc("question_bank_import", {
        p_questions: bank.questions,
      });
      if (result.error)
        throw new BattleError(
          "Import rejected (invalid or concurrent duplicate). Nothing imported.",
          409,
        );
      return Response.json({ imported: result.data }, { headers });
    }
    if (
      body.action === "transition" &&
      typeof body.question_id === "string" &&
      ["validate", "publish", "archive", "reject"].includes(
        String(body.transition),
      ) &&
      Number.isInteger(body.revision)
    ) {
      // Re-validate the stored source before approval; filenames and browser preview are not trusted.
      const { data, error } = await context.supabase.rpc("question_bank_list");
      const question = data?.find((q) => q.question_id === body.question_id);
      if (error || !question)
        throw new BattleError("Question unavailable.", 404);
      if (["validate", "publish"].includes(String(body.transition))) {
        try {
          const bank = parseBankImport({
            schema_version: question.schema_version,
            questions: [question].map(({ revision: _revision, ...q }) => {
              void _revision;
              return q;
            }),
          });
          await assertAssetsReady(bank.questions);
        } catch (e) {
          throw new BattleError(
            `Validation failed: ${e instanceof Error ? e.message : "invalid source"}`,
            400,
          );
        }
      }
      const result = await context.supabase.rpc("question_bank_transition", {
        p_id: body.question_id,
        p_action: String(body.transition),
        p_revision: Number(body.revision),
      });
      if (result.error)
        throw new BattleError(
          "Transition rejected. Refresh and check the question status.",
          409,
        );
      return Response.json({ success: true }, { headers });
    }
    throw new BattleError("Invalid command.", 400);
  } catch (e) {
    return failure(e);
  }
}
function failure(e: unknown) {
  return Response.json(
    {
      error:
        e instanceof BattleError
          ? e.message
          : "Question bank temporarily unavailable.",
    },
    { status: e instanceof BattleError ? e.status : 503, headers },
  );
}
