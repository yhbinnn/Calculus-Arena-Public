-- Apply placements to the open season without changing its starting Elo or
-- existing ledger. Only a newly created monthly season starts at 1000 Elo.
begin;
set local lock_timeout='5s';
select pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0));

alter table private.ranked_players alter column rp set default 1000;
update public.ranked_seasons
 set ranking_rules=ranking_rules||'{"placement_matches":5}'::jsonb
 where finalized_at is null and ends_at>private.ranked_clock();


-- The legacy one-time activation is still required on a fresh installation.
-- Its test reset must not replace a placement season's configured starting Elo.
do $$
declare definition text; old_fragment text;
begin
 definition:=pg_get_functiondef('private.activate_unified_ranked_test(date,text)'::regprocedure);
 old_fragment:=$old$set ranking_rules=jsonb_set(ranking_rules,'{initial_rp}','0'::jsonb) where id=chosen;$old$;
 if strpos(definition,old_fragment)=0 then raise exception 'Unexpected ranked activation definition';end if;
 execute replace(definition,old_fragment,$new$set ranking_rules=jsonb_set(ranking_rules,'{initial_rp}','0'::jsonb)
  where id=chosen and not (ranking_rules ? 'placement_matches');$new$);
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
 for s in select * from public.ranked_seasons where finalized_at is null and ends_at<=stamp order by id for update loop
  insert into private.ranked_snapshots(season_id,user_id,rank,standing,real_name,email)
   select s.id,r.user_id,r.rank,r.standing,p.real_name,p.email from private.ranked_standings(s.id) r join public.profiles p on p.id=r.user_id;
  update public.ranked_seasons set finalized_at=stamp where id=s.id;
  insert into private.ranked_audit(season_id,action,details) values(s.id,'finalized',jsonb_build_object('cutoff',s.ends_at,'policy',s.reward_policy));
 end loop;
 return current_month;
end;$$;

create or replace function private.ranked_standings(p_season date) returns table(user_id uuid,rank bigint,standing jsonb)
language sql stable set search_path='' as $$
 with r as (
  select p.*,pr.nickname,
   (select count(distinct case when x.player_a=p.user_id then x.player_b else x.player_a end)::integer
    from private.ranked_results x where x.season_id=p.season_id and x.counted and x.reset_excluded_at is null and p.user_id in(x.player_a,x.player_b)) as opponents,
   row_number() over(order by p.rp desc,p.wins::numeric/nullif(p.matches,0) desc,p.wins desc,p.first_ranked_at,p.user_id) as position
  from private.ranked_players p join public.profiles pr on pr.id=p.user_id join public.ranked_seasons s on s.id=p.season_id
  where p.season_id=p_season and p.matches>=coalesce((s.ranking_rules->>'placement_matches')::integer,1)
 ) select r.user_id,r.position,jsonb_build_object('user_id',r.user_id,'rank',r.position,'display_name',r.nickname,
   'rp',r.rp,'wins',r.wins,'losses',r.losses,'draws',r.draws,'matches',r.matches,'distinct_opponents',r.opponents)
 from r order by r.position;
$$;

create or replace function public.ranked_board(p_season date default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare active date; chosen date; meta public.ranked_seasons%rowtype; rows jsonb;
begin
 perform private.assert_ranked_reader();active:=private.sync_ranked_seasons();chosen:=coalesce(p_season,active);
 select * into meta from public.ranked_seasons where id=chosen;
 if not found then raise exception 'Season not available' using errcode='22023';end if;
 with standings as (
  select standing from private.ranked_snapshots where season_id=chosen and meta.finalized_at is not null
  union all select standing from private.ranked_standings(chosen) where meta.finalized_at is null
 ) select coalesce(jsonb_agg(s.standing||jsonb_build_object('provisional_eligible',private.ranked_eligible(chosen,s.standing),
   'reward_status',coalesce(r.decision,'pending'),'has_photo',p.profile_image_path is not null) order by (s.standing->>'rank')::integer),'[]'::jsonb) into rows
 from standings s left join private.ranked_reviews r on r.season_id=chosen and r.user_id=(s.standing->>'user_id')::uuid left join public.profiles p on p.id=(s.standing->>'user_id')::uuid;
 return jsonb_build_object('active_season',active,'season',to_jsonb(meta),'seasons',
   (select jsonb_agg(jsonb_build_object('id',id,'finalized',finalized_at is not null) order by id desc) from public.ranked_seasons),
   'entries',rows,'your_placement_matches',coalesce((
    select p.matches from private.ranked_players p where p.season_id=chosen and p.user_id=auth.uid()
   ),0),'your_position',(select e from jsonb_array_elements(rows)e where e->>'user_id'=auth.uid()::text));
end;$$;

create or replace function public.ranked_admin_board(p_season date default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare board jsonb; chosen date;
begin
 perform private.assert_ranked_admin();board:=public.ranked_board(p_season);chosen:=(board->'season'->>'id')::date;
 return board||jsonb_build_object('configuration',(select to_jsonb(p)-'singleton' from private.ranked_policy p),
  'placement_entries',coalesce((
   select jsonb_agg(jsonb_build_object('user_id',p.user_id,'display_name',pr.nickname,'matches',p.matches) order by pr.nickname,p.user_id)
   from private.ranked_players p join public.profiles pr on pr.id=p.user_id
   where p.season_id=chosen and p.matches>0 and p.matches<(board->'season'->'ranking_rules'->>'placement_matches')::integer
     and board->'season'->>'finalized_at' is null
  ),'[]'::jsonb),
  'integrity',coalesce((select jsonb_agg(to_jsonb(i)) from private.ranked_integrity i where season_id=chosen),'[]'::jsonb),
  'reviews',coalesce((select jsonb_agg(to_jsonb(r)) from private.ranked_reviews r where season_id=chosen),'[]'::jsonb),
  'audit',coalesce((select jsonb_agg(x.row order by x.id desc) from (select id,to_jsonb(a) as row from private.ranked_audit a where season_id=chosen or season_id is null order by id desc limit 100)x),'[]'::jsonb));
end;$$;

-- Preserve full rating changes in the private ledger. Public match records only
-- publish a player's rating once that player finishes placements.
create function private.ranked_visible_result(p_payload jsonb) returns jsonb
language sql immutable set search_path='' as $$
 select case when p_payload ? 'placements' then
  jsonb_set(p_payload,'{players}',coalesce((
   select jsonb_object_agg(key,value) from jsonb_each(p_payload->'players')
   where (p_payload->'placements'->>key)::integer >= (p_payload->>'placement_target')::integer
  ),'{}'::jsonb))
 else p_payload end;
$$;
revoke all on function private.ranked_visible_result(jsonb) from public,anon,authenticated,service_role;

create or replace function private.record_arena_ranked(p_match uuid,p_reason text,p_winner uuid) returns jsonb
language plpgsql set search_path='' as $$
declare season date; stamp timestamptz; a uuid; b uuid; ra integer; rb integer; delta integer;
 rule jsonb; payload jsonb; reason text:='ranked'; m public.arena_time_matches%rowtype; initial integer; placement_target integer; placements jsonb;
begin
 select * into strict m from public.arena_time_matches where id=p_match;
 if m.finalized_at is not null then return m.result->'ranked';end if;
 season:=private.sync_ranked_seasons();stamp:=private.ranked_clock();
 if private.ranked_month(stamp)<>season then season:=private.sync_ranked_seasons();stamp:=private.ranked_clock();end if;
 select x.payload into payload from private.ranked_results x where x.match_id=p_match;
 if found then return private.ranked_visible_result(payload);end if;
 if not exists(select 1 from private.ranked_test_resets where restored_at is null) then raise exception 'Unified ranked activation required' using errcode='P0001';end if;
 select ranking_rules into strict rule from public.ranked_seasons where id=season and finalized_at is null;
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
  elsif (select count(*) from private.ranked_results where season_id=season and player_a=a and player_b=b and kst_day=(stamp at time zone 'Asia/Seoul')::date and counted and reset_excluded_at is null)>=(rule->>'daily_pair_cap')::integer then reason:='daily_pair_limit';end if;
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
  select jsonb_object_agg(user_id::text,least(matches,placement_target)) into placements
   from private.ranked_players where season_id=season and user_id in(a,b);
  payload:=payload||jsonb_build_object('placements',placements,'placement_target',placement_target);
 else payload:=jsonb_build_object('season_id',season,'counted',false,'reason',reason,'players','{}'::jsonb);end if;
 insert into private.ranked_results(match_id,season_id,player_a,player_b,completed_at,kst_day,counted,reason,payload,mode)
 values(p_match,season,a,b,stamp,(stamp at time zone 'Asia/Seoul')::date,reason='ranked',reason,payload,m.mode);
 return private.ranked_visible_result(payload);
end;$$;

create or replace function private.award_arena_achievements(p_match uuid,p_user uuid,p_winner uuid) returns jsonb
language plpgsql set search_path='' as $$
declare own public.arena_time_players%rowtype; badge text; eligible text[]:='{}'; newly text[]:='{}'; peer uuid; rivals integer; prior_wins integer;
begin
 select * into strict own from public.arena_time_players where match_id=p_match and user_id=p_user;
 if p_winner=p_user then
  eligible:=array_append(eligible,'first_blood');
  -- Career streaks include every counted ranked outcome. Achievement progress
  -- uses only games that qualified for performance rewards for this player.
  select count(*) filter(where winner=p_user::text) into prior_wins from (
   select m.result->>'winner' as winner
   from private.ranked_results r
   join public.arena_time_matches m on m.id=r.match_id
   join public.arena_time_players prior on prior.match_id=m.id and prior.user_id=p_user
   join private.arena_time_decks d on d.match_id=m.id
   where r.counted and r.reset_excluded_at is null and m.status='completed'
     and m.result->>'reason'='time_limit'
     and prior.attempted>=(d.rules->>'xp_minimum_attempts')::integer
   order by r.completed_at desc,r.match_id desc limit 2
  ) recent;
  if prior_wins=2 then eligible:=array_append(eligible,'hot_streak');end if;
 end if;
 if own.attempted>=5 and own.correct=own.attempted then eligible:=array_append(eligible,'perfect_run');end if;
 select user_id into peer from public.arena_time_players where match_id=p_match and user_id<>p_user;
 select count(*)::integer into rivals from public.arena_time_matches m
 join private.ranked_results r on r.match_id=m.id and r.counted and r.reset_excluded_at is null
 where (m.id=p_match or (m.status='completed' and m.result->>'reason'='time_limit'))
 and exists(select 1 from public.arena_time_players a where a.match_id=m.id and a.user_id=p_user and a.attempted>=5)
 and exists(select 1 from public.arena_time_players b where b.match_id=m.id and b.user_id=peer and b.attempted>=5);
 rivals:=rivals+coalesce((private.battle_rivalry(p_user,peer)->>'total_matches')::integer,0);
 if rivals>=3 then eligible:=array_append(eligible,'rival');end if;
 foreach badge in array eligible loop
  insert into public.user_achievements(user_id,achievement_id) values(p_user,badge) on conflict do nothing;
  if found then newly:=array_append(newly,badge);end if;
 end loop;
 return to_jsonb(newly);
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
end;$$;

commit;
