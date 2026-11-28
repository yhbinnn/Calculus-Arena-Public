import "server-only";
import { createClient } from "@supabase/supabase-js";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";
import { isUuid } from "./validation";

// Deliberately exposes only fixed-path storage operations, never the privileged client.
function storage() {
  const config = getPublicSupabaseConfig();
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (
    !config ||
    !secret?.startsWith("sb_secret_") ||
    secret.includes("replace_me")
  )
    throw new Error("Photo storage is unavailable.");
  return createClient(config.url, secret, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  }).storage.from("profile-photos");
}

export function photoPath(userId: string) {
  if (!isUuid(userId)) throw new Error("Invalid photo identity.");
  return `${userId}/avatar.webp`;
}

// Callers MUST authorize the current session before either operation (see route handlers).
export async function writePhoto(userId: string, bytes: Buffer) {
  return storage().upload(photoPath(userId), bytes, {
    contentType: "image/webp",
    cacheControl: "0",
    upsert: true,
  });
}

export async function readPhoto(userId: string) {
  return storage().download(photoPath(userId));
}
