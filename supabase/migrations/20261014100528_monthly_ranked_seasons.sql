-- Local proposal only: monthly KST seasons; lifetime data is never reset/replayed.
begin;

create index profiles_ranked_email_lookup on public.profiles(lower(email));

create table private.ranked_policy (
  singleton boolean primary key default true check(singleton),
  top_places integer not null default 3 check(top_places between 1 and 20),
  minimum_matches integer not null default 10 check(minimum_matches between 1 and 1000),
  minimum_opponents integer not null default 2 check(minimum_opponents between 1 and 100),
  teacher_approved boolean not null default false,
  version integer not null default 1
);
insert into private.ranked_policy default values;
create table public.ranked_seasons (
  id date primary key check(extract(day from id)=1),
  starts_at timestamptz not null,
  ends_at timestamptz not null check(ends_at>starts_at),
  finalized_at timestamptz,
  reward_policy jsonb not null,
  ranking_rules jsonb not null,
  policy_approved boolean not null default false
);
create table private.ranked_players (
  season_id date not null references public.ranked_seasons(id),
  user_id uuid not null references public.profiles(id),
  rp integer not null default 1000 check(rp>=0),
  wins integer not null default 0 check(wins>=0),
  losses integer not null default 0 check(losses>=0),
  draws integer not null default 0 check(draws>=0),
  matches integer not null default 0 check(matches=wins+losses+draws),
  first_ranked_at timestamptz not null,
  primary key(season_id,user_id)
);
create table private.ranked_results (
  match_id uuid primary key references public.battle_matches(id),
  season_id date not null references public.ranked_seasons(id),
  player_a uuid not null references public.profiles(id),
  player_b uuid not null references public.profiles(id),
  completed_at timestamptz not null,
  kst_day date not null,
  counted boolean not null,
  reason text not null check(reason in ('ranked','daily_pair_limit','season_pair_limit','integrity_hold','duplicate_identity')),
  payload jsonb not null,
  check(player_a<player_b)
);
create index ranked_pair_season on private.ranked_results(season_id,player_a,player_b,kst_day) where counted;
create index ranked_result_a on private.ranked_results(season_id,player_a) where counted;
create index ranked_result_b on private.ranked_results(season_id,player_b) where counted;
create table private.ranked_snapshots (
  season_id date not null references public.ranked_seasons(id),
  user_id uuid not null,
  rank integer not null check(rank>0),
  standing jsonb not null,
  -- Private verification identity, never included in the student leaderboard RPC.
  real_name text,
  email text,
  primary key(season_id,user_id), unique(season_id,rank)
);
create table private.ranked_integrity (
  season_id date not null references public.ranked_seasons(id),
  user_id uuid not null references public.profiles(id),
  confirmed boolean not null,
  reason text not null,
  reviewer uuid not null references public.profiles(id),
  primary key(season_id,user_id)
);
create table private.ranked_reviews (
  season_id date not null references public.ranked_seasons(id),
  user_id uuid not null,
  decision text not null check(decision in ('approved','rejected')),
  reason text not null,
  reviewer uuid not null references public.profiles(id),
  updated_at timestamptz not null default clock_timestamp(),
  primary key(season_id,user_id),
  foreign key(season_id,user_id) references private.ranked_snapshots(season_id,user_id)
);
create table private.ranked_audit (
  id bigint generated always as identity primary key,
  at timestamptz not null default clock_timestamp(),
  actor uuid,
  season_id date,
  user_id uuid,
  action text not null,
  details jsonb not null
);
create index ranked_audit_season on private.ranked_audit(season_id,id);

alter table public.ranked_seasons enable row level security;
create policy ranked_season_school_read on public.ranked_seasons for select to authenticated
  using ((select public.is_approved_student()) and exists(select 1 from public.profiles where id=(select auth.uid()) and onboarding_completed));
revoke all on public.ranked_seasons from public,anon,authenticated,service_role;
grant select on public.ranked_seasons to authenticated;
alter table private.ranked_policy enable row level security;
alter table private.ranked_players enable row level security;
alter table private.ranked_results enable row level security;
alter table private.ranked_snapshots enable row level security;
alter table private.ranked_integrity enable row level security;
alter table private.ranked_reviews enable row level security;
alter table private.ranked_audit enable row level security;
revoke all on private.ranked_policy,private.ranked_players,private.ranked_results,private.ranked_snapshots,private.ranked_integrity,private.ranked_reviews,private.ranked_audit from public,anon,authenticated,service_role;
revoke all on sequence private.ranked_audit_id_seq from public,anon,authenticated,service_role;

-- No browser/test clock parameter. Tests may replace this private owner-only helper locally.
create function private.ranked_clock() returns timestamptz language sql volatile set search_path='' as $$select clock_timestamp()$$;
create function private.ranked_month(p_at timestamptz) returns date language sql immutable set search_path='' as $$
 select date_trunc('month',p_at at time zone 'Asia/Seoul')::date;
$$;
create function private.assert_ranked_reader() returns void language plpgsql security definer set search_path='' as $$
begin
 if not public.is_approved_student() or not exists(select 1 from public.profiles where id=auth.uid() and onboarding_completed) then
  raise exception 'School session required' using errcode='42501';
 end if;
end;$$;
create function private.assert_ranked_admin() returns void language plpgsql security definer set search_path='' as $$
begin
 perform private.assert_ranked_reader();
 if not exists(select 1 from public.profiles where id=auth.uid() and role='admin') then
  raise exception 'Teacher administrator required' using errcode='42501';
 end if;
end;$$;
create function private.ranked_elo_delta(p_a integer,p_b integer,p_score numeric,p_k integer default 24) returns integer
language sql immutable set search_path='' as $$
 select round(p_k*(p_score-1/(1+power(10::numeric,(p_b-p_a)::numeric/400))))::integer;
$$;
create function private.ranked_standings(p_season date) returns table(user_id uuid,rank bigint,standing jsonb)
language sql stable set search_path='' as $$
 with r as (
  select p.*,pr.nickname,
   (select count(distinct case when x.player_a=p.user_id then x.player_b else x.player_a end)::integer
    from private.ranked_results x where x.season_id=p.season_id and x.counted and p.user_id in(x.player_a,x.player_b)) as opponents,
   row_number() over(order by p.rp desc,p.wins::numeric/nullif(p.matches,0) desc,p.wins desc,p.first_ranked_at,p.user_id) as position
  from private.ranked_players p join public.profiles pr on pr.id=p.user_id where p.season_id=p_season and p.matches>0
 ) select r.user_id,r.position,jsonb_build_object('user_id',r.user_id,'rank',r.position,'display_name',r.nickname,
   'rp',r.rp,'wins',r.wins,'losses',r.losses,'draws',r.draws,'matches',r.matches,'distinct_opponents',r.opponents)
 from r order by r.position;
$$;
create function private.ranked_eligible(p_season date,p_standing jsonb) returns boolean
language sql stable set search_path='' as $$
 select coalesce((p_standing->>'rank')::integer<=(s.reward_policy->>'top_places')::integer
  and (p_standing->>'matches')::integer>=(s.reward_policy->>'minimum_matches')::integer
  and (p_standing->>'distinct_opponents')::integer>=(s.reward_policy->>'minimum_opponents')::integer
  and not exists(select 1 from private.ranked_integrity i where i.season_id=p_season and i.user_id=(p_standing->>'user_id')::uuid and i.confirmed),false)
 from public.ranked_seasons s where s.id=p_season;
$$;

create function private.sync_ranked_seasons() returns date language plpgsql set search_path='' as $$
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
    '{"initial_rp":1000,"k_factor":24,"daily_pair_cap":2,"season_pair_cap":5}'::jsonb,case when next_month=current_month then approved else false end) on conflict do nothing;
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
create function public.ranked_rollover() returns date language sql security definer set search_path='' as $$select private.sync_ranked_seasons()$$;

-- Extend, rather than rewrite, the once-only trusted completion transaction.
create function private.record_ranked_completion() returns trigger language plpgsql security definer set search_path='' as $$
declare season date; stamp timestamptz; a uuid; b uuid; ra integer; rb integer; delta integer; reason text:='ranked'; count_day integer; count_season integer; rule jsonb; payload jsonb;
begin
 if exists(select 1 from private.ranked_results where match_id=new.id) then return new; end if;
 season:=private.sync_ranked_seasons();stamp:=private.ranked_clock();
 -- The clock can cross midnight while sync is running. Re-sync under the same transaction lock.
 if private.ranked_month(stamp)<>season then season:=private.sync_ranked_seasons();stamp:=private.ranked_clock();end if;
 select ranking_rules into rule from public.ranked_seasons where id=season and finalized_at is null;
 if not found then raise exception 'Season is already closed';end if;
 select min(user_id::text)::uuid,max(user_id::text)::uuid into a,b from public.battle_match_players where match_id=new.id;
 if a is null or a=b or (select count(*) from public.battle_match_players where match_id=new.id)<>2 then raise exception 'Two participants required';end if;
 select count(*)::integer,count(*) filter(where kst_day=(stamp at time zone 'Asia/Seoul')::date)::integer into count_season,count_day
  from private.ranked_results where season_id=season and player_a=a and player_b=b and counted;
 if exists(select 1 from public.profiles p join public.profiles d on lower(d.email)=lower(p.email) and d.id<>p.id where p.id in(a,b)) then reason:='duplicate_identity';
 elsif exists(select 1 from private.ranked_integrity where season_id=season and user_id in(a,b) and confirmed) then reason:='integrity_hold';
 elsif count_season>=(rule->>'season_pair_cap')::integer then reason:='season_pair_limit';
 elsif count_day>=(rule->>'daily_pair_cap')::integer then reason:='daily_pair_limit';end if;
 if reason='ranked' then
  insert into private.ranked_players(season_id,user_id,rp,first_ranked_at) values(season,a,(rule->>'initial_rp')::integer,stamp),(season,b,(rule->>'initial_rp')::integer,stamp) on conflict do nothing;
  select rp into ra from private.ranked_players where season_id=season and user_id=a;
  select rp into rb from private.ranked_players where season_id=season and user_id=b;
  delta:=private.ranked_elo_delta(ra,rb,case when new.winner_user_id is null then 0.5 when new.winner_user_id=a then 1 else 0 end,(rule->>'k_factor')::integer);
  payload:=jsonb_build_object('season_id',season,'counted',true,'reason',reason,'players',jsonb_build_object(
   a::text,jsonb_build_object('before',ra,'after',greatest(0,ra+delta)),b::text,jsonb_build_object('before',rb,'after',greatest(0,rb-delta))));
  update private.ranked_players set rp=greatest(0,rp+case when user_id=a then delta else -delta end),matches=matches+1,
   wins=wins+case when new.winner_user_id=user_id then 1 else 0 end,
   losses=losses+case when new.winner_user_id is not null and new.winner_user_id<>user_id then 1 else 0 end,
   draws=draws+case when new.winner_user_id is null then 1 else 0 end where season_id=season and user_id in(a,b);
 else payload:=jsonb_build_object('season_id',season,'counted',false,'reason',reason,'players','{}'::jsonb);end if;
 insert into private.ranked_results values(new.id,season,a,b,stamp,(stamp at time zone 'Asia/Seoul')::date,reason='ranked',reason,payload);
 new.completed_at:=stamp;new.result:=new.result||jsonb_build_object('ranked',payload);
 return new;
end;$$;
create trigger battle_ranked_completion before update on public.battle_matches for each row
 when(new.status='completed' and new.result_finalized and not old.result_finalized) execute function private.record_ranked_completion();

create function public.ranked_board(p_season date default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare active date; chosen date; meta public.ranked_seasons%rowtype; rows jsonb;
begin
 perform private.assert_ranked_reader();active:=private.sync_ranked_seasons();chosen:=coalesce(p_season,active);
 select * into meta from public.ranked_seasons where id=chosen;
 if not found then raise exception 'Season not available' using errcode='22023';end if;
 with standings as (
  select standing from private.ranked_snapshots where season_id=chosen and meta.finalized_at is not null
  union all select standing from private.ranked_standings(chosen) where meta.finalized_at is null
 ) select coalesce(jsonb_agg(s.standing||jsonb_build_object('provisional_eligible',private.ranked_eligible(chosen,s.standing),
   'reward_status',coalesce(r.decision,'pending')) order by (s.standing->>'rank')::integer),'[]'::jsonb) into rows
 from standings s left join private.ranked_reviews r on r.season_id=chosen and r.user_id=(s.standing->>'user_id')::uuid;
 return jsonb_build_object('active_season',active,'season',to_jsonb(meta),'seasons',
   (select jsonb_agg(jsonb_build_object('id',id,'finalized',finalized_at is not null) order by id desc) from public.ranked_seasons),
   'entries',rows,'your_position',(select e from jsonb_array_elements(rows)e where e->>'user_id'=auth.uid()::text));
end;$$;
create function public.ranked_admin_board(p_season date default null) returns jsonb language plpgsql security definer set search_path='' as $$
declare board jsonb; chosen date;
begin
 perform private.assert_ranked_admin();board:=public.ranked_board(p_season);chosen:=(board->'season'->>'id')::date;
 return board||jsonb_build_object('configuration',(select to_jsonb(p)-'singleton' from private.ranked_policy p),
  'integrity',coalesce((select jsonb_agg(to_jsonb(i)) from private.ranked_integrity i where season_id=chosen),'[]'::jsonb),
  'reviews',coalesce((select jsonb_agg(to_jsonb(r)) from private.ranked_reviews r where season_id=chosen),'[]'::jsonb),
  'audit',coalesce((select jsonb_agg(x.row order by x.id desc) from (select id,to_jsonb(a) as row from private.ranked_audit a where season_id=chosen or season_id is null order by id desc limit 100)x),'[]'::jsonb));
end;$$;
create function private.ranked_reason(p_reason text) returns void language plpgsql set search_path='' as $$
begin if p_reason is null or length(btrim(p_reason)) not between 5 and 500 then raise exception 'A 5–500 character review reason is required' using errcode='22023';end if;end;$$;
create function public.ranked_configure(p_top integer,p_min_matches integer,p_min_opponents integer,p_approved boolean,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare active date; previous jsonb; cfg jsonb;
begin
 perform private.assert_ranked_admin();perform private.ranked_reason(p_reason);active:=private.sync_ranked_seasons();
 if p_top is null or p_min_matches is null or p_min_opponents is null or p_approved is null then raise exception 'Policy fields required' using errcode='22023';end if;
 select to_jsonb(p) into previous from private.ranked_policy p;
 update private.ranked_policy set top_places=p_top,minimum_matches=p_min_matches,minimum_opponents=p_min_opponents,teacher_approved=p_approved,version=version+1;
 select to_jsonb(p)-'singleton'-'teacher_approved' into cfg from private.ranked_policy p;
 update public.ranked_seasons set reward_policy=cfg,policy_approved=p_approved where id=active and finalized_at is null and ends_at>private.ranked_clock();
 insert into private.ranked_audit(actor,season_id,action,details) values(auth.uid(),active,'policy_changed',jsonb_build_object('before',previous,'after',cfg,'approved',p_approved,'reason',btrim(p_reason)));
end;$$;
create function public.ranked_approve_policy(p_season date,p_approved boolean,p_reason text) returns void language plpgsql security definer set search_path='' as $$
declare active date; previous boolean;
begin
 perform private.assert_ranked_admin();perform private.ranked_reason(p_reason);active:=private.sync_ranked_seasons();
 select policy_approved into previous from public.ranked_seasons where id=p_season;
 if not found or p_approved is null then raise exception 'Invalid season policy' using errcode='22023';end if;
 if not p_approved and exists(select 1 from private.ranked_reviews where season_id=p_season and decision='approved') then raise exception 'Revoke individual approvals first' using errcode='P0001';end if;
 update public.ranked_seasons set policy_approved=p_approved where id=p_season;
 insert into private.ranked_audit(actor,season_id,action,details) values(auth.uid(),p_season,'policy_approval',jsonb_build_object('before',previous,'after',p_approved,'reason',btrim(p_reason)));
end;$$;
create function public.ranked_review(p_season date,p_user uuid,p_decision text,p_reason text) returns void language plpgsql security definer set search_path='' as $$
declare row jsonb; meta public.ranked_seasons%rowtype; previous jsonb;
begin
 perform private.assert_ranked_admin();
 if p_user=auth.uid() then raise exception 'Staff cannot review their own reward or integrity finding' using errcode='42501';end if;
perform private.ranked_reason(p_reason);perform private.sync_ranked_seasons();
 select * into meta from public.ranked_seasons where id=p_season;
 select standing into row from private.ranked_snapshots where season_id=p_season and user_id=p_user;
 if meta.finalized_at is null or row is null or p_decision is null or p_decision not in('approved','rejected') then raise exception 'Finalized season and valid participant required' using errcode='P0001';end if;
 if p_decision='approved' and (not meta.policy_approved or not private.ranked_eligible(p_season,row)) then raise exception 'Approved criteria and eligibility required' using errcode='P0001';end if;
 select to_jsonb(r) into previous from private.ranked_reviews r where season_id=p_season and user_id=p_user;
 insert into private.ranked_reviews values(p_season,p_user,p_decision,btrim(p_reason),auth.uid(),private.ranked_clock())
 on conflict(season_id,user_id) do update set decision=excluded.decision,reason=excluded.reason,reviewer=excluded.reviewer,updated_at=excluded.updated_at;
 insert into private.ranked_audit(actor,season_id,user_id,action,details) values(auth.uid(),p_season,p_user,'reward_review',jsonb_build_object('before',previous,'decision',p_decision,'reason',btrim(p_reason)));
end;$$;
create function public.ranked_integrity_review(p_season date,p_user uuid,p_confirmed boolean,p_reason text) returns void language plpgsql security definer set search_path='' as $$
declare previous jsonb;
begin
 perform private.assert_ranked_admin();
 if p_user=auth.uid() then raise exception 'Staff cannot review their own reward or integrity finding' using errcode='42501';end if;
perform private.ranked_reason(p_reason);perform private.sync_ranked_seasons();
 if p_confirmed is null or not exists(select 1 from private.ranked_players where season_id=p_season and user_id=p_user) then raise exception 'Season participant required' using errcode='22023';end if;
 select to_jsonb(i) into previous from private.ranked_integrity i where season_id=p_season and user_id=p_user;
 insert into private.ranked_integrity values(p_season,p_user,p_confirmed,btrim(p_reason),auth.uid()) on conflict(season_id,user_id) do update set confirmed=excluded.confirmed,reason=excluded.reason,reviewer=excluded.reviewer;
 insert into private.ranked_audit(actor,season_id,user_id,action,details) values(auth.uid(),p_season,p_user,'integrity_review',jsonb_build_object('before',previous,'confirmed',p_confirmed,'reason',btrim(p_reason)));
 if p_confirmed and exists(select 1 from private.ranked_reviews where season_id=p_season and user_id=p_user and decision='approved') then
  perform public.ranked_review(p_season,p_user,'rejected',left('Approval revoked: '||btrim(p_reason),500));
 end if;
end;$$;
create function public.ranked_export(p_season date) returns jsonb language plpgsql security definer set search_path='' as $$
declare board jsonb; identities jsonb;
begin
 perform private.assert_ranked_admin();board:=public.ranked_board(p_season);
 if board->'season'->>'finalized_at' is null then raise exception 'Only finalized results can be exported' using errcode='P0001';end if;
 select coalesce(jsonb_agg(jsonb_build_object('user_id',user_id,'real_name',real_name,'email',email)),'[]'::jsonb) into identities from private.ranked_snapshots where season_id=p_season;
 insert into private.ranked_audit(actor,season_id,action,details) values(auth.uid(),p_season,'csv_export',jsonb_build_object('count',jsonb_array_length(board->'entries')));
 return board||jsonb_build_object('verification',identities);
end;$$;

-- Default PUBLIC execute grants must never leak private helpers or teacher mutations.
revoke all on function private.ranked_clock(),private.ranked_month(timestamptz),private.assert_ranked_reader(),private.assert_ranked_admin(),private.ranked_elo_delta(integer,integer,numeric,integer),private.ranked_standings(date),private.ranked_eligible(date,jsonb),private.sync_ranked_seasons(),private.record_ranked_completion(),private.ranked_reason(text) from public,anon,authenticated,service_role;
revoke all on function public.ranked_board(date),public.ranked_admin_board(date),public.ranked_configure(integer,integer,integer,boolean,text),public.ranked_approve_policy(date,boolean,text),public.ranked_review(date,uuid,text,text),public.ranked_integrity_review(date,uuid,boolean,text),public.ranked_export(date),public.ranked_rollover() from public,anon,authenticated,service_role;
grant execute on function public.ranked_board(date),public.ranked_admin_board(date),public.ranked_configure(integer,integer,integer,boolean,text),public.ranked_approve_policy(date,boolean,text),public.ranked_review(date,uuid,text,text),public.ranked_integrity_review(date,uuid,boolean,text),public.ranked_export(date) to authenticated;
grant execute on function public.ranked_rollover() to service_role;

-- Time-based queue recovery only. Started matches remain resumable, never secretly forfeited.
create function private.expire_waiting_ranked_queues() returns void language plpgsql set search_path='' as $$
declare item record;
begin
 -- Expiry and matchmaking share queue-before-match lock order, including snapshot reads.
 -- Without this, concurrent expiry scans could each hold the other's last queue row.
 perform pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));
 for item in select id from public.battle_matches where status='waiting' and created_at<clock_timestamp()-interval '15 minutes' order by id for update skip locked loop
  update public.battle_matches set status='cancelled',revision=revision+1 where id=item.id and status='waiting';
  if found then update public.battle_match_players set is_current=false where match_id=item.id;end if;
 end loop;
end;$$;
revoke all on function private.expire_waiting_ranked_queues() from public,anon,authenticated,service_role;

create or replace function public.battle_matchmake(p_user_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_match uuid;
begin
  perform private.assert_battle_student(p_user_id);
  -- Serialize only the short queue pairing operation, including cancellation.
  perform pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));
  perform private.expire_waiting_ranked_queues();
  select match_id into v_match from public.battle_match_players where user_id=p_user_id and is_current;
  if v_match is not null then return v_match; end if;
  select m.id into v_match from public.battle_matches m
    join public.battle_match_players p on p.match_id=m.id and p.player_slot=1
    where m.status='waiting' and p.user_id<>p_user_id and p.is_current
      and private.is_school_identity(p.user_id)
    order by m.created_at,m.id limit 1 for update of m;
  if v_match is null then
    insert into public.battle_matches default values returning id into v_match;
    insert into public.battle_match_players(match_id,user_id,player_slot) values(v_match,p_user_id,1);
  else
    insert into public.battle_match_players(match_id,user_id,player_slot) values(v_match,p_user_id,2);
    update public.battle_matches set status='countdown', started_at=clock_timestamp()+interval '4 seconds',revision=revision+1 where id=v_match;
  end if;
  return v_match;
end;
$$;
create or replace function public.battle_snapshot(p_user_id uuid,p_match_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m public.battle_matches%rowtype; v_id uuid; peer uuid; r public.battle_rematch_requests%rowtype;
begin
  perform private.assert_battle_student(p_user_id);
  perform private.expire_waiting_ranked_queues();
  if p_match_id is null then
    select match_id into v_id from public.battle_match_players where user_id=p_user_id order by is_current desc,joined_at desc,match_id limit 1;
  else v_id:=p_match_id; end if;
  if v_id is null then return jsonb_build_object('server_now',clock_timestamp(),'match',null,'players','[]'::jsonb,'rivalry',null,'rematch',null); end if;
  if not exists(select 1 from public.battle_match_players where match_id=v_id and user_id=p_user_id) then
    raise exception 'Match access denied' using errcode='42501';
  end if;
  select * into strict m from public.battle_matches where id=v_id for update;
  if m.status='countdown' and clock_timestamp()>=m.started_at then
    update public.battle_matches set status='active',revision=revision+1 where id=v_id returning * into m;
  end if;
  select user_id into peer from public.battle_match_players where match_id=v_id and user_id<>p_user_id;
  -- Lazy expiry has no presence dependency and never creates or changes a Battle.
  update public.battle_rematch_requests set status='expired' where source_match_id=v_id and status='requested' and expires_at<=clock_timestamp();
  select * into r from public.battle_rematch_requests where source_match_id=v_id;
  return jsonb_build_object('server_now',clock_timestamp(),'match',to_jsonb(m),
    'players',(select jsonb_agg(to_jsonb(p) order by player_slot) from public.battle_match_players p where match_id=v_id),
    'rivalry',case when peer is not null then private.battle_rivalry(p_user_id,peer) else null end,
    'rematch',case when r.source_match_id is not null then to_jsonb(r) else null end);
end;
$$;
commit;
