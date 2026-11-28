-- Lifetime thresholds and verified game rewards. Existing balances, standings,
-- grades, and old result payloads are untouched.
begin;
set local lock_timeout='5s';
select pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0));

create or replace function private.battle_level(p_xp integer) returns integer
language sql immutable strict set search_path='' as $$
 select floor((sqrt(9+p_xp::numeric*2/25)-1)/2)::integer;
$$;

-- Months are declared before they start. No default or retrospective
-- designation is inferred from the ranked test ledger or archived standings.
create table private.official_ranked_seasons (
 season_id date primary key check(extract(day from season_id)=1),
 declared_at timestamptz not null,
 declared_by uuid not null,
 confirmed_at timestamptz,
 confirmed_by uuid,
 check((confirmed_at is null)=(confirmed_by is null))
);
create table private.official_season_results (
 season_id date not null references private.official_ranked_seasons(season_id),
 user_id uuid not null,
 rank integer not null check(rank>0),
 primary key(season_id,user_id),
 foreign key(season_id,user_id) references private.ranked_snapshots(season_id,user_id)
);
create index official_season_user on private.official_season_results(user_id,rank);
create index ranked_history_user on private.ranked_snapshots(user_id,season_id desc);
alter table private.official_ranked_seasons enable row level security;
alter table private.official_season_results enable row level security;
revoke all on private.official_ranked_seasons,private.official_season_results
 from public,anon,authenticated,service_role;

-- The same frozen participation and integrity checks apply to season awards
-- and Extra Credit. Extra Credit alone uses its configurable top-place cutoff.
create function private.ranked_participated(p_season date,p_standing jsonb) returns boolean
language sql stable set search_path='' as $$
 select coalesce((p_standing->>'matches')::integer>=(s.reward_policy->>'minimum_matches')::integer
  and (p_standing->>'distinct_opponents')::integer>=(s.reward_policy->>'minimum_opponents')::integer
  and not exists(select 1 from private.ranked_integrity i
    where i.season_id=p_season and i.user_id=(p_standing->>'user_id')::uuid and i.confirmed),false)
 from public.ranked_seasons s where s.id=p_season;
$$;

create or replace function private.ranked_eligible(p_season date,p_standing jsonb) returns boolean
language sql stable set search_path='' as $$
 select coalesce((p_standing->>'rank')::integer<=(s.reward_policy->>'top_places')::integer
  and private.ranked_participated(p_season,p_standing),false)
 from public.ranked_seasons s where s.id=p_season;
$$;

create function public.ranked_declare_official(p_season date,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare stamp timestamptz;
begin
 perform private.assert_ranked_admin();
 perform private.ranked_reason(p_reason);
 perform pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0));
 stamp:=private.ranked_clock();
 if p_season is distinct from (private.ranked_month(stamp)+interval '1 month')::date
  or exists(select 1 from public.ranked_seasons where id=p_season)
  or exists(select 1 from private.ranked_test_resets where season_id=p_season) then
  raise exception 'Only the upcoming unstarted non-test season can be declared official' using errcode='P0001';
 end if;
 insert into private.official_ranked_seasons(season_id,declared_at,declared_by)
 values(p_season,stamp,auth.uid()) on conflict do nothing;
 if found then
  insert into private.ranked_audit(actor,season_id,action,details)
  values(auth.uid(),p_season,'official_season_declared',jsonb_build_object('reason',btrim(p_reason)));
 end if;
end;$$;

create function public.ranked_confirm_season_awards(p_season date,p_reason text) returns void
language plpgsql security definer set search_path='' as $$
declare stamp timestamptz; recipients integer;
begin
 perform private.assert_ranked_admin();
 perform private.ranked_reason(p_reason);
 if not exists(
  select 1 from private.official_ranked_seasons o join public.ranked_seasons s on s.id=o.season_id
  where o.season_id=p_season and s.finalized_at is not null and o.declared_at<s.starts_at
 ) or exists(select 1 from private.ranked_test_resets where season_id=p_season) then
  raise exception 'Finalized official non-test standings required' using errcode='P0001';
 end if;
 if exists(select 1 from private.official_ranked_seasons where season_id=p_season and confirmed_at is not null) then
  return;
 end if;
 -- Prelock profile keys before taking the season lock. Live match settlement
 -- holds profile locks first, and achievement FK checks take key-share locks.
 perform p.id from public.profiles p join private.ranked_snapshots s on s.user_id=p.id
 where s.season_id=p_season order by p.id for key share of p;
 perform pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0));
 if exists(select 1 from private.official_ranked_seasons where season_id=p_season and confirmed_at is not null) then
  return;
 end if;
 if exists(select 1 from private.ranked_snapshots snapshot
  where snapshot.season_id=p_season and snapshot.user_id=auth.uid()
   and private.ranked_participated(p_season,snapshot.standing)) then
  raise exception 'Another administrator must confirm a season in which you qualify' using errcode='42501';
 end if;

 stamp:=private.ranked_clock();
 insert into private.official_season_results(season_id,user_id,rank)
 select s.season_id,s.user_id,s.rank
 from private.ranked_snapshots s join public.profiles p on p.id=s.user_id
 where s.season_id=p_season and private.ranked_participated(p_season,s.standing);
 get diagnostics recipients=row_count;

 insert into public.user_achievements(user_id,achievement_id,unlocked_at)
 select r.user_id,award.id,stamp
 from private.official_season_results r
 cross join lateral (
  select 'season_finisher' as id
  union all select 'season_podium' where r.rank<=3
  union all select 'season_champion' where r.rank=1
  union all select 'hall_of_fame' where r.rank=1 and (
    select count(*) from private.official_season_results wins
    where wins.user_id=r.user_id and wins.rank=1
  )>=3
 ) award
 where r.season_id=p_season
 on conflict do nothing;

 update private.official_ranked_seasons
 set confirmed_at=stamp,confirmed_by=auth.uid() where season_id=p_season;
 insert into private.ranked_audit(actor,season_id,action,details)
 values(auth.uid(),p_season,'official_season_rewards_confirmed',
  jsonb_build_object('eligible_players',recipients,'reason',btrim(p_reason)));
end;$$;

create function private.season_achievement_progress(p_user uuid) returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object(
  'season_finisher',jsonb_build_object('value',count(*)),
  'season_podium',jsonb_build_object('value',count(*) filter(where rank<=3)),
  'season_champion',jsonb_build_object('value',count(*) filter(where rank=1)),
  'hall_of_fame',jsonb_build_object('value',count(*) filter(where rank=1))
 )
 from private.official_season_results where user_id=p_user;
$$;

create function private.player_season_history(p_user uuid) returns jsonb
language sql stable set search_path='' as $$
 select coalesce(jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
  'season_id',x.season_id,'rank',x.rank,'rp',x.standing->'rp','matches',x.standing->'matches',
  'wins',x.standing->'wins','losses',x.standing->'losses','draws',x.standing->'draws',
  'official',exists(select 1 from private.official_ranked_seasons o
   where o.season_id=x.season_id and o.declared_at<s.starts_at)
   and not exists(select 1 from private.ranked_test_resets r where r.season_id=x.season_id)
 )) order by x.season_id desc),'[]'::jsonb)
 from private.ranked_snapshots x join public.ranked_seasons s on s.id=x.season_id
 where x.user_id=p_user and s.finalized_at is not null;
$$;

do $$
declare d text; a text; b text;
begin
 d:=pg_get_functiondef('public.get_player_progression(uuid)'::regprocedure);
 a:=$old$'progress',case when p.id=auth.uid() then coalesce(($old$;
 if strpos(d,a)=0 then raise exception 'Unexpected player progression projection';end if;
 b:=$new$'season_history',private.player_season_history(p.id),
  'progress',case when p.id=auth.uid() then private.season_achievement_progress(p.id)||coalesce(($new$;
 execute replace(d,a,b);

 d:=pg_get_functiondef('public.ranked_admin_board(date)'::regprocedure);
 a:=$old$return board||jsonb_build_object('configuration',$old$;
 if strpos(d,a)=0 then raise exception 'Unexpected season admin projection';end if;
 b:=$new$return board||jsonb_build_object(
  'official_rewards',jsonb_build_object(
   'next_season_id',((board->>'active_season')::date+interval '1 month')::date,
   'next_declared',exists(select 1 from private.official_ranked_seasons o
     where o.season_id=((board->>'active_season')::date+interval '1 month')::date),
   'is_official',exists(select 1 from private.official_ranked_seasons o
     where o.season_id=chosen
       and not exists(select 1 from private.ranked_test_resets r where r.season_id=chosen)),
   'confirmed_at',(select o.confirmed_at from private.official_ranked_seasons o where o.season_id=chosen)
  ),'configuration',$new$;
 execute replace(d,a,b);
end;$$;

revoke all on function private.ranked_participated(date,jsonb),private.season_achievement_progress(uuid),
 private.player_season_history(uuid),public.ranked_declare_official(date,text),public.ranked_confirm_season_awards(date,text)
 from public,anon,authenticated,service_role;
grant execute on function public.ranked_declare_official(date,text),
 public.ranked_confirm_season_awards(date,text) to authenticated;

commit;
