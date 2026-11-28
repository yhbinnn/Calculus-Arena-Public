-- One authoritative seasonal ledger. No historical gameplay/progression is deleted.
-- This migration prepares the system; the authorized TEST reset is a separate owner-only operation.
begin;
alter table private.ranked_players alter column rp set default 0;
alter table private.ranked_results
 add column mode text not null default 'classic' check(mode in('classic','normal','items')),
 add column reset_excluded_at timestamptz,
 drop constraint ranked_results_match_id_fkey,
 add column classic_match_id uuid generated always as(case when mode='classic' then match_id end) stored references public.battle_matches(id),
 add column arena_match_id uuid generated always as(case when mode in('normal','items') then match_id end) stored references public.arena_time_matches(id),
 drop constraint ranked_results_reason_check,
 add constraint ranked_results_reason_check check(reason in('ranked','daily_pair_limit','season_pair_limit','integrity_hold','duplicate_identity','insufficient_activity','incomplete'));
create index ranked_current_pair on private.ranked_results(season_id,player_a,player_b,kst_day) where counted and reset_excluded_at is null;
create index ranked_arena_match on private.ranked_results(arena_match_id) where arena_match_id is not null;
create index ranked_classic_match on private.ranked_results(classic_match_id) where classic_match_id is not null;
create table private.ranked_test_resets (
 id text primary key check(id='unified-ranked-test-cutover-v1'),
 season_id date not null references public.ranked_seasons(id),
 created_at timestamptz not null,
 restored_at timestamptz,
 snapshot jsonb not null
);
alter table private.ranked_test_resets enable row level security;
revoke all on private.ranked_test_resets from public,anon,authenticated,service_role;

-- Consent-based rematches use the same two-mode engine, duration and ranking policy.
create table public.arena_time_rematches (
 source_match_id uuid primary key references public.arena_time_matches(id),
 requester_id uuid not null references public.profiles(id),
 opponent_id uuid not null references public.profiles(id),
 status text not null default 'requested' check(status in('requested','accepted','declined','expired')),
 created_at timestamptz not null,
 expires_at timestamptz not null,
 accepted_match_id uuid references public.arena_time_matches(id),
 check(requester_id<>opponent_id),check(expires_at>created_at),
 check((status='accepted')=(accepted_match_id is not null))
);
create index arena_time_rematch_requester on public.arena_time_rematches(requester_id);
create index arena_time_rematch_opponent on public.arena_time_rematches(opponent_id);
create index arena_time_rematch_accepted on public.arena_time_rematches(accepted_match_id) where accepted_match_id is not null;
alter table public.arena_time_rematches enable row level security;
revoke all on public.arena_time_rematches from public,anon,authenticated,service_role;
grant select on public.arena_time_rematches to authenticated;
create policy arena_time_rematch_members on public.arena_time_rematches for select to authenticated using((select private.arena_time_member(source_match_id)));

-- Remove the old competitive completion hook and revoke every legacy write entry.
-- History tables, answers, achievements and their membership policies remain intact.
drop trigger battle_ranked_completion on public.battle_matches;
-- The trigger was its sole caller/dependency; historical ledgers do not need it.
drop function private.record_ranked_completion();
revoke execute on function public.battle_matchmake(uuid),public.battle_submit_answer(uuid,uuid,text,text,boolean),public.battle_cancel_queue(uuid,uuid),public.battle_rematch(uuid,uuid,text) from public,anon,authenticated,service_role;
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
    '{"initial_rp":0,"k_factor":24,"daily_pair_cap":2,"season_pair_cap":5}'::jsonb,case when next_month=current_month then approved else false end) on conflict do nothing;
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
  from private.ranked_players p join public.profiles pr on pr.id=p.user_id where p.season_id=p_season and p.matches>0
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
   'entries',rows,'your_position',(select e from jsonb_array_elements(rows)e where e->>'user_id'=auth.uid()::text));
end;$$;

-- Caller already holds match -> canonical profile locks. The short season lock
-- serializes pair caps, Elo reads/writes and month rollover across BOTH modes.
create function private.record_arena_ranked(p_match uuid,p_reason text,p_winner uuid) returns jsonb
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
  elsif (select count(*) from private.ranked_results where season_id=season and player_a=a and player_b=b and counted and reset_excluded_at is null)>=(rule->>'season_pair_cap')::integer then reason:='season_pair_limit';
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
-- Retain permanent battle achievements without reviving a second rating system.
-- Speed Demon belongs to archived speed-tiebreak games; this engine has score draws.
create function private.award_arena_achievements(p_match uuid,p_user uuid,p_winner uuid) returns jsonb
language plpgsql set search_path='' as $$
declare p public.profiles%rowtype; own public.arena_time_players%rowtype; badge text; eligible text[]:='{}'; newly text[]:='{}'; peer uuid; rivals integer;
begin
 select * into strict own from public.arena_time_players where match_id=p_match and user_id=p_user;
 update public.profiles set wins=wins+case when p_winner=p_user then 1 else 0 end,
 losses=losses+case when p_winner is not null and p_winner<>p_user then 1 else 0 end,
 best_streak=greatest(best_streak,case when p_winner=p_user then current_streak+1 else 0 end),
 current_streak=case when p_winner=p_user then current_streak+1 else 0 end where id=p_user returning * into p;
 if p_winner=p_user then eligible:=array_append(eligible,'first_blood');end if;
 if own.attempted>=5 and own.correct=own.attempted then eligible:=array_append(eligible,'perfect_run');end if;
 if p.current_streak>=3 then eligible:=array_append(eligible,'hot_streak');end if;
 select user_id into peer from public.arena_time_players where match_id=p_match and user_id<>p_user;
 select count(*)::integer into rivals from public.arena_time_matches m
 where (m.id=p_match or m.status='completed' and m.result->>'reason'='time_limit')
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
declare m public.arena_time_matches%rowtype; p record; earned integer; before_xp integer; result_players jsonb:='[]'; stamp timestamptz; newly jsonb;
begin
 select * into strict m from public.arena_time_matches where id=p_match for update;
 if m.finalized_at is not null then return;end if;
 stamp:=private.arena_time_now();
 if p_reason='time_limit' then
  select case when count(distinct score)=1 then null else (array_agg(user_id order by score desc))[1] end into p_winner from public.arena_time_players where match_id=p_match;
 end if;
 -- Match first, then profile IDs in one canonical order (same as existing career finalizer).
 perform id from public.profiles where id in(select user_id from public.arena_time_players where match_id=p_match) order by id for update;
 for p in select pl.*,pr.total_xp from public.arena_time_players pl join public.profiles pr on pr.id=pl.user_id where match_id=p_match order by slot loop
  earned:=0;before_xp:=p.total_xp;newly:='[]'::jsonb;
  if p_reason='time_limit' and p.attempted >= (select (rules->>'xp_minimum_attempts')::integer from private.arena_time_decks where match_id=p_match) then
   earned:=50+case when p.user_id=p_winner then 25 else 0 end+case when p.correct=p.attempted then 25 else 0 end;
   update public.profiles set total_xp=total_xp+earned where id=p.user_id;
   newly:=private.award_arena_achievements(p_match,p.user_id,p_winner);
  end if;
  result_players:=result_players||jsonb_build_array(jsonb_build_object('user_id',p.user_id,'score',p.score,'correct',p.correct,'attempted',p.attempted,'items_used',p.items_used,
   'new_achievements',newly,'xp_earned',earned,'xp_before',before_xp,'total_xp',before_xp+earned,'level_before',private.battle_level(before_xp),'level_after',private.battle_level(before_xp+earned)));
 end loop;
 update public.arena_time_matches set status=case when p_reason in('room_expired','both_disconnected','queue_cancelled') then 'cancelled' else 'completed' end,
  finalized_at=stamp,revision=revision+1,result=jsonb_build_object('winner',p_winner,'reason',p_reason,'players',result_players,'ranked',private.record_arena_ranked(p_match,p_reason,p_winner)) where id=p_match;
 update public.arena_time_players set is_current=false where match_id=p_match;
 update private.arena_time_state set effect=null,shield=false,reflect=false,protected_until=null,charge=0 where match_id=p_match;
 update private.arena_time_items set retired_at=stamp where match_id=p_match and consumed_at is null;
 insert into private.arena_time_events(match_id,kind,at) values(p_match,p_reason,stamp);
end;$$;

create function private.arena_time_rematch(p_user uuid,p_source uuid,p_decision text) returns uuid language plpgsql set search_path='' as $$
declare m public.arena_time_matches%rowtype; r public.arena_time_rematches%rowtype; peer uuid; new_id uuid; ids text[]; rules jsonb; stamp timestamptz;
begin
 if p_decision is null or p_decision not in('request','accept','decline') then raise exception 'Invalid rematch action' using errcode='22023';end if;
 -- Outer RPC takes queue lock BEFORE entering this match lock.
 select * into strict m from public.arena_time_matches where id=p_source for update;
 if m.status<>'completed' or m.finalized_at is null then raise exception 'Completed match required' using errcode='P0001';end if;
 if not exists(select 1 from public.arena_time_players where match_id=p_source and user_id=p_user) then raise exception 'Match access denied' using errcode='42501';end if;
 select user_id into strict peer from public.arena_time_players where match_id=p_source and user_id<>p_user;
 perform private.assert_battle_student(peer);
 stamp:=private.arena_time_now();
 select * into r from public.arena_time_rematches where source_match_id=p_source for update;
 if r.source_match_id is null then
  if p_decision<>'request' then raise exception 'No rematch request' using errcode='P0001';end if;
  if exists(select 1 from public.arena_time_players where user_id in(p_user,peer) and is_current) then raise exception 'A participant already has a current match' using errcode='P0001';end if;
  insert into public.arena_time_rematches(source_match_id,requester_id,opponent_id,created_at,expires_at) values(p_source,p_user,peer,stamp,stamp+interval '60 seconds');
  update public.arena_time_matches set revision=revision+1 where id=p_source;
  return p_source;
 end if;
 if r.status='accepted' then return r.accepted_match_id;end if;
 if r.status in('declined','expired') then return p_source;end if;
 if stamp>=r.expires_at then
  update public.arena_time_rematches set status='expired' where source_match_id=p_source;
  update public.arena_time_matches set revision=revision+1 where id=p_source;
  return p_source;
 end if;
 if p_user=r.requester_id then
  if p_decision='request' then return p_source;end if;
  raise exception 'Only opponent can respond' using errcode='42501';
 end if;
 if p_decision='decline' then
  update public.arena_time_rematches set status='declined' where source_match_id=p_source;
  update public.arena_time_matches set revision=revision+1 where id=p_source;
  return p_source;
 end if;
 if exists(select 1 from public.arena_time_players where user_id in(p_user,peer) and is_current)
 or exists(select 1 from public.battle_match_players where user_id in(p_user,peer) and is_current) then raise exception 'A participant already has a current match' using errcode='P0001';end if;
 select c.rules into strict rules from private.arena_time_config c;
 select array_agg(id order by wave,difficulty,unit,tie) into ids from
 (select id,unit,difficulty,row_number() over(partition by unit,difficulty order by random()) as wave,random() as tie from private.arena_time_questions where review_hold is null)x;
 if coalesce(cardinality(ids),0)<4 then raise exception 'Question bank unavailable';end if;
 insert into public.arena_time_matches(mode,duration_seconds,status,created_at,started_at,ends_at,revision)
 values(m.mode,m.duration_seconds,'countdown',stamp,stamp+(rules->>'countdown_seconds')::integer*interval '1 second',stamp+((rules->>'countdown_seconds')::integer+m.duration_seconds)*interval '1 second',1) returning id into new_id;
 insert into private.arena_time_decks values(new_id,ids,rules);
 insert into public.arena_time_players(match_id,user_id,slot,ready) values(new_id,r.requester_id,1,true),(new_id,r.opponent_id,2,true);
 insert into private.arena_time_state(match_id,user_id,last_seen) values(new_id,r.requester_id,stamp),(new_id,r.opponent_id,stamp);
 update public.arena_time_rematches set status='accepted',accepted_match_id=new_id where source_match_id=p_source;
 update public.arena_time_matches set revision=revision+1 where id=p_source;
 return new_id;
end;$$;
create or replace function private.arena_time_project(p_match uuid,p_user uuid) returns jsonb language plpgsql set search_path='' as $$
declare m public.arena_time_matches%rowtype; s private.arena_time_state%rowtype; i private.arena_time_instances%rowtype; q private.arena_time_questions%rowtype;
 question jsonb; feedback jsonb; peer uuid;
begin
 select * into strict m from public.arena_time_matches where id=p_match;
 select * into strict s from private.arena_time_state where match_id=p_match and user_id=p_user;
 select user_id into peer from public.arena_time_players where match_id=p_match and user_id<>p_user;
 if m.status='active' then
  select * into i from private.arena_time_instances where match_id=p_match and user_id=p_user and submitted_at is null;
  if i.id is not null then
   select * into strict q from private.arena_time_questions where id=i.question_id;
   question:=jsonb_build_object('instance_id',i.id,'id',q.id,'number',i.ordinal+1,'unit',q.unit,'topic',q.topic,'difficulty',q.difficulty,'target_seconds',q.target_seconds,'text',q.question,'issued_at',i.issued_at,
    'fifty_used',cardinality(i.eliminated)>0,
    'choices',(select jsonb_agg(jsonb_build_object('id',i.choice_ids->>key,'text',q.choices->>key) order by ord) from unnest(i.choice_order) with ordinality t(key,ord) where not key=any(i.eliminated)));
  end if;
 end if;
 select jsonb_build_object('id',x.id,'correct',x.was_correct,'explanation',b.explanation,'at',x.submitted_at) into feedback
  from private.arena_time_instances x join private.arena_time_questions b on b.id=x.question_id
  where x.match_id=p_match and x.user_id=p_user and x.submitted_at is not null order by x.ordinal desc limit 1;
 return jsonb_build_object('server_now',private.arena_time_now(),'match',to_jsonb(m),'legacy_active',false,
  'players',(select jsonb_agg(to_jsonb(p)||jsonb_build_object('nickname',coalesce(pr.nickname,'Student'),'hasPhoto',pr.profile_image_path is not null) order by p.slot) from public.arena_time_players p join public.profiles pr on pr.id=p.user_id where p.match_id=p_match),
  'question',question,'feedback',feedback,'rematch',(select to_jsonb(r)||jsonb_build_object('status',case when r.status='requested' and r.expires_at<=private.arena_time_now() then 'expired' else r.status end) from public.arena_time_rematches r where source_match_id=p_match),
  'own',jsonb_build_object('answer_available_at',private.arena_time_answer_available_at(p_match,p_user),'charge',s.charge,'shield',s.shield,'reflect',s.reflect,'streak',(select count(*) from private.arena_time_instances x where x.match_id=p_match and x.user_id=p_user and x.was_correct=true and x.ordinal>coalesce((select max(z.ordinal) from private.arena_time_instances z where z.match_id=p_match and z.user_id=p_user and z.was_correct=false),-1)),'effect',s.effect,'protected_until',s.protected_until,
   'inventory',coalesce((select jsonb_agg(jsonb_build_object('id',id,'kind',kind) order by awarded_at,id) from private.arena_time_items where match_id=p_match and user_id=p_user and consumed_at is null and retired_at is null),'[]'::jsonb)),
  'opponent_status',(select jsonb_build_object('shield',shield,'reflect',reflect,'protected_until',protected_until,'effect_until',effect->>'until') from private.arena_time_state where match_id=p_match and user_id=peer),
  'events',coalesce((select jsonb_agg(to_jsonb(e) order by sequence) from (select id,actor,target,kind,at,sequence,case when kind<>'item_acquired' or actor=p_user then item_kind end as item_kind,case when actor=p_user then item_id end as item_id from private.arena_time_events where match_id=p_match order by sequence desc limit 32)e),'[]'::jsonb));
end;$$;
create or replace function public.arena_time_request(p_user_id uuid,p_action text,p_payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m public.arena_time_matches%rowtype; match uuid; v_mode text; v_duration integer; ids text[]; rules jsonb; stamp timestamptz;
 i private.arena_time_instances%rowtype; q private.arena_time_questions%rowtype; choice text; is_right boolean; peer uuid; rejected text;
begin
 perform private.assert_battle_student(p_user_id);
 if p_action is null or p_action not in('restore','matchmake','ready','answer','item','leave','cancel','history','rematch') then raise exception 'Invalid command' using errcode='22023';end if;
 if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Invalid payload' using errcode='22023';end if;
 -- Expired games are resolved on traffic; this never trusts a browser deadline.
 -- Matchmaking already acquires the global queue lock before any claim/match locks.
 if p_action in('matchmake','rematch') then perform pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));end if;
 if p_action in('matchmake','rematch') and not exists(select 1 from private.ranked_test_resets where restored_at is null) then raise exception 'Unified ranked activation required' using errcode='P0001';end if;
 if p_action='rematch' then
  if p_payload-array['match_id','decision']<>'{}'::jsonb or not(p_payload ?& array['match_id','decision']) then raise exception 'Unexpected rematch fields' using errcode='22023';end if;
  match:=private.arena_time_rematch(p_user_id,(p_payload->>'match_id')::uuid,p_payload->>'decision');
  perform private.arena_time_settle(match);
  if (select status='active' from public.arena_time_matches where id=match) then perform private.arena_time_question(match,p_user_id);end if;
  return private.arena_time_project(match,p_user_id);
 end if;
 if p_action in('matchmake','history') then perform private.arena_time_sweep();end if;
 if p_action='history' then return jsonb_build_object('history',coalesce((select jsonb_agg(to_jsonb(x) order by x.finalized_at desc) from
  (select m.* from public.arena_time_matches m join public.arena_time_players p on p.match_id=m.id where p.user_id=p_user_id and m.finalized_at is not null order by m.finalized_at desc limit 5)x),'[]'::jsonb));end if;
 if p_action='matchmake' then
  if p_payload-array['mode','duration_seconds']<>'{}'::jsonb then raise exception 'Unexpected fields' using errcode='22023';end if;
  v_mode:=p_payload->>'mode';v_duration:=(p_payload->>'duration_seconds')::integer;
  if v_mode is null or v_mode not in('normal','items') or v_duration is null or v_duration not in(180,300) then raise exception 'Invalid mode/duration' using errcode='22023';end if;
  if exists(select 1 from public.battle_match_players where user_id=p_user_id and is_current) then raise exception 'Finish your ranked Battle first' using errcode='P0001';end if;
  select match_id into match from public.arena_time_players where user_id=p_user_id and is_current;
  if match is null then
   select mt.id into match from public.arena_time_matches mt join public.arena_time_players pl on pl.match_id=mt.id and pl.slot=1
    where mt.status='waiting' and mt.mode=v_mode and mt.duration_seconds=v_duration and pl.user_id<>p_user_id and pl.is_current and private.is_school_identity(pl.user_id)
    order by mt.created_at,mt.id limit 1 for update of mt;
   if match is null then
    select c.rules into rules from private.arena_time_config c;
    select array_agg(id order by wave,difficulty,unit,tie) into ids from
     (select id,unit,difficulty,row_number() over(partition by unit,difficulty order by random()) as wave,random() as tie from private.arena_time_questions where review_hold is null)x;
    if coalesce(array_length(ids,1),0)<4 then raise exception 'Question bank unavailable';end if;
    insert into public.arena_time_matches(mode,duration_seconds,created_at) values(v_mode,v_duration,private.arena_time_now()) returning id into match;
    insert into private.arena_time_decks values(match,ids,rules);
    insert into public.arena_time_players(match_id,user_id,slot) values(match,p_user_id,1);
   else
    insert into public.arena_time_players(match_id,user_id,slot) values(match,p_user_id,2);
    update public.arena_time_matches set status='ready',revision=revision+1 where id=match;
   end if;
   insert into private.arena_time_state(match_id,user_id,last_seen) values(match,p_user_id,private.arena_time_now());
  end if;
 elsif p_payload ? 'match_id' then match:=(p_payload->>'match_id')::uuid;
 else
  if exists(select 1 from public.battle_match_players where user_id=p_user_id and is_current) and not exists(select 1 from public.arena_time_players where user_id=p_user_id and is_current) then
   return jsonb_build_object('server_now',private.arena_time_now(),'match',null,'players','[]'::jsonb,'legacy_active',true);
  end if;
  select p.match_id into match from public.arena_time_players p join public.arena_time_matches mt on mt.id=p.match_id where p.user_id=p_user_id order by p.is_current desc,mt.created_at desc,mt.id limit 1;
 end if;
 if match is null then return jsonb_build_object('server_now',private.arena_time_now(),'match',null,'players','[]'::jsonb,'legacy_active',exists(select 1 from public.battle_match_players where user_id=p_user_id and is_current));end if;
 if not exists(select 1 from public.arena_time_players where match_id=match and user_id=p_user_id) then raise exception 'Match access denied' using errcode='42501';end if;
 perform private.arena_time_settle(match);
 select * into strict m from public.arena_time_matches where id=match for update;
 stamp:=private.arena_time_now();
 if m.ends_at is not null and stamp>=m.ends_at then
  perform private.arena_time_settle(match);
  return private.arena_time_project(match,p_user_id)||case when p_action not in('restore','matchmake') then jsonb_build_object('rejection','Match has ended') else '{}'::jsonb end;
 end if;
 select d.rules into rules from private.arena_time_decks d where match_id=match;
 if m.finalized_at is not null then
  return private.arena_time_project(match,p_user_id)||case when p_action not in('restore','matchmake') then jsonb_build_object('rejection','Match has ended') else '{}'::jsonb end;
 end if;
 update private.arena_time_state set last_seen=stamp where match_id=match and user_id=p_user_id;
 if p_action='ready' then
  if m.status not in('ready','countdown','active') then raise exception 'Wait for an opponent' using errcode='P0001';end if;
  update public.arena_time_players set ready=true where match_id=match and user_id=p_user_id and not ready;
  if m.status='ready' and (select count(*) from public.arena_time_players where match_id=match and ready)=2 then
   update public.arena_time_matches set status='countdown',started_at=stamp+(rules->>'countdown_seconds')::integer*interval '1 second',
    ends_at=stamp+((rules->>'countdown_seconds')::integer+m.duration_seconds)*interval '1 second',revision=revision+1 where id=match;
  end if;
 elsif p_action in('cancel','leave') then
  if p_action='cancel' and m.status<>'waiting' then raise exception 'Queue already paired; restore the match' using errcode='P0001';end if;
  select user_id into peer from public.arena_time_players where match_id=match and user_id<>p_user_id;
  perform private.arena_time_finish(match,case when m.status in('waiting','ready') then 'queue_cancelled' else 'forfeit' end,case when m.status in('waiting','ready') then null else peer end);
 elsif p_action in('answer','item') then
  if m.status<>'active' then raise exception 'Match not active' using errcode='P0001';end if;
  if p_action='item' then perform private.arena_time_use(match,p_user_id,(p_payload->>'item_id')::uuid);
  else
   if private.arena_time_answer_available_at(match,p_user_id)>stamp then raise exception 'Incorrect answer penalty active' using errcode='P0001';end if;
   select * into i from private.arena_time_instances where id=(p_payload->>'instance_id')::uuid and match_id=match and user_id=p_user_id;
   if i.id is null then raise exception 'Question access denied' using errcode='42501';end if;
   if i.submitted_at is not null then raise exception 'Answer already locked' using errcode='P0001';end if;
   if stamp<i.issued_at+(rules->>'minimum_answer_ms')::integer*interval '1 millisecond' then raise exception 'Question just opened; retry shortly' using errcode='P0001';end if;
   select key into choice from jsonb_each_text(i.choice_ids) where value=p_payload->>'choice_id';
   if choice is null or choice=any(i.eliminated) then raise exception 'Choice unavailable' using errcode='22023';end if;
   select * into strict q from private.arena_time_questions where id=i.question_id;is_right:=choice=q.correct_answer;
   update private.arena_time_instances set submitted_at=stamp,submitted_choice=choice,was_correct=is_right where id=i.id;
   update public.arena_time_players p set attempted=p.attempted+1,correct=p.correct+case when is_right then 1 else 0 end,score=p.score+case when is_right then 100 else 0 end where p.match_id=match and p.user_id=p_user_id;
   update private.arena_time_state set cursor=cursor+1,charge=case when m.mode='items' then least((rules->>'max_charge')::integer,charge+(rules->>case when is_right then 'charge_correct' else 'charge_incorrect' end)::integer) else 0 end where match_id=match and user_id=p_user_id;
   if m.mode='items' then perform private.arena_time_award(match,p_user_id);end if;
   update public.arena_time_matches set revision=revision+1 where id=match;
  end if;
 end if;
 if (select status='active' from public.arena_time_matches where id=match) then perform private.arena_time_question(match,p_user_id);end if;
 return private.arena_time_project(match,p_user_id);
end;$$;

-- Explicit one-time TEST cutover, never invoked by deploy, startup, reads or rollover.
-- Snapshot is private, contains only affected competitive rows, and precedes every write.
create function private.activate_unified_ranked_test(p_expected_season date,p_confirmation text) returns jsonb
language plpgsql set search_path='' as $$
declare chosen date; stamp timestamptz; backup jsonb; changed_players integer; changed_results integer; retired integer;
begin
 if p_confirmation is distinct from 'RESET CURRENT TEST SEASON TO ZERO' then raise exception 'Explicit test reset confirmation required';end if;
 perform pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));
 if exists(select 1 from private.ranked_test_resets) then raise exception 'Test cutover already performed; no repeat reset is permitted';end if;
 -- No interrupted Normal/Item game and no finalizer may cross this snapshot.
 lock table public.arena_time_matches in share row exclusive mode;
 if exists(select 1 from public.arena_time_matches where finalized_at is null) then raise exception 'Finish or cancel all Normal/Item matches before test cutover';end if;
 perform id from public.battle_matches where not result_finalized and status<>'cancelled' order by id for update;
 chosen:=private.sync_ranked_seasons();stamp:=private.ranked_clock();
 if chosen is distinct from p_expected_season then raise exception 'Current season changed; re-inspect before resetting';end if;
 if exists(select 1 from public.ranked_seasons where id=chosen and finalized_at is not null) then raise exception 'Closed seasons cannot be reset';end if;
 backup:=jsonb_build_object(
  'season',(select to_jsonb(s) from public.ranked_seasons s where id=chosen),
  'players',coalesce((select jsonb_agg(to_jsonb(p)) from private.ranked_players p where season_id=chosen),'[]'::jsonb),
  'results',coalesce((select jsonb_agg(to_jsonb(r)) from private.ranked_results r where season_id=chosen),'[]'::jsonb),
  'classic_matches',coalesce((select jsonb_agg(to_jsonb(m)) from public.battle_matches m where not result_finalized and status<>'cancelled'),'[]'::jsonb),
  'classic_players',coalesce((select jsonb_agg(to_jsonb(p)) from public.battle_match_players p where is_current),'[]'::jsonb),
  'classic_rematches',coalesce((select jsonb_agg(to_jsonb(r)) from public.battle_rematch_requests r where status='requested'),'[]'::jsonb));
 insert into private.ranked_test_resets(id,season_id,created_at,snapshot) values('unified-ranked-test-cutover-v1',chosen,stamp,backup);
 update private.ranked_players set rp=0,wins=0,losses=0,draws=0,matches=0,first_ranked_at=stamp where season_id=chosen;
 get diagnostics changed_players=row_count;
 -- Keep historical ledgers and payloads, exclude them only from the new standings/pair caps.
 update private.ranked_results set reset_excluded_at=stamp where season_id=chosen and reset_excluded_at is null;
 get diagnostics changed_results=row_count;
 update public.ranked_seasons set ranking_rules=jsonb_set(ranking_rules,'{initial_rp}','0'::jsonb) where id=chosen;
 -- Retire unfinished Classic test rooms without finalization, XP or achievement calls.
 -- Original timestamps/state are recoverable from the snapshot; answers are untouched.
 update public.battle_matches set status='cancelled',started_at=null,revision=revision+1 where not result_finalized and status<>'cancelled';
 get diagnostics retired=row_count;
 update public.battle_match_players set is_current=false where is_current;
 update public.battle_rematch_requests set status='expired' where status='requested';
 insert into private.ranked_audit(season_id,action,details) values(chosen,'test_unified_cutover',jsonb_build_object('snapshot_id','unified-ranked-test-cutover-v1','players_reset',changed_players,'results_archived',changed_results,'legacy_rooms_retired',retired));
 return jsonb_build_object('season',chosen,'players_reset',changed_players,'results_archived',changed_results,'legacy_rooms_retired',retired,'snapshot_id','unified-ranked-test-cutover-v1');
end;$$;
revoke all on function private.award_arena_achievements(uuid,uuid,uuid),private.record_arena_ranked(uuid,text,uuid),private.arena_time_rematch(uuid,uuid,text),private.activate_unified_ranked_test(date,text) from public,anon,authenticated,service_role;
-- CREATE OR REPLACE preserves the existing owner-only helpers and service-only fixed RPC grants.
commit;
