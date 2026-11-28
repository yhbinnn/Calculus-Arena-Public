begin;
set local lock_timeout = '5s';
select pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season', 0));

-- Keep the shared profile RPC signature for match and photo callers.
create or replace function public.get_school_profile(p_id uuid)
returns table (id uuid, real_name text, nickname text, profile_image_path text, wins integer,
               losses integer, rating integer, current_streak integer, best_streak integer)
language sql stable security definer set search_path = '' as $$
  select p.id, null::text, p.nickname, p.profile_image_path, p.wins, p.losses,
         p.rating, p.current_streak, p.best_streak
  from public.profiles p
  where public.is_approved_student()
    and exists (select 1 from public.profiles me where me.id = auth.uid() and me.onboarding_completed)
    and p.id = p_id and p.onboarding_completed and private.is_school_identity(p.id);
$$;

-- The individual profile page uses a separate projection. Reuse the existing
-- session, onboarding and target checks without extending other surfaces.
create function public.get_school_profile_page(p_id uuid)
returns table (id uuid, real_name text, nickname text, profile_image_path text, rating integer)
language sql stable security definer set search_path = '' as $$
  select peer.id, case when p.role = 'student' then p.real_name end,
         peer.nickname, peer.profile_image_path, peer.rating
  from public.get_school_profile(p_id) peer
  join public.profiles p on p.id = peer.id;
$$;
revoke all on function public.get_school_profile_page(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_school_profile_page(uuid) to authenticated;

create or replace function public.ranked_export(p_season date) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare board jsonb; identities jsonb;
begin
  perform private.assert_ranked_admin();
  board := public.ranked_board(p_season);
  if board->'season'->>'finalized_at' is null then
    raise exception 'Only finalized results can be exported' using errcode = 'P0001';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('user_id', user_id, 'real_name', real_name)), '[]'::jsonb)
    into identities from private.ranked_snapshots where season_id = p_season;
  insert into private.ranked_audit(actor, season_id, action, details)
    values (auth.uid(), p_season, 'csv_export', jsonb_build_object('count', jsonb_array_length(board->'entries')));
  return board || jsonb_build_object('verification', identities);
end;
$$;

-- Reserve first-of-month IDs for legacy seasons. A custom season has a stable
-- date key separate from its authoritative start and end timestamps.
alter table public.ranked_seasons
  add column custom_schedule boolean not null default false,
  drop constraint ranked_seasons_id_check,
  add constraint ranked_season_id_kind check ((extract(day from id) <> 1) = custom_schedule);
alter table private.official_ranked_seasons drop constraint official_ranked_seasons_season_id_check;
alter table public.arena_time_matches
  add column ranked_season_id date references public.ranked_seasons(id);

update public.ranked_seasons
set ranking_rules = jsonb_set(ranking_rules, '{daily_pair_cap}', '20')
where finalized_at is null and ends_at > private.ranked_clock();

create or replace function private.sync_ranked_seasons() returns date
language plpgsql set search_path = '' as $$
declare
  stamp timestamptz; monthly_through date; legacy_through date; next_month date; selected date;
  s record; cfg jsonb; approved boolean;
begin
  -- Rollover does not take match locks. Match settlement takes them first.
  perform pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season', 0));
  stamp := private.ranked_clock();
  select least(private.ranked_month(stamp), private.ranked_month(min(o.declared_at)))
    into monthly_through
    from private.official_ranked_seasons o
    join public.ranked_seasons season on season.id = o.season_id and season.custom_schedule;
  -- A legacy countdown queued before scheduling may cross a month boundary.
  if monthly_through < private.ranked_month(stamp) then
    select private.ranked_month(max(started_at)) into legacy_through from public.arena_time_matches
    where ranked_season_id is null and finalized_at is null
      and status in ('countdown', 'active') and started_at <= stamp
      and started_at >= (monthly_through + interval '1 month')::timestamp at time zone 'Asia/Seoul';
    monthly_through := greatest(monthly_through, legacy_through);
  end if;
  select coalesce((max(id) + interval '1 month')::date, monthly_through) into next_month
    from public.ranked_seasons where not custom_schedule;
  select to_jsonb(p) - 'singleton' - 'teacher_approved', p.teacher_approved
    into cfg, approved from private.ranked_policy p;
  while next_month <= monthly_through loop
    insert into public.ranked_seasons(id, starts_at, ends_at, reward_policy, ranking_rules, policy_approved)
    values (next_month, next_month::timestamp at time zone 'Asia/Seoul',
      (next_month + interval '1 month')::timestamp at time zone 'Asia/Seoul', cfg,
      '{"initial_rp":1000,"placement_matches":5,"k_factor":24,"daily_pair_cap":20,"season_pair_cap":null}',
      next_month = private.ranked_month(stamp) and approved)
    on conflict do nothing;
    next_month := (next_month + interval '1 month')::date;
  end loop;

  for s in
    select candidate.* from public.ranked_seasons candidate
    where candidate.finalized_at is null and candidate.ends_at <= stamp
      and not exists (
        select 1 from public.arena_time_matches match
        where match.finalized_at is null and match.status in ('countdown', 'active')
          and match.started_at >= candidate.starts_at and match.started_at < candidate.ends_at
          and (match.ranked_season_id = candidate.id
            or (match.ranked_season_id is null and not candidate.custom_schedule))
      )
    order by candidate.id for update of candidate
  loop
    insert into private.ranked_snapshots(season_id, user_id, rank, standing, real_name, email)
      select s.id, r.user_id, r.rank, r.standing, p.real_name, p.email
      from private.ranked_standings(s.id) r join public.profiles p on p.id = r.user_id;
    update public.ranked_seasons set finalized_at = stamp where id = s.id;
    insert into private.ranked_audit(season_id, action, details)
      values (s.id, 'finalized', jsonb_build_object('cutoff', s.ends_at, 'policy', s.reward_policy));
  end loop;

  select id into selected from public.ranked_seasons where custom_schedule
  order by case when starts_at <= stamp and stamp < ends_at then 0 when starts_at > stamp then 1 else 2 end,
           case when starts_at > stamp then starts_at end,
           starts_at desc
  limit 1;
  return coalesce(selected, monthly_through);
end;
$$;

create function public.ranked_schedule_official(
  p_season date, p_start timestamptz, p_end timestamptz, p_reason text
) returns date language plpgsql security definer set search_path = '' as $$
declare
  stamp timestamptz; season_key date; start_day date; current_schedule public.ranked_seasons%rowtype;
begin
  perform private.assert_ranked_admin();
  perform private.ranked_reason(p_reason);
  perform pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season', 0));
  stamp := private.ranked_clock();
  start_day := (p_start at time zone 'Asia/Seoul')::date;
  if p_start is null or p_end is null or not isfinite(p_start) or not isfinite(p_end)
    or start_day < date '2000-01-01' or start_day >= date '2100-01-01'
    or p_start <= stamp or p_end <= p_start then
    raise exception 'Choose a future start and a later end.' using errcode = 'P0001';
  end if;
  if p_season is not null then
    select * into current_schedule from public.ranked_seasons where id = p_season;
    if not found or not current_schedule.custom_schedule or current_schedule.starts_at <= stamp then
      raise exception 'Only an upcoming custom season can be edited.' using errcode = 'P0001';
    end if;
  end if;
  if exists (
    select 1 from public.ranked_seasons s
    where s.custom_schedule and s.id is distinct from p_season
      and s.starts_at < p_end and p_start < s.ends_at
  ) then
    raise exception 'The schedule overlaps another official season.' using errcode = 'P0001';
  end if;

  if p_season is null then
    select (private.ranked_month(p_start) + day_offset) into season_key
    from generate_series(1, extract(day from (private.ranked_month(p_start) + interval '1 month - 1 day'))::integer - 1) offsets(day_offset)
    where not exists (
      select 1 from public.ranked_seasons s where s.id = private.ranked_month(p_start) + day_offset
    )
    order by (private.ranked_month(p_start) + day_offset = start_day) desc, day_offset
    limit 1;
    if season_key is null then
      raise exception 'This start month has no available season IDs.' using errcode = 'P0001';
    end if;
    insert into public.ranked_seasons(id, starts_at, ends_at, reward_policy, ranking_rules, policy_approved, custom_schedule)
    values (season_key, p_start, p_end, '{"top_places":3,"minimum_matches":10,"minimum_opponents":2,"version":1}',
      '{"initial_rp":1000,"placement_matches":5,"k_factor":24,"daily_pair_cap":20,"season_pair_cap":null}', false, true);
    insert into private.official_ranked_seasons(season_id, declared_at, declared_by)
      values (season_key, stamp, auth.uid());
  else
    season_key := p_season;
    update public.ranked_seasons set starts_at = p_start, ends_at = p_end where id = season_key;
  end if;
  insert into private.ranked_audit(actor, season_id, action, details)
  values (auth.uid(), season_key, 'official_season_scheduled',
    jsonb_build_object('previous_start', current_schedule.starts_at, 'previous_end', current_schedule.ends_at,
      'starts_at', p_start, 'ends_at', p_end, 'reason', btrim(p_reason)));
  return season_key;
end;
$$;
revoke all on function public.ranked_schedule_official(date,timestamptz,timestamptz,text)
  from public, anon, authenticated, service_role;
grant execute on function public.ranked_schedule_official(date,timestamptz,timestamptz,text) to authenticated;

-- Check both entry points that create a countdown (ready and rematch), plus
-- new queues and queue pairing. Existing countdowns and active games can run.
create function private.guard_ranked_schedule() returns trigger
language plpgsql set search_path = '' as $$
declare stamp timestamptz; season_key date;
begin
  if new.status not in ('waiting', 'ready', 'countdown') then return new; end if;
  if tg_op = 'UPDATE' and old.status = new.status then return new; end if;

  perform pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season', 0));
  if not exists(select 1 from public.ranked_seasons where custom_schedule) then return new; end if;
  stamp := private.arena_time_now();
  select id into season_key from public.ranked_seasons
  where custom_schedule and finalized_at is null and starts_at <= stamp and stamp < ends_at
    and (new.status <> 'countdown' or (new.started_at >= starts_at and new.started_at < ends_at));
  if season_key is null then
    raise exception 'Ranked matchmaking is closed outside the scheduled season window.' using errcode = 'P0203';
  end if;
  new.ranked_season_id := season_key;
  return new;
end;
$$;
revoke all on function private.guard_ranked_schedule() from public, anon, authenticated, service_role;
create trigger guard_ranked_schedule
before insert or update of status on public.arena_time_matches
for each row execute function private.guard_ranked_schedule();

create function private.ranked_eligible_students(p_season date) returns setof uuid
language sql stable set search_path = '' as $$
  select r.user_id
  from public.ranked_seasons s
  cross join lateral (
    select user_id, rank, standing from private.ranked_snapshots
      where season_id = s.id and s.finalized_at is not null
    union all
    select user_id, rank, standing from private.ranked_standings(s.id)
      where s.finalized_at is null
  ) r
  join public.profiles p on p.id = r.user_id and p.role = 'student'
  where s.id = p_season and private.ranked_participated(p_season, r.standing)
  order by r.rank
  limit 3;
$$;
revoke all on function private.ranked_eligible_students(date) from public, anon, authenticated, service_role;

create or replace function private.ranked_eligible(p_season date, p_standing jsonb) returns boolean
language sql stable set search_path = '' as $$
  select case when s.custom_schedule then exists (
    select 1 from private.ranked_eligible_students(p_season) as eligible(user_id)
    where eligible.user_id = (p_standing->>'user_id')::uuid
  ) else coalesce((p_standing->>'rank')::integer <= (s.reward_policy->>'top_places')::integer
    and private.ranked_participated(p_season, p_standing), false) end
  from public.ranked_seasons s where s.id = p_season;
$$;

create function private.ranked_phase(p_start timestamptz, p_end timestamptz, p_final timestamptz, p_at timestamptz)
returns text language sql immutable set search_path = '' as $$
  select case when p_final is not null then 'finalized'
              when p_at < p_start then 'scheduled'
              when p_at < p_end then 'live'
              else 'finalizing' end;
$$;
revoke all on function private.ranked_phase(timestamptz,timestamptz,timestamptz,timestamptz)
  from public, anon, authenticated, service_role;

-- Apply targeted changes to the installed function bodies. Fail the migration
-- if any expected integration point differs from the audited release.
do $$
declare definition text; anchor text;
begin
  definition := pg_get_functiondef('private.record_arena_ranked(uuid,text,uuid)'::regprocedure);
  anchor := $old$active_month:=private.sync_ranked_seasons();stamp:=private.ranked_clock();
 if private.ranked_month(stamp)<>active_month then
  active_month:=private.sync_ranked_seasons();stamp:=private.ranked_clock();
 end if;
 season:=case when m.started_at<=private.arena_time_now() then private.ranked_month(m.started_at) else active_month end;$old$;
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected ranked attribution definition'; end if;
  definition := replace(definition, 'season date; active_month date;', 'season date;');
  execute replace(definition, anchor, $new$perform private.sync_ranked_seasons();stamp:=private.ranked_clock();
 season:=coalesce(m.ranked_season_id,private.ranked_month(
   case when m.started_at<=private.arena_time_now() then m.started_at else stamp end));$new$);

  definition := pg_get_functiondef('private.arena_time_finish(uuid,text,uuid)'::regprocedure);
  anchor := 'if private.ranked_month(m.started_at)<private.ranked_month(private.ranked_clock()) then';
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected ranked settlement definition'; end if;
  execute replace(definition, anchor, $new$if private.ranked_month(m.started_at)<private.ranked_month(private.ranked_clock())
   or exists(select 1 from public.ranked_seasons s where s.id=m.ranked_season_id and s.ends_at<=private.ranked_clock()) then$new$);

  definition := pg_get_functiondef('public.ranked_configure(integer,integer,integer,boolean,text)'::regprocedure);
  anchor := 'where id=active and finalized_at is null and ends_at>private.ranked_clock()';
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected ranked policy definition'; end if;
  execute replace(definition, anchor, anchor || ' and not custom_schedule');

  -- Clearing a finding can promote a higher-ranked student and displace a
  -- previously approved candidate. Record any resulting revocation.
  definition := pg_get_functiondef('public.ranked_integrity_review(date,uuid,boolean,text)'::regprocedure);
  anchor := $old$perform public.ranked_review(p_season,p_user,'rejected',left('Approval revoked: '||btrim(p_reason),500));
 end if;$old$;
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected integrity review definition'; end if;
  execute replace(definition, anchor, anchor || $new$
 if exists(select 1 from public.ranked_seasons where id=p_season and custom_schedule and finalized_at is not null) then
  with eligible as materialized (
   select private.ranked_eligible_students(p_season) as user_id
  ), revoked as (
   update private.ranked_reviews review
   set decision='rejected', reason=left('Approval revoked after eligibility changed: '||btrim(p_reason),500),
       reviewer=auth.uid(), updated_at=private.ranked_clock()
   where review.season_id=p_season and review.decision='approved'
     and not exists(select 1 from eligible where eligible.user_id=review.user_id)
   returning review.user_id, review.reason
  )
  insert into private.ranked_audit(actor,season_id,user_id,action,details)
   select auth.uid(),p_season,user_id,'reward_review',
    jsonb_build_object('before',jsonb_build_object('decision','approved'),
                       'after',jsonb_build_object('decision','rejected','reason',reason))
   from revoked;
 end if;$new$);

  definition := pg_get_functiondef('public.ranked_declare_official(date,text)'::regprocedure);
  anchor := 'stamp:=private.ranked_clock();';
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected official declaration definition'; end if;
  execute replace(definition, anchor, anchor || $new$
 if exists(select 1 from public.ranked_seasons where custom_schedule) then
   raise exception 'Use a custom schedule for new official seasons.' using errcode = 'P0001';
 end if;$new$);

  definition := pg_get_functiondef('public.ranked_board(date)'::regprocedure);
  anchor := 'rows jsonb;';
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected ranked board declaration'; end if;
  definition := replace(definition, anchor, anchor || ' stamp timestamptz; eligible_students uuid[];');
  anchor := 'with standings as (';
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected ranked board standings'; end if;
  definition := replace(definition, anchor, $new$stamp:=private.ranked_clock();
 if meta.custom_schedule then
  eligible_students:=array(select private.ranked_eligible_students(chosen));
 end if;
 with standings as ($new$);
  anchor := 'private.ranked_eligible(chosen,s.standing)';
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected ranked board eligibility'; end if;
  definition := replace(definition, anchor, $new$case when meta.custom_schedule
    then (s.standing->>'user_id')::uuid = any(eligible_students)
    else private.ranked_eligible(chosen,s.standing) end$new$);
  anchor := $old$'season',to_jsonb(meta)$old$;
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected ranked board season projection'; end if;
  definition := replace(definition, anchor, anchor || $new$||jsonb_build_object(
   'phase',private.ranked_phase(meta.starts_at,meta.ends_at,meta.finalized_at,stamp))$new$);
  anchor := $old$'finalized',finalized_at is not null) order by id desc$old$;
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected ranked season list definition'; end if;
  execute replace(definition, anchor, $new$'finalized',finalized_at is not null,
     'starts_at',starts_at,'phase',private.ranked_phase(starts_at,ends_at,finalized_at,stamp))
     order by starts_at desc,id desc$new$);

  definition := pg_get_functiondef('public.ranked_admin_board(date)'::regprocedure);
  anchor := $old$return board||jsonb_build_object($old$;
  if strpos(definition, anchor) = 0 then raise exception 'Unexpected admin season projection'; end if;
  execute replace(definition, anchor, anchor || $new$
  'identities',coalesce((
    select jsonb_object_agg(p.id, p.real_name) from public.profiles p
    join private.ranked_players r on r.user_id=p.id and r.season_id=chosen and r.matches>0
    where p.real_name is not null and board->'season'->>'finalized_at' is null
  ),'{}'::jsonb),
  'custom_scheduling',exists(select 1 from public.ranked_seasons where custom_schedule),$new$);
end;
$$;

-- One expired match per invocation keeps match -> profile -> season locking
-- identical to the interactive settlement and lets concurrent traffic finish.
create function private.close_ranked_seasons() returns void
language plpgsql set search_path = '' as $$
declare stamp timestamptz := private.ranked_clock(); expired_match uuid;
begin
  if not exists (
    select 1 from public.ranked_seasons where custom_schedule and finalized_at is null and ends_at <= stamp
  ) then return; end if;
  select m.id into expired_match
  from public.arena_time_matches m
  join public.ranked_seasons s on s.id = m.ranked_season_id
  where s.custom_schedule and s.finalized_at is null and s.ends_at <= stamp
    and m.finalized_at is null and m.status in ('countdown', 'active')
    and m.ends_at <= private.arena_time_now()
  order by m.ends_at, m.id limit 1 for update of m skip locked;
  if expired_match is not null then perform private.arena_time_settle(expired_match); end if;
  perform private.sync_ranked_seasons();
end;
$$;
revoke all on function private.close_ranked_seasons() from public, anon, authenticated, service_role;

commit;
