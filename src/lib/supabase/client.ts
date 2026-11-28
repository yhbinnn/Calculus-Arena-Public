"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getPublicSupabaseConfig } from "./config";
import type { Database } from "./database.types";

export function createClient() {
  const config = getPublicSupabaseConfig();
  if (!config) throw new Error("Authentication is not configured.");
  return createBrowserClient<Database>(config.url, config.key);
}
