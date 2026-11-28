import { getSessionContext } from "@/features/auth/session";
import { getSiteOrigin } from "@/features/auth/origin";
import { readBattleBody } from "@/features/battle/request";
import { isSeasonId, seasonCsvFilename } from "@/features/seasons/rules";
import { seasonCsv } from "@/features/seasons/csv";
export const runtime = "nodejs";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};
export async function POST(request: Request) {
  const origin = getSiteOrigin();
  if (!origin || request.headers.get("origin") !== origin)
    return Response.json(
      { error: "Request not allowed" },
      { status: 403, headers },
    );
  const context = await getSessionContext();
  if (context.status !== "ready")
    return Response.json(
      { error: "School session required" },
      { status: 401, headers },
    );
  if (context.profile.role !== "admin" || !context.profile.onboarding_completed)
    return Response.json(
      { error: "Teacher authorization required" },
      { status: 403, headers },
    );
  try {
    const body = await readBattleBody(request);
    if (
      !body ||
      typeof body !== "object" ||
      Array.isArray(body) ||
      Object.keys(body).length !== 1 ||
      !("season" in body) ||
      !isSeasonId(body.season)
    )
      return Response.json(
        { error: "Invalid season" },
        { status: 400, headers },
      );
    const { data, error } = await context.supabase.rpc("ranked_export", {
      p_season: body.season,
    });
    if (error || !data)
      return Response.json(
        { error: "Finalized results unavailable" },
        { status: 409, headers },
      );
    return new Response(seasonCsv(data), {
      headers: {
        ...headers,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="${seasonCsvFilename(body.season)}"`,
      },
    });
  } catch {
    return Response.json(
      { error: "Export unavailable" },
      { status: 400, headers },
    );
  }
}
