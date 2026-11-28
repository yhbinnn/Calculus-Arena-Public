"use server";
import { revalidatePath } from "next/cache";
import { getSessionContext } from "@/features/auth/session";
import { isSeasonId, validateSeasonDates } from "./rules";
import { isUuid } from "@/features/battle/request";
export type SeasonActionState = { error: string | null; success: boolean };
export async function reviewSeason(
  _previous: SeasonActionState,
  form: FormData,
): Promise<SeasonActionState> {
  const context = await getSessionContext();
  if (
    context.status !== "ready" ||
    context.profile.role !== "admin" ||
    !context.profile.onboarding_completed
  )
    return {
      error: "Authorized teacher/admin session required.",
      success: false,
    };
  const kind = form.get("kind"),
    reason = form.get("reason");
  if (
    typeof reason !== "string" ||
    reason.trim().length < 5 ||
    reason.trim().length > 500
  )
    return {
      error: "Provide a 5–500 character review reason.",
      success: false,
    };
  const season = form.get("season"),
    user = form.get("user_id");
  try {
    let result;
    if (kind === "schedule") {
      if (season !== null && !isSeasonId(season))
        return { error: "Invalid season.", success: false };
      const dates = validateSeasonDates(form.get("starts_at"), form.get("ends_at"), Date.now());
      if ("error" in dates) return { error: dates.error, success: false };
      result = await context.supabase.rpc("ranked_schedule_official", {
        p_season: season,
        p_start: dates.start,
        p_end: dates.end,
        p_reason: reason.trim(),
      });
      if (result.error?.code === "P0001" && result.error.message === "Choose a future start and a later end.") {
        return { error: "The database clock has reached the selected start. Choose a later KST start.", success: false };
      }
    } else if (kind === "configure") {
      const top = String(form.get("top_places") ?? ""),
        matches = String(form.get("minimum_matches") ?? ""),
        opponents = String(form.get("minimum_opponents") ?? "");
      if (
        !/^\d{1,2}$/.test(top) ||
        !/^\d{1,4}$/.test(matches) ||
        !/^\d{1,3}$/.test(opponents)
      )
        return { error: "Use whole-number policy thresholds.", success: false };
      result = await context.supabase.rpc("ranked_configure", {
        p_top: Number(top),
        p_min_matches: Number(matches),
        p_min_opponents: Number(opponents),
        p_approved: form.get("approved") === "on",
        p_reason: reason.trim(),
      });
    } else {
      if (!isSeasonId(season))
        return { error: "Invalid season.", success: false };
      if (kind === "policy")
        result = await context.supabase.rpc("ranked_approve_policy", {
          p_season: season,
          p_approved: form.get("approved") === "on",
          p_reason: reason.trim(),
        });
      else if (kind === "official")
        result = await context.supabase.rpc("ranked_declare_official", {
          p_season: season,
          p_reason: reason.trim(),
        });
      else if (kind === "season_awards")
        result = await context.supabase.rpc("ranked_confirm_season_awards", {
          p_season: season,
          p_reason: reason.trim(),
        });
      else {
        if (!isUuid(user)) return { error: "Invalid player.", success: false };
        if (kind === "integrity")
          result = await context.supabase.rpc("ranked_integrity_review", {
            p_season: season,
            p_user: user,
            p_confirmed: form.get("confirmed") === "on",
            p_reason: reason.trim(),
          });
        else if (
          kind === "review" &&
          (form.get("decision") === "approved" ||
            form.get("decision") === "rejected")
        )
          result = await context.supabase.rpc("ranked_review", {
            p_season: season,
            p_user: user,
            p_decision: String(form.get("decision")),
            p_reason: reason.trim(),
          });
        else return { error: "Invalid review action.", success: false };
      }
    }
    if (result.error && (kind === "schedule" || kind === "official" || kind === "season_awards")) {
      return {
        error: result.error.code === "P0001" || result.error.code === "42501"
          ? result.error.message
          : "Official season action could not be saved.",
        success: false,
      };
    }
    if (result.error)
      return {
        error:
          result.error.code === "P0001"
            ? "Finalized standings, approved criteria and valid eligibility are required. Revoke existing approvals before withdrawing criteria."
            : "Review could not be saved. Check thresholds and your school authorization.",
        success: false,
      };
  } catch {
    return {
      error: "Review unavailable. Verify local migration and connection.",
      success: false,
    };
  }
  revalidatePath("/admin/seasons");
  if (kind === "season_awards") {
    revalidatePath("/profile");
    revalidatePath("/profile/[id]", "page");
  }
  revalidatePath("/leaderboard");
  revalidatePath("/battle");
  return { error: null, success: true };
}
