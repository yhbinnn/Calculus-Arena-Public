"use server";

import type { Route } from "next";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getPublicSupabaseConfig } from "@/lib/supabase/config";
import { getSiteOrigin } from "./origin";

export type AuthState = { error: string | null };

export async function signInWithGoogle(): Promise<never> {
  const origin = getSiteOrigin();
  if (!origin || !getPublicSupabaseConfig())
    redirect("/login?error=configuration");
  let destination: string | undefined;
  try {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${origin}/auth/callback`,
        queryParams: { prompt: "select_account" },
        scopes: "openid email profile",
      },
    });
    if (!error && data.url) destination = data.url;
  } catch {
    /* Present a bounded, non-sensitive message below. */
  }
  if (!destination) redirect("/login?error=oauth");
  // The OAuth destination comes from the Supabase SDK, not user input.
  redirect(destination as Route);
}

export async function signOut(): Promise<AuthState> {
  if (!getPublicSupabaseConfig()) redirect("/login");
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) return { error: "We couldn’t sign you out. Please try again." };
  } catch {
    return {
      error: "We couldn’t sign you out. Check your connection and try again.",
    };
  }
  redirect("/login");
}
