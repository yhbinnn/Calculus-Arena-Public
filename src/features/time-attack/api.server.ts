import { seasonSummary } from "@/features/seasons/types";
import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";
import type { Database } from "@/lib/supabase/database.types";
import { getSessionContext } from "@/features/auth/session";
import { getSiteOrigin } from "@/features/auth/origin";
import { isBattleValidationAccount } from "@/features/battle/access.server";
import { BattleError, isUuid, readBattleBody } from "@/features/battle/request";
import { validateTimeCommand } from "./request";
const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };
export async function handleTimeAttack(request: Request) {
  const started = performance.now();
  try {
    if (
      request.method === "POST" &&
      (!getSiteOrigin() || request.headers.get("origin") !== getSiteOrigin())
    )
      throw new BattleError("Request not allowed.", 403);
    const context = await getSessionContext();
    if (context.status !== "ready")
      throw new BattleError(
        "Sign in with your Google account.",
        context.status === "unavailable" ? 503 : 401,
      );
    if (
      !context.profile.onboarding_completed ||
      !isBattleValidationAccount(context.profile.email)
    )
      throw new BattleError("Complete your profile with a verified Google account before entering Battle.", 403);
    const authorized = performance.now();
    let action: string = "restore",
      payload: Record<string, unknown> = {};
    if (request.method === "POST") {
      const command = validateTimeCommand(await readBattleBody(request));
      const { action: nextAction, ...body } = command;
      action = nextAction;
      payload = body;
    } else {
      const query = new URL(request.url).searchParams;
      if (query.get("history") === "1") action = "history";
      const id = query.get("matchId");
      if (id !== null) {
        if (!isUuid(id)) throw new BattleError("Invalid match ID.");
        payload = { match_id: id };
      }
    }
    const config = getPublicSupabaseConfig(),
      key = process.env.SUPABASE_SECRET_KEY;
    if (!config || !key?.startsWith("sb_secret_") || key.includes("replace_me"))
      throw new BattleError("Battle server configuration is incomplete.", 503);
    // Never exported. This single fixed RPC performs all authoritative validation.
    const server = createClient<Database>(config.url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
    if (action === "rematch" && payload.decision !== "decline") {
      const { data: peers, error: peerError } = await context.supabase
        .from("arena_time_players")
        .select("user_id")
        .eq("match_id", String(payload.match_id));
      const peerId = peers?.find(
        (p) => p.user_id !== context.profile.id,
      )?.user_id;
      if (
        peerError ||
        !peerId ||
        !peers?.some((p) => p.user_id === context.profile.id)
      )
        throw new BattleError("Rematch participants unavailable.", 403);
      // Server-only identity lookup. Never return an opponent's email to the browser.
      const { data: peer, error: profileError } = await server
        .from("profiles")
        .select("email")
        .eq("id", peerId)
        .single();
      if (profileError || !peer || !isBattleValidationAccount(peer.email))
        throw new BattleError(
          "This opponent is unavailable for rematches.",
          403,
        );
    }
    const rpcStarted = performance.now();
    const { data, error } = await server.rpc("arena_time_request", {
      p_user_id: context.profile.id,
      p_action: action,
      p_payload: payload,
    });
    if (error) {
      if (error.code === "P0203")
        throw new BattleError("Ranked matchmaking is closed outside the scheduled season window.", 409);
      if (error.code === "P0202")
        throw new BattleError("This ranked unit is Coming Soon.", 409);
      if (error.code === "P0201")
        throw new BattleError(
          "Not enough validated, published questions in this unit selection (minimum 4). Choose another pool or try again later.",
          409,
        );
      if (error.code === "42501")
        throw new BattleError("You cannot access this match or item.", 403);
      if (action === "item" && error.code === "P0001" &&
          error.message === "Opponent is protected; item not consumed")
        throw new BattleError("Attack blocked by immunity. Your item was not consumed.", 409);
      if (["P0001", "23505"].includes(error.code))
        throw new BattleError(
          "Action unavailable or already accepted. Restore your match; protected targets and locked answers do not consume another item or score.",
          409,
        );
      if (["22023", "22P02"].includes(error.code))
        throw new BattleError(
          "Invalid question, choice or match settings.",
          400,
        );
      throw new BattleError(
        "Time Attack is temporarily unavailable. Please retry shortly.",
        503,
      );
    }
    if (!data) throw new BattleError("Match snapshot unavailable.", 503);
    // Final results refresh the same authoritative board used by Leaderboard.
    // Active answers/items never pay for this extra query; RP is never inferred
    // from client scores or a previous server-rendered lobby prop.
    let responseData = data;
    if ("match" in data && data.match?.finalized_at) {
      const { data: board, error: boardError } = await context.supabase.rpc(
        "ranked_board",
        {},
      );
      if (board && !boardError)
        responseData = {
          ...data,
          season: seasonSummary(board),
        };
    }
    // The fixed membership-checked RPC includes only the same public identity
    // fields as get_school_profile. Avoid two extra network round trips per answer.
    return Response.json(responseData, {
      status: "rejection" in data && data.rejection ? 409 : 200,
      headers: {
        ...headers,
        "Server-Timing": `auth;dur=${(authorized - started).toFixed(1)}, rpc;dur=${(performance.now() - rpcStarted).toFixed(1)}, total;dur=${(performance.now() - started).toFixed(1)}`,
      },
    });
  } catch (error) {
    const known = error instanceof BattleError;
    return Response.json(
      {
        error: known
          ? error.message
          : "Time Attack could not be restored. Please retry.",
      },
      { status: known ? error.status : 503, headers },
    );
  }
}
