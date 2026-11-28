-- Freeze streak scoring for new matches and rematches. Existing ledgers retain
-- their original awards, including matches in progress at migration time.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function private.arena_time_streak(p_match uuid, p_user uuid) returns integer
language sql stable set search_path='' as $$
  select count(*)::integer
  from private.arena_time_instances
  where match_id=p_match and user_id=p_user and was_correct
    and ordinal>coalesce((
      select max(ordinal) from private.arena_time_instances
      where match_id=p_match and user_id=p_user and was_correct=false
    ),-1);
$$;

create function private.arena_time_streak_multiplier(p_streak integer) returns numeric
language sql immutable strict set search_path='' as $$
  select (array[1.0,1.0,1.1,1.3,1.5,1.7,1.9,2.2,2.4,2.7,3.0])[least(p_streak,10)+1];
$$;

revoke all on function private.arena_time_streak(uuid,uuid), private.arena_time_streak_multiplier(integer)
  from public,anon,authenticated,service_role;

alter table private.arena_time_instances drop constraint arena_time_instances_awarded_points_check;
alter table private.arena_time_instances add constraint arena_time_instances_awarded_points_check check
  (awarded_points is null or (submitted_at is not null and
    ((was_correct and awarded_points between 100 and 1800) or (not was_correct and awarded_points=0))));
alter table public.arena_time_players drop constraint arena_time_score_bounds;
alter table public.arena_time_players add constraint arena_time_score_bounds
  check(score>=correct::bigint*100 and score<=correct::bigint*1800);

create or replace function private.arena_time_points_guard() returns trigger
language plpgsql set search_path='' as $$
declare rules jsonb; expected integer; streak_multiplier numeric:=1;
begin
  if old.submitted_at is not null and (new.points_multiplier is distinct from old.points_multiplier
    or new.submitted_at is distinct from old.submitted_at or new.was_correct is distinct from old.was_correct
    or new.awarded_points is distinct from old.awarded_points or new.question_id is distinct from old.question_id
    or new.submitted_choice is distinct from old.submitted_choice) then
    raise exception 'Submitted answer is immutable' using errcode='22023';
  end if;
  if old.submitted_at is null and new.submitted_at is not null then
    select d.rules into strict rules from private.arena_time_decks d where d.match_id=new.match_id;
    new.points_multiplier:=case when (
      select double_points from private.arena_time_state where match_id=new.match_id and user_id=new.user_id
    ) then 2 else 1 end;
    if new.was_correct and rules @> '{"answer_streak":true}'::jsonb then
      streak_multiplier:=private.arena_time_streak_multiplier(private.arena_time_streak(new.match_id,new.user_id)+1);
    end if;
    expected:=case when new.was_correct then
      round(private.arena_time_base_points(rules,new.question_id)*streak_multiplier*new.points_multiplier)::integer
      else 0 end;
    if new.awarded_points is not null and new.awarded_points is distinct from expected then
      raise exception 'Incorrect awarded points' using errcode='22023';
    end if;
    new.awarded_points:=expected;
  end if;
  return new;
end;$$;

-- Keep the existing request, rematch and projection contracts. The match lock
-- serializes submissions and the score guard still checks the accepted ledger.
do $$
declare d text; a text; score_expression text;
begin
  d:=pg_get_functiondef('private.arena_time_scoring_v2(jsonb,text[])'::regprocedure);
  a:='''scoring_version'',2,''question_points'',';
  if strpos(d,a)=0 then raise exception 'Unexpected scoring deck definition';end if;
  execute replace(d,a,'''scoring_version'',2,''answer_streak'',true,''question_points'',');

  d:=pg_get_functiondef('private.arena_time_scoring_frozen()'::regprocedure);
  a:='if new.rules->''scoring_version''';
  if strpos(d,a)=0 then raise exception 'Unexpected scoring freeze definition';end if;
  execute replace(d,a,'if new.rules->''answer_streak'' is distinct from old.rules->''answer_streak'' or new.rules->''scoring_version''');

  d:=pg_get_functiondef('public.arena_time_request(uuid,text,jsonb)'::regprocedure);
  score_expression:=$expr$case when is_right then private.arena_time_base_points(rules,i.question_id)*(case when (select double_points from private.arena_time_state where match_id=match and user_id=p_user_id) then 2 else 1 end) else 0 end$expr$;
  a:='awarded_points='||score_expression||' where id=i.id;';
  if strpos(d,a)=0 or strpos(d,'score=p.score+'||score_expression)=0 then
    raise exception 'Unexpected answer award definition';
  end if;
  d:=replace(d,a,'awarded_points=null where id=i.id returning awarded_points into i.awarded_points;');
  execute replace(d,'score=p.score+'||score_expression,'score=p.score+i.awarded_points');

  d:=pg_get_functiondef('private.arena_time_project(uuid,uuid)'::regprocedure);
  a:='''hasPhoto'',pr.profile_image_path is not null';
  if strpos(d,a)=0 then raise exception 'Unexpected battle player projection';end if;
  d:=replace(d,a,a||$projection$,'streak',streak.count,
    'streak_multiplier',case when streak.enabled then private.arena_time_streak_multiplier(streak.count) else 1 end$projection$);
  a:='join public.profiles pr on pr.id=p.user_id where p.match_id=p_match';
  if strpos(d,a)=0 then raise exception 'Unexpected battle player projection join';end if;
  d:=replace(d,a,$projection$join public.profiles pr on pr.id=p.user_id
    left join private.arena_time_decks deck on deck.match_id=p.match_id
    cross join lateral (select private.arena_time_streak(p.match_id,p.user_id) as count,
      deck.rules @> '{"answer_streak":true}'::jsonb as enabled) streak
    where p.match_id=p_match$projection$);
  a:='(select count(*) from private.arena_time_instances x where x.match_id=p_match and x.user_id=p_user and x.was_correct=true and x.ordinal>coalesce((select max(z.ordinal) from private.arena_time_instances z where z.match_id=p_match and z.user_id=p_user and z.was_correct=false),-1))';
  if strpos(d,a)=0 then raise exception 'Unexpected own streak projection';end if;
  execute replace(d,a,'private.arena_time_streak(p_match,p_user)');
end;$$;

commit;
