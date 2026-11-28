import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/supabase/database.types";
import type { StatsMatch } from "./ranked-stats";

export async function loadRankedStatsHistory(
  supabase: SupabaseClient<Database>,
  userId: string,
): Promise<StatsMatch[] | null> {
  // The match and participant tables already enforce membership through RLS.
  // History reads do not need to run the Time Attack settlement sweep.
  const { data, error } = await supabase
    .from("arena_time_matches")
    .select("id,unit_scope,finalized_at,result,arena_time_players!inner(user_id)")
    .eq("arena_time_players.user_id", userId)
    .eq("status", "completed")
    .eq("result->ranked->>counted", "true")
    .not("finalized_at", "is", null)
    .order("finalized_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(100);

  if (error) {
    console.error("Stats ranked history query failed", error.code);
    return null;
  }

  return data;
}
