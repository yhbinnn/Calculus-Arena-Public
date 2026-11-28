-- Additive progression and consent-based rematches. No historical XP/badge backfill.
-- Existing completed results and rating rules are preserved.
begin;

alter table public.profiles
  add column total_xp integer not null default 0 check (total_xp >= 0),
  add column equipped_title_id text;

create table public.user_achievements (
  user_id uuid not null references public.profiles(id) on delete cascade,
  achievement_id text not null check (achievement_id in ('first_blood','perfect_run','hot_streak','rival','speed_demon')),
  unlocked_at timestamptz not null default clock_timestamp(),
  primary key (user_id,achievement_id)
);
-- Even trusted writes cannot equip a different user's unlock.
alter table public.profiles add constraint profile_equipped_title_unlocked
  foreign key (id,equipped_title_id) references public.user_achievements(user_id,achievement_id);

create table public.battle_rematch_requests (
  source_match_id uuid primary key references public.battle_matches(id),
  requester_id uuid not null references public.profiles(id),
  opponent_id uuid not null references public.profiles(id),
  status text not null default 'requested' check (status in ('requested','accepted','declined','expired')),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null default clock_timestamp()+interval '60 seconds',
  accepted_match_id uuid unique references public.battle_matches(id),
  check (requester_id <> opponent_id),
  check (expires_at > created_at),
  check ((status='accepted') = (accepted_match_id is not null)),
  check (accepted_match_id is null or accepted_match_id <> source_match_id)
);
create index battle_rematch_requester on public.battle_rematch_requests(requester_id);
create index battle_rematch_opponent on public.battle_rematch_requests(opponent_id);
alter table public.user_achievements enable row level security;
alter table public.battle_rematch_requests enable row level security;
revoke all on public.user_achievements,public.battle_rematch_requests from public,anon,authenticated,service_role;
grant select on public.user_achievements,public.battle_rematch_requests to authenticated;
create policy achievements_read_own on public.user_achievements for select to authenticated
  using (user_id=(select auth.uid()) and (select public.is_approved_student())
    and exists(select 1 from public.profiles me where me.id=(select auth.uid()) and me.onboarding_completed));
create policy rematch_members_read on public.battle_rematch_requests for select to authenticated
  using ((select public.battle_is_member(source_match_id)));

create function private.battle_level(p_xp integer) returns integer
language sql immutable set search_path='' as $$
  select case when p_xp>=1400 then 5 when p_xp>=900 then 4 when p_xp>=500 then 3 when p_xp>=200 then 2 else 1 end;
$$;

-- Canonical head-to-head projection over the existing authoritative completed matches.
-- No duplicate pair table, counter drift or retroactive result/XP mutation.
create function private.battle_rivalry(p_a uuid,p_b uuid) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('player_a',least(p_a,p_b),'player_b',greatest(p_a,p_b),
    'wins_a',count(*) filter(where m.winner_user_id=least(p_a,p_b)),
    'wins_b',count(*) filter(where m.winner_user_id=greatest(p_a,p_b)),
    'draws',count(*) filter(where m.winner_user_id is null),
    'total_matches',count(*),'last_played',max(m.completed_at))
  from public.battle_matches m
  join public.battle_match_players a on a.match_id=m.id and a.user_id=p_a
  join public.battle_match_players b on b.match_id=m.id and b.user_id=p_b
  where m.status='completed' and m.result_finalized and p_a<>p_b;
$$;

-- Only called inside the existing finalizer's once-only locked transaction.
create function private.award_battle_progression(p_match_id uuid) returns jsonb
language plpgsql set search_path='' as $$
declare
  m public.battle_matches%rowtype; p record; answer record;
  rival jsonb; entries jsonb:='{}'::jsonb; earned integer; xp_before integer;
  momentum integer; best_momentum integer; newly text[]; badge text; eligible text[];
begin
  select * into strict m from public.battle_matches where id=p_match_id;
  if not m.result_finalized or m.status<>'completed' then raise exception 'Completion required'; end if;
  select private.battle_rivalry(min(user_id::text)::uuid,max(user_id::text)::uuid)
    into rival from public.battle_match_players where match_id=p_match_id;
  for p in select pr.*, (entry->>'correct')::integer as correct,
      (entry->>'elapsed_ms')::bigint as elapsed_ms
    from jsonb_array_elements(m.result->'players') entry
    join public.profiles pr on pr.id=(entry->>'user_id')::uuid order by pr.id
  loop
    xp_before:=p.total_xp;
    earned:=50+case when m.winner_user_id=p.id then 25 else 0 end+case when p.correct=5 then 25 else 0 end;
    update public.profiles set total_xp=total_xp+earned where id=p.id;
    momentum:=0;best_momentum:=0;
    for answer in select a.is_correct from unnest(m.question_ids) with ordinality q(id,ord)
      join private.battle_answers a on a.question_id=q.id and a.match_id=p_match_id and a.user_id=p.id order by q.ord
    loop
      momentum:=case when answer.is_correct then momentum+1 else 0 end;
      best_momentum:=greatest(best_momentum,momentum);
    end loop;
    eligible:=array[]::text[];newly:=array[]::text[];
    if p.wins>=1 then eligible:=array_append(eligible,'first_blood'); end if;
    if p.correct=5 then eligible:=array_append(eligible,'perfect_run'); end if;
    if p.current_streak>=3 then eligible:=array_append(eligible,'hot_streak'); end if;
    if (rival->>'total_matches')::integer>=3 then eligible:=array_append(eligible,'rival'); end if;
    if m.winner_user_id=p.id and
      (select count(distinct(entry->>'correct')) from jsonb_array_elements(m.result->'players') entry)=1
      then eligible:=array_append(eligible,'speed_demon'); end if;
    foreach badge in array eligible loop
      insert into public.user_achievements(user_id,achievement_id) values(p.id,badge) on conflict do nothing;
      if found then newly:=array_append(newly,badge); end if;
    end loop;
    entries:=entries||jsonb_build_object(p.id::text,jsonb_build_object(
      'xp_earned',earned,'xp_before',xp_before,'total_xp',xp_before+earned,
      'level_before',private.battle_level(xp_before),'level_after',private.battle_level(xp_before+earned),
      'max_momentum',best_momentum,'new_achievements',to_jsonb(newly)));
  end loop;
  return jsonb_build_object('progression',entries,'rivalry',rival);
end;
$$;

create function public.get_player_progression(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
  select jsonb_build_object('total_xp',p.total_xp,'equipped_title_id',p.equipped_title_id,
    'achievements',coalesce((select jsonb_agg(jsonb_build_object('achievement_id',a.achievement_id,'unlocked_at',a.unlocked_at) order by a.unlocked_at,a.achievement_id)
      from public.user_achievements a where a.user_id=p.id),'[]'::jsonb))
  from public.profiles p where p.id=p_id and p.onboarding_completed and private.is_school_identity(p.id)
    and public.is_approved_student()
    and exists(select 1 from public.profiles me where me.id=auth.uid() and me.onboarding_completed);
$$;

create function public.equip_profile_title(p_title_id text) returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.is_approved_student() then raise exception 'School access required' using errcode='42501'; end if;
  perform id from public.profiles where id=auth.uid() and onboarding_completed for update;
  if not found then raise exception 'Profile unavailable' using errcode='42501'; end if;
  if p_title_id is not null and not exists(select 1 from public.user_achievements where user_id=auth.uid() and achievement_id=p_title_id) then
    raise exception 'Title is locked' using errcode='42501';
  end if;
  update public.profiles set equipped_title_id=p_title_id where id=auth.uid();
end;
$$;

-- All rematch mutations share normal matchmaking's lock, preventing queue/rematch races.
create function public.battle_rematch(p_user_id uuid,p_match_id uuid,p_action text) returns uuid
language plpgsql security definer set search_path='' as $$
declare m public.battle_matches%rowtype; r public.battle_rematch_requests%rowtype; peer uuid; new_id uuid;
begin
  perform private.assert_battle_student(p_user_id);
  if p_action is null or p_action not in ('request','accept','decline') then raise exception 'Invalid rematch action' using errcode='22023'; end if;
  if not exists(select 1 from public.battle_match_players where match_id=p_match_id and user_id=p_user_id) then
    raise exception 'Match access denied' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));
  select * into strict m from public.battle_matches where id=p_match_id for update;
  if m.status<>'completed' or not m.result_finalized then raise exception 'Completed match required' using errcode='P0001'; end if;
  select user_id into strict peer from public.battle_match_players where match_id=p_match_id and user_id<>p_user_id;
  perform private.assert_battle_student(peer);
  select * into r from public.battle_rematch_requests where source_match_id=p_match_id for update;
  if r.source_match_id is null then
    if p_action<>'request' then raise exception 'No rematch request' using errcode='P0001'; end if;
    if exists(select 1 from public.battle_match_players where user_id in(p_user_id,peer) and is_current) then
      raise exception 'A participant already has a current match' using errcode='P0001';
    end if;
    insert into public.battle_rematch_requests(source_match_id,requester_id,opponent_id)
      values(p_match_id,p_user_id,peer);
    return p_match_id;
  end if;
  if r.status='accepted' then return r.accepted_match_id; end if;
  if r.status in ('declined','expired') then return p_match_id; end if;
  if clock_timestamp()>=r.expires_at then
    update public.battle_rematch_requests set status='expired' where source_match_id=p_match_id;
    return p_match_id;
  end if;
  if p_user_id=r.requester_id then
    if p_action='request' then return p_match_id; end if;
    raise exception 'Only the opponent can respond' using errcode='42501';
  end if;
  if p_user_id<>r.opponent_id then raise exception 'Rematch access denied' using errcode='42501'; end if;
  if p_action='decline' then
    update public.battle_rematch_requests set status='declined' where source_match_id=p_match_id;
    return p_match_id;
  end if;
  -- Opponent pressing Rematch is mutual consent, including simultaneous request clicks.
  if exists(select 1 from public.battle_match_players where user_id in(p_user_id,peer) and is_current) then
    raise exception 'A participant already has a current match' using errcode='P0001';
  end if;
  insert into public.battle_matches(status,started_at,revision) values('countdown',clock_timestamp()+interval '4 seconds',1) returning id into new_id;
  insert into public.battle_match_players(match_id,user_id,player_slot) values
    (new_id,r.requester_id,1),(new_id,r.opponent_id,2);
  update public.battle_rematch_requests set status='accepted',accepted_match_id=new_id where source_match_id=p_match_id;
  return new_id;
end;
$$;

create or replace function public.battle_snapshot(p_user_id uuid,p_match_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m public.battle_matches%rowtype; v_id uuid; peer uuid; r public.battle_rematch_requests%rowtype;
begin
  perform private.assert_battle_student(p_user_id);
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

revoke all on function private.battle_level(integer),private.battle_rivalry(uuid,uuid),private.award_battle_progression(uuid) from public,anon,authenticated,service_role;
revoke all on function public.get_player_progression(uuid),public.equip_profile_title(text) from public,anon,authenticated,service_role;
grant execute on function public.get_player_progression(uuid),public.equip_profile_title(text) to authenticated;
revoke all on function public.battle_rematch(uuid,uuid,text),public.battle_snapshot(uuid,uuid) from public,anon,authenticated,service_role;
grant execute on function public.battle_rematch(uuid,uuid,text),public.battle_snapshot(uuid,uuid) to service_role;

do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.battle_rematch_requests;
  end if;
end; $$;

create or replace function private.finalize_battle(p_match_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  m public.battle_matches%rowtype;
  a public.battle_match_players%rowtype; b public.battle_match_players%rowtype;
  ca integer; cb integer; ta bigint; tb bigint; winner uuid;
  before_a integer; before_b integer; after_a integer; after_b integer;
  payload jsonb;
begin
  select * into strict m from public.battle_matches where id=p_match_id for update;
  if m.result_finalized then return; end if;
  if m.status<>'active' then raise exception 'Match is not active'; end if;
  select * into a from public.battle_match_players where match_id=p_match_id and player_slot=1;
  select * into b from public.battle_match_players where match_id=p_match_id and player_slot=2;
  if a.finished_at is null or b.finished_at is null then return; end if;
  select count(*) filter(where is_correct) into ca from private.battle_answers where match_id=p_match_id and user_id=a.user_id;
  select count(*) filter(where is_correct) into cb from private.battle_answers where match_id=p_match_id and user_id=b.user_id;
  ta:=floor(extract(epoch from (a.finished_at-m.started_at))*1000)::bigint;
  tb:=floor(extract(epoch from (b.finished_at-m.started_at))*1000)::bigint;
  -- Accuracy first; at equal accuracy, finishes within 100ms are a draw.
  if ca>cb then winner:=a.user_id;
  elsif cb>ca then winner:=b.user_id;
  elsif abs(ta-tb)<=100 then winner:=null;
  elsif ta<tb then winner:=a.user_id;
  else winner:=b.user_id; end if;
  -- Deterministic lock order also protects profile RPCs racing with finalization.
  perform id from public.profiles where id in(a.user_id,b.user_id) order by id for update;
  select rating into before_a from public.profiles where id=a.user_id;
  select rating into before_b from public.profiles where id=b.user_id;
  update public.profiles set
    rating=greatest(0,rating+case when winner is null then 0 when id=winner then 15 else -15 end),
    wins=wins+case when id=winner then 1 else 0 end,
    losses=losses+case when winner is not null and id<>winner then 1 else 0 end,
    best_streak=greatest(best_streak,case when id=winner then current_streak+1 else 0 end),
    current_streak=case when id=winner then current_streak+1 else 0 end
    where id in(a.user_id,b.user_id);
  select rating into after_a from public.profiles where id=a.user_id;
  select rating into after_b from public.profiles where id=b.user_id;
  payload:=jsonb_build_object('winner',winner,'players',jsonb_build_array(
    jsonb_build_object('user_id',a.user_id,'correct',ca,'elapsed_ms',ta,'rating_before',before_a,'rating_after',after_a),
    jsonb_build_object('user_id',b.user_id,'correct',cb,'elapsed_ms',tb,'rating_before',before_b,'rating_after',after_b)),
    'questions',(select jsonb_agg(jsonb_build_object('id',q.id,'correctness',(
      select jsonb_object_agg(x.user_id::text,x.is_correct) from private.battle_answers x
      where x.match_id=p_match_id and x.question_id=q.id)) order by q.ord)
      from unnest(m.question_ids) with ordinality q(id,ord)));
  update public.battle_matches set status='completed',completed_at=clock_timestamp(),result_finalized=true,
    winner_user_id=winner,result=payload,revision=revision+1 where id=p_match_id;
  update public.battle_match_players set is_current=false where match_id=p_match_id;
  -- Extend the same atomic/idempotent finalization; rating logic above is unchanged.
  update public.battle_matches set result=result||private.award_battle_progression(p_match_id) where id=p_match_id;
end;
$$;
revoke all on function private.finalize_battle(uuid) from public,anon,authenticated,service_role;


commit;
