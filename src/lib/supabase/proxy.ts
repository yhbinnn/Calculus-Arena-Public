import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicSupabaseConfig } from "./config";
import type { Database } from "./database.types";

export async function updateSession(request: NextRequest, protectQuestionAsset: boolean) {
  let response = NextResponse.next({ request });
  const config = getPublicSupabaseConfig();
  if (!config) {
    if (protectQuestionAsset) response = new NextResponse(null, { status: 404 });
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  }
  const supabase = createServerClient<Database>(config.url, config.key, {
    cookieOptions: {
      sameSite: "lax",
      secure:
        process.env.NODE_ENV === "production" &&
        process.env.SITE_URL?.startsWith("https://"),
    },
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll(cookiesToSet) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value),
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
      },
    },
  });
  let canReadQuestionAsset = false;
  try {
    const claims = await supabase.auth.getClaims();
    const userId = claims.data?.claims.sub;
    if (protectQuestionAsset && !claims.error && userId) {
      // The own-profile RLS policy rechecks approved school access and the live session.
      const { data, error } = await supabase.from("profiles").select("id")
        .eq("id", userId).eq("onboarding_completed", true).maybeSingle();
      canReadQuestionAsset = !error && data?.id === userId;
    }
  } catch {
    // Guards revalidate and fail closed. Transient outages must not expose protected content.
  }
  if (protectQuestionAsset && !canReadQuestionAsset) {
    const denied = new NextResponse(null, { status: 404 });
    for (const cookie of response.cookies.getAll()) denied.cookies.set(cookie);
    response = denied;
  }
  response.headers.set("Cache-Control", "private, no-store");
  response.headers.set("Vary", "Cookie");
  return response;
}
