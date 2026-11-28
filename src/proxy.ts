import type { NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/proxy";

export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname;
  const protectQuestionAsset =
    path.startsWith("/question-assets/") || path.startsWith("/battle/questions/");
  return updateSession(request, protectQuestionAsset);
}

export const config = {
  matcher: [
    "/login",
    "/auth/:path*",
    "/onboarding",
    "/dashboard",
    "/profile/:path*",
    "/admin/:path*",
    "/api/admin/:path*",
    "/battle",
    "/question-assets/:path*",
    "/battle/questions/:path*",
    "/leaderboard",
    "/api/profile/:path*",
    "/api/battle/:path*",
    "/api/time-attack/:path*",
  ],
};
