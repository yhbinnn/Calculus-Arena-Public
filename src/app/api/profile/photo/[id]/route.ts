import { getSessionContext } from "@/features/auth/session";
import { readPhoto } from "@/features/profiles/storage";
import { isUuid } from "@/features/profiles/validation";

export const runtime = "nodejs";
const headers = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
  "Cross-Origin-Resource-Policy": "same-origin",
  Vary: "Cookie",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const missing = () => new Response(null, { status: 404, headers });
  const { id } = await params;
  if (!isUuid(id)) return missing();
  const context = await getSessionContext();
  if (context.status !== "ready") return missing();
  let visiblePath: string | null = null;
  if (id === context.profile.id)
    visiblePath = context.profile.profile_image_path;
  else {
    const { data, error } = await context.supabase.rpc("get_school_profile", {
      p_id: id,
    });
    if (error) return missing();
    visiblePath = data?.[0]?.profile_image_path ?? null;
  }
  if (visiblePath !== `${id}/avatar.webp`) return missing();
  try {
    const { data, error } = await readPhoto(id);
    if (error || !data) return missing();
    return new Response(data, {
      headers: {
        ...headers,
        "Content-Type": "image/webp",
        "Content-Disposition": "inline; filename=profile.webp",
      },
    });
  } catch {
    return missing();
  }
}
