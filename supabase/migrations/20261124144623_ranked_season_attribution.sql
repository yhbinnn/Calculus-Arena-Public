-- Track season attribution by the official KST start. Historical season rows,
-- snapshots and RP records are left intact.
begin;
set local lock_timeout='5s';
select pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0));

create index ranked_outstanding_started_at on public.arena_time_matches(started_at)
 where finalized_at is null and status in ('countdown','active');
-- Preserve one KST settlement-day cap even when matches on that day belong
-- to two different seasons.
create index ranked_counted_pair_day on private.ranked_results(player_a,player_b,kst_day)
 where counted and reset_excluded_at is null;

-- Serialize countdown scheduling against the same season lock used by
-- rollover. A countdown waiting on rollover cannot backdate its start.
create function private.ranked_start_clock() returns timestamptz
language plpgsql volatile set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0));
 return private.arena_time_now();
end;$$;
revoke all on function private.ranked_start_clock() from public,anon,authenticated,service_role;

do $$
declare definition text; anchor text;
begin
 definition:=pg_get_functiondef('public.arena_time_request(uuid,text,jsonb)'::regprocedure);
 anchor:=$anchor$if m.status='ready' and (select count(*) from public.arena_time_players where match_id=match and ready)=2 then$anchor$;
 if strpos(definition,anchor)=0 then raise exception 'Unexpected ranked ready definition';end if;
 execute replace(definition,anchor,anchor||E'\n   stamp:=private.ranked_start_clock();');

 definition:=pg_get_functiondef('private.arena_time_rematch(uuid,uuid,text)'::regprocedure);
 anchor:=$anchor$insert into public.arena_time_matches(mode,duration_seconds,unit_scope,status,created_at,started_at,ends_at,revision)$anchor$;
 if strpos(definition,anchor)=0 then raise exception 'Unexpected ranked rematch definition';end if;
 execute replace(definition,anchor,E'stamp:=private.ranked_start_clock();\n '||anchor);
end;$$;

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
    '{"initial_rp":1000,"placement_matches":5,"k_factor":24,"daily_pair_cap":10,"season_pair_cap":null}'::jsonb,case when next_month=current_month then approved else false end) on conflict do nothing;
  next_month:=(next_month+interval '1 month')::date;
 end loop;
 for s in select candidate.* from public.ranked_seasons candidate
  where candidate.finalized_at is null and candidate.ends_at<=stamp
   and not exists (
    select 1 from public.arena_time_matches match
    where match.finalized_at is null and match.status in ('countdown','active')
      and match.started_at>=candidate.starts_at and match.started_at<candidate.ends_at
   )
  order by candidate.id for update of candidate loop
  insert into private.ranked_snapshots(season_id,user_id,rank,standing,real_name,email)
   select s.id,r.user_id,r.rank,r.standing,p.real_name,p.email from private.ranked_standings(s.id) r join public.profiles p on p.id=r.user_id;
  update public.ranked_seasons set finalized_at=stamp where id=s.id;
  insert into private.ranked_audit(season_id,action,details) values(s.id,'finalized',jsonb_build_object('cutoff',s.ends_at,'policy',s.reward_policy));
 end loop;
 return current_month;
end;$$;

create or replace function private.record_arena_ranked(p_match uuid,p_reason text,p_winner uuid) returns jsonb
language plpgsql set search_path='' as $$
declare season date; active_month date; stamp timestamptz; a uuid; b uuid; ra integer; rb integer; delta integer;
 rule jsonb; payload jsonb; reason text:='ranked'; m public.arena_time_matches%rowtype; initial integer; placement_target integer; placements jsonb; placement_completed jsonb; pair_day date;
begin
 select * into strict m from public.arena_time_matches where id=p_match;
 if m.finalized_at is not null then return m.result->'ranked';end if;
 active_month:=private.sync_ranked_seasons();stamp:=private.ranked_clock();
 if private.ranked_month(stamp)<>active_month then
  active_month:=private.sync_ranked_seasons();stamp:=private.ranked_clock();
 end if;
 season:=case when m.started_at<=private.arena_time_now() then private.ranked_month(m.started_at) else active_month end;
 pair_day:=(stamp at time zone 'Asia/Seoul')::date;
 select x.payload into payload from private.ranked_results x where x.match_id=p_match;
 if found then return private.ranked_visible_result(payload);end if;
 if not exists(select 1 from private.ranked_test_resets where restored_at is null) then raise exception 'Unified ranked activation required' using errcode='P0001';end if;
 select ranking_rules into rule from public.ranked_seasons where id=season and finalized_at is null;
 -- A match left open by a pre-upgrade rollover can finish, but its already
 -- frozen season never receives a new ledger entry or career progression.
 if not found then
  return jsonb_build_object('season_id',season,'counted',false,'reason','season_closed','players','{}'::jsonb);
 end if;
 select min(user_id::text)::uuid,max(user_id::text)::uuid into a,b from public.arena_time_players where match_id=p_match;
 if a is null or a=b or (select count(*) from public.arena_time_players where match_id=p_match)<>2 then
  return jsonb_build_object('season_id',season,'counted',false,'reason','incomplete','players','{}'::jsonb);
 end if;
 if p_reason='no_activity' then reason:='insufficient_activity';
 elsif p_reason in('time_limit','disconnect','forfeit') then
  if m.started_at is null or private.arena_time_now()<m.started_at
     or (p_reason<>'time_limit' and p_winner is null) then reason:='incomplete';end if;
 else reason:='incomplete';end if;
 if reason='ranked' then
  if exists(select 1 from public.profiles p join public.profiles d on lower(d.email)=lower(p.email) and d.id<>p.id where p.id in(a,b)) then reason:='duplicate_identity';
  elsif exists(select 1 from private.ranked_integrity where season_id=season and user_id in(a,b) and confirmed) then reason:='integrity_hold';
  elsif (select count(*) from private.ranked_results where player_a=a and player_b=b and kst_day=pair_day and counted and reset_excluded_at is null)>=(rule->>'daily_pair_cap')::integer then reason:='daily_pair_limit';end if;
 end if;
 if reason='ranked' then
  initial:=(rule->>'initial_rp')::integer;
  placement_target:=coalesce((rule->>'placement_matches')::integer,1);
  insert into private.ranked_players(season_id,user_id,rp,first_ranked_at)
   values(season,a,initial,stamp),(season,b,initial,stamp) on conflict do nothing;
  select rp into ra from private.ranked_players where season_id=season and user_id=a;
  select rp into rb from private.ranked_players where season_id=season and user_id=b;
  delta:=private.ranked_elo_delta(ra,rb,case when p_winner is null then 0.5 when p_winner=a then 1 else 0 end,(rule->>'k_factor')::integer);
  payload:=jsonb_build_object('season_id',season,'counted',true,'reason',reason,'players',jsonb_build_object(
   a::text,jsonb_build_object('before',ra,'after',greatest(0,ra+delta)),b::text,jsonb_build_object('before',rb,'after',greatest(0,rb-delta))));
  update private.ranked_players set rp=greatest(0,rp+case when user_id=a then delta else -delta end),first_ranked_at=case when matches=0 then stamp else first_ranked_at end,matches=matches+1,
   wins=wins+case when p_winner=user_id then 1 else 0 end,
   losses=losses+case when p_winner is not null and p_winner<>user_id then 1 else 0 end,
   draws=draws+case when p_winner is null then 1 else 0 end where season_id=season and user_id in(a,b);
  select jsonb_object_agg(user_id::text,least(matches,placement_target)),
   coalesce(jsonb_agg(user_id::text order by user_id) filter(where matches=placement_target and placement_target>1),'[]'::jsonb)
   into placements,placement_completed
   from private.ranked_players where season_id=season and user_id in(a,b);
  payload:=payload||jsonb_build_object('placements',placements,'placement_target',placement_target,
   'placement_completed',placement_completed);
 else payload:=jsonb_build_object('season_id',season,'counted',false,'reason',reason,'players','{}'::jsonb);end if;
 insert into private.ranked_results(match_id,season_id,player_a,player_b,completed_at,kst_day,counted,reason,payload,mode)
 values(p_match,season,a,b,stamp,pair_day,reason='ranked',reason,payload,m.mode);
 return private.ranked_visible_result(payload);
end;$$;

create or replace function private.arena_time_finish(p_match uuid,p_reason text,p_winner uuid default null) returns void language plpgsql set search_path='' as $$
declare m public.arena_time_matches%rowtype; p record; earned integer; before_xp integer; result_players jsonb:='[]'; stamp timestamptz; newly jsonb; ranked jsonb; active_players integer;
begin
 select * into strict m from public.arena_time_matches where id=p_match for update;
 if m.finalized_at is not null then return;end if;
 stamp:=private.arena_time_now();
 if p_reason in('forfeit','disconnect') and (m.started_at is null or stamp<m.started_at) then
  p_reason:='queue_cancelled';p_winner:=null;
 elsif p_reason='time_limit' then
  select count(*) filter(where attempted>0) into active_players
   from public.arena_time_players where match_id=p_match;
  if active_players=0 then
   p_reason:='no_activity';p_winner:=null;
  elsif active_players=1 then
   select user_id into strict p_winner from public.arena_time_players where match_id=p_match and attempted>0;
  else
   select case when count(distinct score)=1 then null else (array_agg(user_id order by score desc))[1] end
    into p_winner from public.arena_time_players where match_id=p_match;
  end if;
 end if;
 -- Keep the established match -> profile -> season lock order.
 perform id from public.profiles where id in(select user_id from public.arena_time_players where match_id=p_match) order by id for update;
 ranked:=private.record_arena_ranked(p_match,p_reason,p_winner);
 if (ranked->>'counted')::boolean then
  update public.profiles set
   wins=wins+case when p_winner=id then 1 else 0 end,
   losses=losses+case when p_winner is not null and p_winner<>id then 1 else 0 end,
   best_streak=greatest(best_streak,case when p_winner=id then current_streak+1 else 0 end),
   current_streak=case when p_winner=id then current_streak+1 else 0 end
   where id in(select user_id from public.arena_time_players where match_id=p_match);
 end if;
 for p in select pl.*,pr.total_xp from public.arena_time_players pl join public.profiles pr on pr.id=pl.user_id where match_id=p_match order by slot loop
  earned:=0;before_xp:=p.total_xp;newly:='[]'::jsonb;
  if (ranked->>'counted')::boolean and p_reason='time_limit' and p.attempted >= (select (rules->>'xp_minimum_attempts')::integer from private.arena_time_decks where match_id=p_match) then
   earned:=50+case when p.user_id=p_winner then 25 else 0 end+case when p.correct=p.attempted then 25 else 0 end;
   update public.profiles set total_xp=total_xp+earned where id=p.user_id;
   newly:=private.award_arena_achievements(p_match,p.user_id,p_winner);
  end if;
  result_players:=result_players||jsonb_build_array(jsonb_build_object('user_id',p.user_id,'score',p.score,'correct',p.correct,'attempted',p.attempted,'items_used',p.items_used,
   'new_achievements',newly,'xp_earned',earned,'xp_before',before_xp,'total_xp',before_xp+earned,'level_before',private.battle_level(before_xp),'level_after',private.battle_level(before_xp+earned)));
 end loop;
 update public.arena_time_matches set status=case when p_reason in('room_expired','both_disconnected','queue_cancelled','no_activity') then 'cancelled' else 'completed' end,
  finalized_at=stamp,revision=revision+1,result=jsonb_build_object('winner',p_winner,'reason',p_reason,'players',result_players,'ranked',ranked) where id=p_match;
 update public.arena_time_players set is_current=false where match_id=p_match;
 update private.arena_time_state set effect=null,shield=false,reflect=false,shield_until=null,freeze_until=null,blackout_until=null,double_points=false,protected_until=null,charge=0 where match_id=p_match;
 update private.arena_time_items set retired_at=stamp where match_id=p_match and consumed_at is null;
 insert into private.arena_time_events(match_id,kind,at) values(p_match,p_reason,stamp);
 -- The last outstanding match can close its original season only once its
 -- result and all progression writes are visible in this transaction.
 if private.ranked_month(m.started_at)<private.ranked_month(private.ranked_clock()) then
  perform private.sync_ranked_seasons();
 end if;
end;$$;

commit;
