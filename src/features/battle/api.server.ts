import { seasonSummary } from "@/features/seasons/types";
import "server-only";
import { NextResponse } from "next/server";
import { getSessionContext } from "@/features/auth/session";
import { getSiteOrigin } from "@/features/auth/origin";
import { BattleError, isUuid, type BattleAction } from "./request";
import { snapshot } from "./service.server";
import type { BattleSnapshot } from "./types";
import { isBattleValidationAccount } from "./access.server";
const headers = { "Cache-Control": "private, no-store" };
export async function handleBattle(request: Request, action: BattleAction) {
  try {
    if (action !== "restore") {
      const origin = getSiteOrigin();
      if (!origin || request.headers.get("origin") !== origin)
        throw new BattleError("This Battle request is not allowed.", 403);
    }
    const context = await getSessionContext();
    if (context.status !== "ready")
      throw new BattleError(
        context.status === "unavailable"
          ? "Sign-in is temporarily unavailable. Please retry."
          : "Your session expired. Sign in again with your Google account.",
        context.status === "unavailable" ? 503 : 401,
      );
    if (!isBattleValidationAccount(context.profile.email))
      throw new BattleError("Complete your profile with a verified Google account before entering Battle.", 403);
    if (!context.profile.onboarding_completed)
      throw new BattleError(
        "Complete your profile before entering Battle.",
        403,
      );
    if (
      action === "restore" &&
      new URL(request.url).searchParams.get("history") === "1"
    ) {
      const history = await context.supabase
        .from("battle_matches")
        .select("id,completed_at,result")
        .eq("status", "completed")
        .order("completed_at", { ascending: false })
        .limit(5);
      if (history.error)
        throw new BattleError(
          "Could not load Battle history. Please retry.",
          503,
        );
      const opponents = await Promise.all(
        history.data.map(async (entry) => {
          const peerId = entry.result?.players.find(
            (p) => p.user_id !== context.profile.id,
          )?.user_id;
          if (!peerId) return null;
          const peer = await context.supabase
            .rpc("get_school_profile", { p_id: peerId })
            .single();
          return peer.error || !peer.data
            ? null
            : {
                id: peer.data.id,
                nickname: peer.data.nickname ?? "Student",
                hasPhoto: !!peer.data.profile_image_path,
                matchId: entry.id,
              };
        }),
      );
      return NextResponse.json(
        { history: history.data, opponents: opponents.filter(Boolean) },
        { headers },
      );
    }
    // Classic is an archive only. Neither old clients nor bookmarked endpoints
    // may create, submit to, or rematch this retired competitive engine.
    if (action !== "restore")
      throw new BattleError(
        "This battle format has retired. Open Play for Normal Battle or Item Battle.",
        410,
      );
    let matchId: string | undefined;
    if (action === "restore") {
      const query = new URL(request.url).searchParams;
      const requested = query.get("matchId");
      if (requested !== null && !isUuid(requested))
        throw new BattleError("Invalid match ID.");
      matchId = requested ?? undefined;
    }
    // Retain membership-checked historical snapshots; no legacy mutation is reachable.
    const raw = await snapshot(context.profile.id, matchId);
    // Reuse the existing narrow school-profile RPC, using the student's own session.
    const players = await Promise.all(
      raw.players.map(async (p) => {
        const [peer, progression] = await Promise.all([
          context.supabase
            .rpc("get_school_profile", { p_id: p.user_id })
            .single(),
          context.supabase.rpc("get_player_progression", { p_id: p.user_id }),
        ]);
        if (peer.error || !peer.data)
          throw new BattleError(
            "Could not load the match participant. Please retry.",
            503,
          );
        if (progression.error || !progression.data)
          throw new BattleError(
            "Could not load player progression. Please retry.",
            503,
          );
        return {
          ...p,
          participant: {
            id: peer.data.id,
            nickname: peer.data.nickname ?? "Student",
            rating: peer.data.rating,
            hasPhoto: !!peer.data.profile_image_path,
            kind: "student" as const,
            titleId: progression.data.equipped_title_id,
          },
        };
      }),
    );
    const refreshedSeason = await context.supabase.rpc("ranked_board", {});
    if (refreshedSeason.error || !refreshedSeason.data)
      throw new BattleError(
        "Could not restore your season standings. Please retry.",
        503,
      );
    const payload: BattleSnapshot = {
      ...raw,
      players,
      season: seasonSummary(refreshedSeason.data),
    };
    return NextResponse.json(payload, { headers });
  } catch (error) {
    const known = error instanceof BattleError;
    return NextResponse.json(
      {
        error: known
          ? error.message
          : "Battle connection failed. Please retry.",
      },
      { status: known ? error.status : 503, headers },
    );
  }
}
