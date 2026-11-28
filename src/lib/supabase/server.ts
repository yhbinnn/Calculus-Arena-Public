import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getPublicSupabaseConfig } from "./config";
import type { Database } from "./database.types";

export async function createClient() {
  const config = getPublicSupabaseConfig();
  if (!config) throw new Error("Authentication is not configured.");
  const cookieStore = await cookies();
  return createServerClient<Database>(config.url, config.key, {
    cookieOptions: {
      sameSite: "lax",
      secure:
        process.env.NODE_ENV === "production" &&
        process.env.SITE_URL?.startsWith("https://"),
    },
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Components cannot write cookies; proxy.ts refreshes them before rendering.
        }
      },
    },
  });
}
