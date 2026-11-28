import { NextResponse } from "next/server";
import { getSessionContext } from "@/features/auth/session";
import { getSiteOrigin } from "@/features/auth/origin";
import { normalizeProfilePhoto } from "@/features/profiles/image-processing";
import { writePhoto } from "@/features/profiles/storage";
import {
  ACCEPTED_PHOTO_TYPES,
  MAX_PHOTO_BYTES,
} from "@/features/profiles/validation";

export const runtime = "nodejs";
const failure = (error: string, status: number) =>
  NextResponse.json(
    { error },
    { status, headers: { "Cache-Control": "private, no-store" } },
  );

export async function POST(request: Request) {
  // Cookie authentication requires CSRF protection. Never derive the trusted origin from Host.
  const origin = getSiteOrigin();
  if (!origin || request.headers.get("origin") !== origin)
    return failure("This upload request is not allowed.", 403);
  const context = await getSessionContext();
  if (context.status !== "ready")
    return failure(
      "Please sign in with your school account before uploading.",
      context.status === "unavailable" ? 503 : 401,
    );
  const type = request.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
  const length = Number(request.headers.get("content-length"));
  if (length > MAX_PHOTO_BYTES)
    return failure("Choose an image smaller than 2 MB.", 413);
  if (!ACCEPTED_PHOTO_TYPES.some((accepted) => accepted === type))
    return failure("Choose a JPEG, PNG, or WebP image.", 400);
  const permit = await context.supabase.rpc("claim_photo_upload");
  if (permit.error)
    return failure("Photo uploads are temporarily unavailable.", 503);
  if (!permit.data) {
    const response = failure(
      "Please wait 10 seconds before uploading another photo.",
      429,
    );
    response.headers.set("Retry-After", "10");
    return response;
  }
  if (!request.body) return failure("Choose an image to upload.", 400);
  // Stream with a hard cap, including chunked requests without Content-Length.
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_PHOTO_BYTES) {
        await reader.cancel();
        return failure("Choose an image smaller than 2 MB.", 413);
      }
      chunks.push(value);
    }
  } catch {
    return failure("The upload was interrupted. Please try again.", 400);
  }
  let bytes: Buffer;
  try {
    bytes = await normalizeProfilePhoto(Buffer.concat(chunks), type);
  } catch (error) {
    return failure(
      error instanceof Error ? error.message : "Choose a valid image.",
      400,
    );
  }
  try {
    const result = await writePhoto(context.profile.id, bytes);
    if (result.error)
      return failure("Your photo couldn’t be uploaded. Please try again.", 503);
    const { error } = await context.supabase.rpc("attach_profile_photo");
    if (error)
      return failure(
        "Your photo was uploaded, but couldn’t be attached to your profile. Please retry the upload.",
        503,
      );
    // Fixed canonical path: replacing never leaves an old filename behind or races with deletion.
    return NextResponse.json(
      { success: true },
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch {
    return failure(
      "Photo uploads are temporarily unavailable. Please try again later.",
      503,
    );
  }
}
