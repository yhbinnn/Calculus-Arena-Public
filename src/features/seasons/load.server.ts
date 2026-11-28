import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
export async function loadSeasonBoard(
  supabase: SupabaseClient<Database>,
  season?: string,
) {
  try {
    const { data, error } = await supabase.rpc(
      "ranked_board",
      season ? { p_season: season } : {},
    );
    if (error || !data) return null;
    // The membership-checked board RPC supplies public photo presence in one request.
    return data;
  } catch {
    return null;
  }
}
