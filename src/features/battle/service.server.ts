import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";
import type { Database } from "@/lib/supabase/database.types";
import { BattleError } from "./request";
import { isBattleValidationAccount } from "./access.server";

// Never export this privileged client. Only fixed, reviewed Battle RPCs are reachable.
function client() {
  const config = getPublicSupabaseConfig();
  const key = process.env.SUPABASE_SECRET_KEY;
  if (!config || !key?.startsWith("sb_secret_") || key.includes("replace_me"))
    throw new BattleError(
      "Battle server configuration is incomplete. Contact the administrator.",
      503,
    );
  return createClient<Database>(config.url, key, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
}
function check(error: { code: string; message: string } | null): void {
  if (!error) return;
  if (error.code === "42501")
    throw new BattleError("You do not have access to this Battle.", 403);
  if (error.code === "P0001" || error.code === "23505")
    throw new BattleError(
      "This question is already locked or the match is not ready. Refresh to restore your progress.",
      409,
    );
  throw new BattleError(
    "Battle is temporarily unavailable. Please retry; contact the administrator if setup is incomplete.",
    503,
  );
}
export async function matchmake(userId: string) {
  const { data, error } = await client().rpc("battle_matchmake", {
    p_user_id: userId,
  });
  check(error);
  if (!data) throw new BattleError("Matchmaking failed. Please retry.", 503);
  return data;
}
export async function cancelQueue(userId: string, matchId: string) {
  const { error } = await client().rpc("battle_cancel_queue", {
    p_user_id: userId,
    p_match_id: matchId,
  });
  check(error);
}
export async function submitAnswer(
  userId: string,
  matchId: string,
  questionId: string,
  answer: string,
  correct: boolean,
) {
  const { error } = await client().rpc("battle_submit_answer", {
    p_user_id: userId,
    p_match_id: matchId,
    p_question_id: questionId,
    p_submitted_answer: answer,
    p_is_correct: correct,
  });
  check(error);
}
export async function snapshot(userId: string, matchId?: string) {
  const { data, error } = await client().rpc("battle_snapshot", {
    p_user_id: userId,
    ...(matchId ? { p_match_id: matchId } : {}),
  });
  check(error);
  if (!data)
    throw new BattleError("Could not restore your match. Please retry.", 503);
  return data;
}

export async function rematch(
  userId: string,
  matchId: string,
  decision: "request" | "accept" | "decline",
) {
  const server = client();
  // Server-only lookup: both real participants must retain valid profiles.
  const source = await snapshot(userId, matchId);
  const peer = source.players.find((p) => p.user_id !== userId);
  if (!peer || source.match?.status !== "completed")
    throw new BattleError("Rematch requires a completed Battle.", 409);
  const profile = await server
    .from("profiles")
    .select("email")
    .eq("id", peer.user_id)
    .single();
  if (
    profile.error ||
    !profile.data ||
    !isBattleValidationAccount(profile.data.email)
  )
    throw new BattleError(
      "This opponent is unavailable for rematches.",
      403,
    );
  const { data, error } = await server.rpc("battle_rematch", {
    p_user_id: userId,
    p_match_id: matchId,
    p_action: decision,
  });
  if (error?.code === "P0001")
    throw new BattleError(
      "Rematch is unavailable. Both players must finish or cancel any current Battle first.",
      409,
    );
  check(error);
  if (!data)
    throw new BattleError("Could not update the rematch request.", 503);
  return data;
}
