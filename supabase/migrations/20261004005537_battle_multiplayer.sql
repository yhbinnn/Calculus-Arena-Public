-- Additive Battle MVP. Existing Auth, profile and photo policies are unchanged.
-- Answer keys remain in the Next.js server; private submissions never enter Realtime.
create table public.battle_matches (
  id uuid primary key default gen_random_uuid(),
  status text not null default 'waiting' check (status in ('waiting','countdown','active','completed','cancelled')),
  created_at timestamptz not null default clock_timestamp(),
  started_at timestamptz,
  completed_at timestamptz,
  winner_user_id uuid references public.profiles(id),
  result_finalized boolean not null default false,
  revision bigint not null default 0 check (revision >= 0),
  question_ids text[] not null default array['battle-q1','battle-q2','battle-q3','battle-q4','battle-q5']
    check (question_ids = array['battle-q1','battle-q2','battle-q3','battle-q4','battle-q5']),
  result jsonb,
  check ((status = 'completed') = result_finalized),
  check ((status = 'completed') = (completed_at is not null)),
  check ((status = 'completed') = (result is not null)),
  check (winner_user_id is null or status = 'completed'),
  check ((status in ('countdown','active','completed')) = (started_at is not null)),
  check (completed_at is null or completed_at >= started_at)
);
create index battle_waiting_queue on public.battle_matches(created_at, id) where status = 'waiting';
create index battle_winner on public.battle_matches(winner_user_id) where winner_user_id is not null;

create table public.battle_match_players (
  match_id uuid not null references public.battle_matches(id),
  user_id uuid not null references public.profiles(id),
  player_slot smallint not null check (player_slot in (1,2)),
  joined_at timestamptz not null default clock_timestamp(),
  submitted_count smallint not null default 0 check (submitted_count between 0 and 5),
  finished_at timestamptz,
  is_current boolean not null default true,
  primary key (match_id,user_id),
  unique (match_id,player_slot),
  check ((submitted_count = 5) = (finished_at is not null))
);
-- Independent of browser timing: a user can occupy exactly one unfinished match.
create unique index battle_one_current_match on public.battle_match_players(user_id) where is_current;
create index battle_player_history on public.battle_match_players(user_id,joined_at desc);

create table private.battle_answers (
  match_id uuid not null,
  user_id uuid not null,
  question_id text not null check (question_id in ('battle-q1','battle-q2','battle-q3','battle-q4','battle-q5')),
  submitted_answer text not null check (length(submitted_answer) between 1 and 64),
  is_correct boolean not null,
  submitted_at timestamptz not null default clock_timestamp(),
  primary key (match_id,user_id,question_id),
  foreign key (match_id,user_id) references public.battle_match_players(match_id,user_id)
);
alter table public.battle_matches enable row level security;
alter table public.battle_match_players enable row level security;
alter table private.battle_answers enable row level security;
revoke all on public.battle_matches, public.battle_match_players from public, anon, authenticated;
revoke all on private.battle_answers from public, anon, authenticated, service_role;
grant select on public.battle_matches, public.battle_match_players to authenticated;

-- Definer avoids recursive membership RLS, and checks the existing trusted OAuth gate.
create function public.battle_is_member(p_match_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select public.is_approved_student()
    and exists(select 1 from public.profiles where id=auth.uid() and onboarding_completed)
    and exists(select 1 from public.battle_match_players where match_id=p_match_id and user_id=auth.uid());
$$;
revoke all on function public.battle_is_member(uuid) from public, anon, authenticated;
grant execute on function public.battle_is_member(uuid) to authenticated;
create policy battle_members_read on public.battle_matches for select to authenticated
  using ((select public.battle_is_member(id)));
create policy battle_players_read on public.battle_match_players for select to authenticated
  using ((select public.battle_is_member(match_id)));

-- Called only by trusted server RPCs after the HTTP layer verifies the current session.
create function private.assert_battle_student(p_user_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_user_id is null or not private.is_school_identity(p_user_id)
    or not exists(select 1 from public.profiles where id=p_user_id and onboarding_completed) then
    raise exception 'School access required' using errcode='42501';
  end if;
end;
$$;
revoke all on function private.assert_battle_student(uuid) from public, anon, authenticated, service_role;

create function public.battle_matchmake(p_user_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_match uuid;
begin
  perform private.assert_battle_student(p_user_id);
  -- Serialize only the short queue pairing operation, including cancellation.
  perform pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));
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

create function public.battle_snapshot(p_user_id uuid,p_match_id uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_match public.battle_matches%rowtype; v_id uuid;
begin
  perform private.assert_battle_student(p_user_id);
  if p_match_id is null then
    select match_id into v_id from public.battle_match_players
      where user_id=p_user_id order by is_current desc,joined_at desc,match_id limit 1;
  else v_id:=p_match_id; end if;
  if v_id is null then return jsonb_build_object('server_now',clock_timestamp(),'match',null,'players','[]'::jsonb); end if;
  if not exists(select 1 from public.battle_match_players where match_id=v_id and user_id=p_user_id) then
    raise exception 'Match access denied' using errcode='42501';
  end if;
  select * into strict v_match from public.battle_matches where id=v_id for update;
  if v_match.status='countdown' and clock_timestamp()>=v_match.started_at then
    update public.battle_matches set status='active',revision=revision+1 where id=v_id returning * into v_match;
  end if;
  return jsonb_build_object('server_now',clock_timestamp(),'match',to_jsonb(v_match),
    'players',(select jsonb_agg(to_jsonb(p) order by player_slot) from public.battle_match_players p where match_id=v_id));
end;
$$;

create function public.battle_cancel_queue(p_user_id uuid,p_match_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  perform private.assert_battle_student(p_user_id);
  perform pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));
  if not exists(select 1 from public.battle_match_players where match_id=p_match_id and user_id=p_user_id) then
    raise exception 'Match access denied' using errcode='42501';
  end if;
  select status into strict v_status from public.battle_matches where id=p_match_id for update;
  -- If someone joined first, preserve their valid match and let the client restore it.
  if v_status='waiting' then
    update public.battle_matches set status='cancelled',revision=revision+1 where id=p_match_id;
    update public.battle_match_players set is_current=false where match_id=p_match_id;
  end if;
  return p_match_id;
end;
$$;

create function private.finalize_battle(p_match_id uuid) returns void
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
end;
$$;
revoke all on function private.finalize_battle(uuid) from public,anon,authenticated,service_role;

-- Correctness is supplied exclusively by the server-only grader. Browser roles cannot execute this RPC.
create function public.battle_submit_answer(p_user_id uuid,p_match_id uuid,p_question_id text,p_submitted_answer text,p_is_correct boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare m public.battle_matches%rowtype; p public.battle_match_players%rowtype; stamp timestamptz;
begin
  perform private.assert_battle_student(p_user_id);
  -- Reject outsiders before locking/revealing existence of a match. Re-read progress after the lock.
  if not exists(select 1 from public.battle_match_players where match_id=p_match_id and user_id=p_user_id) then
    raise exception 'Match access denied' using errcode='42501';
  end if;
  select * into strict m from public.battle_matches where id=p_match_id for update;
  select * into p from public.battle_match_players where match_id=p_match_id and user_id=p_user_id;
  if p.user_id is null then raise exception 'Match access denied' using errcode='42501'; end if;
  if m.status='countdown' and clock_timestamp()>=m.started_at then
    update public.battle_matches set status='active',revision=revision+1 where id=p_match_id;
    m.status:='active';
  end if;
  if m.status<>'active' then raise exception 'Match is not active' using errcode='P0001'; end if;
  if p.submitted_count>=5 or m.question_ids[p.submitted_count+1]<>p_question_id then
    raise exception 'Question already answered or out of order' using errcode='P0001';
  end if;
  if p_submitted_answer is null or length(p_submitted_answer) not between 1 and 64 or p_is_correct is null then
    raise exception 'Invalid answer';
  end if;
  stamp:=clock_timestamp();
  insert into private.battle_answers(match_id,user_id,question_id,submitted_answer,is_correct,submitted_at)
    values(p_match_id,p_user_id,p_question_id,p_submitted_answer,p_is_correct,stamp);
  update public.battle_match_players set submitted_count=submitted_count+1,
    finished_at=case when submitted_count=4 then stamp else null end where match_id=p_match_id and user_id=p_user_id;
  update public.battle_matches set revision=revision+1 where id=p_match_id;
  perform private.finalize_battle(p_match_id);
  return p_match_id;
end;
$$;

revoke all on function public.battle_matchmake(uuid),public.battle_snapshot(uuid,uuid),public.battle_cancel_queue(uuid,uuid),public.battle_submit_answer(uuid,uuid,text,text,boolean) from public,anon,authenticated,service_role;
grant execute on function public.battle_matchmake(uuid),public.battle_snapshot(uuid,uuid),public.battle_cancel_queue(uuid,uuid),public.battle_submit_answer(uuid,uuid,text,text,boolean) to service_role;

-- Only progress and completed correctness are published, never private answers.
do $$
begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime') then
    alter publication supabase_realtime add table public.battle_matches, public.battle_match_players;
  end if;
end;
$$;
