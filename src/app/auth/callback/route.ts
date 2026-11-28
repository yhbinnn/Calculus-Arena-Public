import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSiteOrigin } from "@/features/auth/origin";
import { schoolGoogleRequired } from "@/features/auth/access-message";

export async function GET(request: Request) {
  const origin = getSiteOrigin();
  if (!origin)
    return new Response("Sign-in is not configured.", { status: 503 });
  const finish = (path: string) => {
    const response = NextResponse.redirect(new URL(path, origin));
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  };
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  if (url.searchParams.get("error_description") === schoolGoogleRequired)
    return finish("/login?error=identity");
  if (url.searchParams.has("error") || !code)
    return finish("/login?error=oauth");
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error)
      return finish(error.message === schoolGoogleRequired ? "/login?error=identity" : "/login?error=oauth");
    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser();
    if (userError || !user) return finish("/login?error=oauth");
    const approval = await supabase.rpc("is_approved_student");
    if (approval.error) return finish("/login?error=unavailable");
    if (!approval.data) {
      await supabase.auth.signOut({ scope: "local" });
      return finish("/login?error=identity");
    }
    const profile = await supabase.rpc("ensure_profile").single();
    if (profile.error || !profile.data?.id)
      return finish("/login?error=unavailable");
    return finish(
      profile.data.onboarding_completed ? "/dashboard" : "/onboarding",
    );
  } catch {
    return finish("/login?error=unavailable");
  }
}
