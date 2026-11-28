import type { PGlite } from "@electric-sql/pglite";

/** Existing outcome fixtures simulate a player's think time without sleeping.
 * Penalty boundary tests call the RPC directly and never use this helper. */
export async function installRankedClock(db: PGlite) {
  await db.exec(`create or replace function private.battle_response_clock() returns timestamptz language sql volatile set search_path='' as $$
    select coalesce(nullif(current_setting('fixture.battle_now',true),'')::timestamptz,clock_timestamp())
  $$`);
}
export async function passRankedPenalty(
  db: PGlite,
  user: string,
  match: string,
) {
  await db.query(
    `select set_config('fixture.battle_now',greatest(private.battle_response_clock(),coalesce((
    select submitted_at+case when is_correct then interval '0 seconds' else interval '2.5 seconds' end
    from private.battle_answers a join public.battle_matches m on m.id=a.match_id where a.match_id=$1 and a.user_id=$2 order by array_position(m.question_ids,a.question_id) desc limit 1
  ),clock_timestamp()))::text,true)`,
    [match, user],
  );
}
