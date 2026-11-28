import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";
import type { Profile } from "@/lib/supabase/database.types";

type SessionResult =
  | {
      status: "ready";
      profile: Profile;
      supabase: Awaited<ReturnType<typeof createClient>>;
    }
  | { status: "unconfigured" | "unauthenticated" | "denied" | "unavailable" };

// React's cache is per render/request; never persist user data in a shared Next.js cache.
export const getSessionContext = cache(async (): Promise<SessionResult> => {
  // Always opt account pages into request-time rendering, even before setup.
  await cookies();
  if (!getPublicSupabaseConfig()) return { status: "unconfigured" };
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();
    if (error) {
      const missingSession =
        error.name === "AuthSessionMissingError" ||
        (error.status !== undefined &&
          error.status >= 400 &&
          error.status < 500);
      return { status: missingSession ? "unauthenticated" : "unavailable" };
    }
    if (!user) return { status: "unauthenticated" };
    const approval = await supabase.rpc("is_approved_student");
    if (approval.error) return { status: "unavailable" };
    if (!approval.data) return { status: "denied" };
    const { data: profile, error: profileError } = await supabase
      .rpc("ensure_profile")
      .single();
    if (profileError || !profile?.id || profile.id !== user.id)
      return { status: "unavailable" };
    return { status: "ready", profile, supabase };
  } catch {
    return { status: "unavailable" };
  }
});

export async function requireProfile(options: { onboarding?: boolean } = {}) {
  const context = await getSessionContext();
  if (context.status === "denied") redirect("/auth/error");
  if (context.status !== "ready")
    redirect(
      context.status === "unavailable" ? "/login?error=unavailable" : "/login",
    );
  if (!context.profile.onboarding_completed && !options.onboarding)
    redirect("/onboarding");
  return context;
}
