-- Same pair: ten counted matches per KST day across both modes/rematches.
-- No seasonal pair cap. No RP replay/reset or permanent progression writes.
begin;
select pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0));
create or replace function private.sync_ranked_seasons() returns date language plpgsql set search_path='' as $$
declare stamp timestamptz; current_month date; next_month date; previous date; s record; cfg jsonb; approved boolean;
begin
 -- Rollover never acquires match/profile write locks: completion holds those before this short global lock.
 perform pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0));
 stamp:=private.ranked_clock();current_month:=private.ranked_month(stamp);
 select to_jsonb(p)-'singleton'-'teacher_approved',p.teacher_approved into cfg,approved from private.ranked_policy p;
 select max(id) into previous from public.ranked_seasons;
 next_month:=case when previous is null then current_month else (previous+interval '1 month')::date end;
 while next_month<=current_month loop
  insert into public.ranked_seasons(id,starts_at,ends_at,reward_policy,ranking_rules,policy_approved)
   values(next_month,next_month::timestamp at time zone 'Asia/Seoul',(next_month+interval '1 month')::timestamp at time zone 'Asia/Seoul',cfg,
    '{"initial_rp":0,"k_factor":24,"daily_pair_cap":10,"season_pair_cap":null}'::jsonb,case when next_month=current_month then approved else false end) on conflict do nothing;
  next_month:=(next_month+interval '1 month')::date;
 end loop;
 for s in select * from public.ranked_seasons where finalized_at is null and ends_at<=stamp order by id for update loop
  insert into private.ranked_snapshots(season_id,user_id,rank,standing,real_name,email)
   select s.id,r.user_id,r.rank,r.standing,p.real_name,p.email from private.ranked_standings(s.id) r join public.profiles p on p.id=r.user_id;
  update public.ranked_seasons set finalized_at=stamp where id=s.id;
  insert into private.ranked_audit(season_id,action,details) values(s.id,'finalized',jsonb_build_object('cutoff',s.ends_at,'policy',s.reward_policy));
 end loop;
 return current_month;
end;$$;
create or replace function private.record_arena_ranked(p_match uuid,p_reason text,p_winner uuid) returns jsonb
language plpgsql set search_path='' as $$
declare season date; stamp timestamptz; a uuid; b uuid; ra integer; rb integer; delta integer;
 rule jsonb; payload jsonb; reason text:='ranked'; m public.arena_time_matches%rowtype; minimum integer;
begin
 select * into strict m from public.arena_time_matches where id=p_match;
 if m.finalized_at is not null then return m.result->'ranked';end if;
 season:=private.sync_ranked_seasons();stamp:=private.ranked_clock();
 if private.ranked_month(stamp)<>season then season:=private.sync_ranked_seasons();stamp:=private.ranked_clock();end if;
 select x.payload into payload from private.ranked_results x where x.match_id=p_match;
 if found then return payload;end if;
 if not exists(select 1 from private.ranked_test_resets where restored_at is null) then raise exception 'Unified ranked activation required' using errcode='P0001';end if;
 select ranking_rules into strict rule from public.ranked_seasons where id=season and finalized_at is null;
 select min(user_id::text)::uuid,max(user_id::text)::uuid into a,b from public.arena_time_players where match_id=p_match;
 if a is null or a=b or (select count(*) from public.arena_time_players where match_id=p_match)<>2 then
  return jsonb_build_object('season_id',season,'counted',false,'reason','incomplete','players','{}'::jsonb);
 end if;
 select (rules->>'xp_minimum_attempts')::integer into strict minimum from private.arena_time_decks where match_id=p_match;
 -- A full timed match needs both players' existing minimum activity threshold.
 -- An active quitter cannot evade a loss once their opponent reaches that threshold.
 if p_reason='time_limit' and exists(select 1 from public.arena_time_players where match_id=p_match and attempted<minimum) then reason:='insufficient_activity';
 elsif p_reason in('disconnect','forfeit') and (m.started_at is null or private.arena_time_now()<m.started_at or p_winner is null or not exists(select 1 from public.arena_time_players where match_id=p_match and user_id=p_winner and attempted>=minimum)) then reason:='insufficient_activity';
 elsif p_reason not in('time_limit','disconnect','forfeit') then reason:='incomplete';end if;
 if reason='ranked' then
  if exists(select 1 from public.profiles p join public.profiles d on lower(d.email)=lower(p.email) and d.id<>p.id where p.id in(a,b)) then reason:='duplicate_identity';
  elsif exists(select 1 from private.ranked_integrity where season_id=season and user_id in(a,b) and confirmed) then reason:='integrity_hold';
  elsif (select count(*) from private.ranked_results where season_id=season and player_a=a and player_b=b and kst_day=(stamp at time zone 'Asia/Seoul')::date and counted and reset_excluded_at is null)>=(rule->>'daily_pair_cap')::integer then reason:='daily_pair_limit';end if;
 end if;
 if reason='ranked' then
  insert into private.ranked_players(season_id,user_id,rp,first_ranked_at) values(season,a,0,stamp),(season,b,0,stamp) on conflict do nothing;
  select rp into ra from private.ranked_players where season_id=season and user_id=a;
  select rp into rb from private.ranked_players where season_id=season and user_id=b;
  delta:=private.ranked_elo_delta(ra,rb,case when p_winner is null then 0.5 when p_winner=a then 1 else 0 end,(rule->>'k_factor')::integer);
  payload:=jsonb_build_object('season_id',season,'counted',true,'reason',reason,'players',jsonb_build_object(
   a::text,jsonb_build_object('before',ra,'after',greatest(0,ra+delta)),b::text,jsonb_build_object('before',rb,'after',greatest(0,rb-delta))));
  update private.ranked_players set rp=greatest(0,rp+case when user_id=a then delta else -delta end),first_ranked_at=case when matches=0 then stamp else first_ranked_at end,matches=matches+1,
   wins=wins+case when p_winner=user_id then 1 else 0 end,
   losses=losses+case when p_winner is not null and p_winner<>user_id then 1 else 0 end,
   draws=draws+case when p_winner is null then 1 else 0 end where season_id=season and user_id in(a,b);
 else payload:=jsonb_build_object('season_id',season,'counted',false,'reason',reason,'players','{}'::jsonb);end if;
 insert into private.ranked_results(match_id,season_id,player_a,player_b,completed_at,kst_day,counted,reason,payload,mode)
 values(p_match,season,a,b,stamp,(stamp at time zone 'Asia/Seoul')::date,reason='ranked',reason,payload,m.mode);
 return payload;
end;$$;
-- Open seasons adopt the requested policy immediately. Frozen archives keep
-- their original rules. The audit preserves the previous metadata for recovery.
with changed as (
 select id,ranking_rules as old_rules,
 ranking_rules||'{"daily_pair_cap":10,"season_pair_cap":null}'::jsonb as new_rules
 from public.ranked_seasons where finalized_at is null
 and ranking_rules is distinct from ranking_rules||'{"daily_pair_cap":10,"season_pair_cap":null}'::jsonb
), audited as (
 insert into private.ranked_audit(season_id,action,details)
 select id,'pair_policy_updated',jsonb_build_object('before',old_rules,'after',new_rules,'reason','Owner request: ten daily matches per pair; no season pair cap') from changed
 returning season_id
)
update public.ranked_seasons s set ranking_rules=c.new_rules from changed c
where s.id=c.id;
commit;
