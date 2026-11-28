"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/features/auth/session";
import { validateNickname, validateRealName } from "./validation";
import { isAchievementId, titleName } from "@/features/progression/rules";

export type ProfileFormState = { error: string | null; success: boolean };

export async function completeOnboarding(
  _previous: ProfileFormState,
  form: FormData,
): Promise<ProfileFormState> {
  const context = await getSessionContext();
  if (context.status !== "ready")
    return {
      error: "Your account is unavailable. Sign in again and retry.",
      success: false,
    };
  if (context.profile.onboarding_completed) redirect("/dashboard");
  const realName = validateRealName(form.get("real_name"));
  const nickname = validateNickname(form.get("nickname"));
  if (realName.value === undefined || nickname.value === undefined)
    return {
      error: realName.error ?? nickname.error ?? "Check your details.",
      success: false,
    };
  try {
    const { error } = await context.supabase.rpc("complete_onboarding", {
      p_real_name: realName.value,
      p_nickname: nickname.value,
    });
    if (error)
      return {
        error: "Your profile couldn’t be saved. Please try again.",
        success: false,
      };
  } catch {
    return {
      error:
        "Your profile couldn’t be saved. Check your connection and try again.",
      success: false,
    };
  }
  revalidatePath("/dashboard");
  revalidatePath("/profile");
  redirect("/dashboard");
}

export async function updateNickname(
  _previous: ProfileFormState,
  form: FormData,
): Promise<ProfileFormState> {
  const context = await getSessionContext();
  if (context.status !== "ready" || !context.profile.onboarding_completed)
    return {
      error:
        "Please sign in and finish onboarding before editing your profile.",
      success: false,
    };
  const nickname = validateNickname(form.get("nickname"));
  if (nickname.value === undefined)
    return { error: nickname.error, success: false };
  try {
    const { error } = await context.supabase.rpc("update_nickname", {
      p_nickname: nickname.value,
    });
    if (error)
      return {
        error: "Your nickname couldn’t be saved. Please try again.",
        success: false,
      };
  } catch {
    return {
      error:
        "Your nickname couldn’t be saved. Check your connection and try again.",
      success: false,
    };
  }
  revalidatePath("/profile");
  revalidatePath("/dashboard");
  return { error: null, success: true };
}

export async function equipTitle(
  _previous: ProfileFormState,
  form: FormData,
): Promise<ProfileFormState> {
  const context = await getSessionContext();
  if (context.status !== "ready" || !context.profile.onboarding_completed)
    return {
      error: "Sign in and complete your profile first.",
      success: false,
    };
  const title = form.get("title_id");
  if (title !== "none" && (!isAchievementId(title) || !titleName(title)))
    return { error: "Choose an unlocked title.", success: false };
  try {
    const { error } = await context.supabase.rpc("equip_profile_title", {
      p_title_id: title === "none" ? null : title,
    });
    if (error)
      return {
        error: "This title is locked or could not be saved. Please retry.",
        success: false,
      };
  } catch {
    return {
      error: "Could not save your title. Check your connection and retry.",
      success: false,
    };
  }
  revalidatePath("/profile");
  revalidatePath(`/profile/${context.profile.id}`);
  revalidatePath("/battle");
  revalidatePath("/leaderboard");
  return { error: null, success: true };
}
