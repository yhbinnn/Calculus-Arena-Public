-- MANUAL DISASTER RECOVERY ONLY. Never part of the migration/deploy/startup path.
-- Owner role required. Inspect linked project, stop traffic and review the private
-- snapshot before running. This restores affected rows, not the previous code/ACLs.
-- New matchmaking remains disabled after restoration until a reviewed recovery.
begin;
set local lock_timeout='5s';
set local statement_timeout='30s';
do $$
declare b private.ranked_test_resets%rowtype;
begin
 perform pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));
 lock table public.arena_time_matches in share row exclusive mode;
 select * into strict b from private.ranked_test_resets where id='unified-ranked-test-cutover-v1' for update;
 if b.restored_at is not null then raise exception 'Snapshot already restored';end if;
 if exists(select 1 from public.arena_time_matches where finalized_at is null or created_at>=b.created_at)
 or exists(select 1 from private.ranked_results where mode<>'classic' and completed_at>=b.created_at) then
  raise exception 'Post-cutover gameplay exists; reconcile manually without discarding it';
 end if;
 perform id from public.battle_matches where id in(select (x->>'id')::uuid from jsonb_array_elements(b.snapshot->'classic_matches')x) order by id for update;
 perform pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0));
 if private.ranked_month(private.ranked_clock())<>b.season_id then raise exception 'Season changed; reconcile manually';end if;
 update private.ranked_players p set rp=x.rp,wins=x.wins,losses=x.losses,draws=x.draws,matches=x.matches,first_ranked_at=x.first_ranked_at
 from jsonb_populate_recordset(null::private.ranked_players,b.snapshot->'players')x where p.season_id=x.season_id and p.user_id=x.user_id;
 update private.ranked_results r set reset_excluded_at=x.reset_excluded_at
 from jsonb_populate_recordset(null::private.ranked_results,b.snapshot->'results')x where r.match_id=x.match_id;
 update public.ranked_seasons set ranking_rules=b.snapshot->'season'->'ranking_rules' where id=b.season_id;
 update public.battle_matches m set status=x.status,started_at=x.started_at,revision=x.revision
 from jsonb_populate_recordset(null::public.battle_matches,b.snapshot->'classic_matches')x where m.id=x.id;
 update public.battle_match_players p set is_current=x.is_current
 from jsonb_populate_recordset(null::public.battle_match_players,b.snapshot->'classic_players')x where p.match_id=x.match_id and p.user_id=x.user_id;
 update public.battle_rematch_requests r set status=x.status
 from jsonb_populate_recordset(null::public.battle_rematch_requests,b.snapshot->'classic_rematches')x where r.source_match_id=x.source_match_id;
 update private.ranked_test_resets set restored_at=clock_timestamp() where id=b.id;
 insert into private.ranked_audit(season_id,action,details) values(b.season_id,'test_snapshot_restored',jsonb_build_object('snapshot_id',b.id));
end;$$;
commit;
