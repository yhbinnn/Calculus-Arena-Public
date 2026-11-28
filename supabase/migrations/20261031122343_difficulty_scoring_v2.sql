-- Scoring V2 only. No question, profile, season, RP or historical score backfill.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create function private.arena_time_scoring_valid(p_rules jsonb,p_ids text[]) returns boolean
language plpgsql immutable set search_path='' as $$
declare points jsonb;
begin
 if p_rules is null or jsonb_typeof(p_rules)<>'object' then return false;end if;
 if not p_rules ? 'scoring_version' then return not p_rules ? 'question_points';end if;
 if p_rules->'scoring_version' is distinct from '2'::jsonb or jsonb_typeof(p_rules->'question_points') is distinct from 'object' then return false;end if;
 points:=p_rules->'question_points';
 if p_ids is null or cardinality(p_ids)=0 or cardinality(p_ids)<>(select count(distinct id) from unnest(p_ids)id)
 or (select count(*) from jsonb_object_keys(points))<>cardinality(p_ids) or not points ?& p_ids then return false;end if;
 return not exists(select 1 from jsonb_each(points) where value not in('100'::jsonb,'150'::jsonb,'200'::jsonb,'250'::jsonb,'300'::jsonb));
end;$$;

create function private.arena_time_scoring_v2(p_rules jsonb,p_ids text[]) returns jsonb
language plpgsql stable set search_path='' as $$
declare frozen jsonb;
begin
 select p_rules||jsonb_build_object('scoring_version',2,'question_points',jsonb_object_agg(q.id,50*(q.difficulty+1))) into frozen
 from private.arena_time_questions q where q.id=any(p_ids);
 if not private.arena_time_scoring_valid(frozen,p_ids) then raise exception 'Invalid scoring deck' using errcode='22023';end if;
 return frozen;
end;$$;

create function private.arena_time_base_points(p_rules jsonb,p_question text) returns integer
language plpgsql immutable set search_path='' as $$
declare points jsonb;
begin
 -- Only ABSENT version means legacy. Unknown/null versions fail closed.
 if p_rules is null then raise exception 'Missing scoring rules' using errcode='22023';end if;
 if not p_rules ? 'scoring_version' then return 100;end if;
 if p_rules->'scoring_version' is distinct from '2'::jsonb then raise exception 'Unsupported scoring version' using errcode='22023';end if;
 points:=p_rules->'question_points'->p_question;
 if points is null or points not in('100'::jsonb,'150'::jsonb,'200'::jsonb,'250'::jsonb,'300'::jsonb) then raise exception 'Missing frozen question score' using errcode='22023';end if;
 return (points#>>'{}')::integer;
end;$$;

alter table private.arena_time_decks add constraint arena_time_frozen_scoring_valid
 check(private.arena_time_scoring_valid(rules,question_ids));
-- NULL on existing submissions is intentional: their original award was 100/0.
alter table private.arena_time_instances add column awarded_points integer
 check(awarded_points is null or (submitted_at is not null and
  ((was_correct and awarded_points in(100,150,200,250,300)) or (not was_correct and awarded_points=0))));

create function private.arena_time_scoring_frozen() returns trigger language plpgsql set search_path='' as $$
begin
 if new.rules->'scoring_version' is distinct from old.rules->'scoring_version'
 or new.rules->'question_points' is distinct from old.rules->'question_points'
 or (old.rules ? 'scoring_version' and new.question_ids is distinct from old.question_ids) then
  raise exception 'Match scoring is frozen' using errcode='22023';
 end if;
 return new;
end;$$;
create trigger arena_time_scoring_frozen before update of rules,question_ids on private.arena_time_decks
 for each row execute function private.arena_time_scoring_frozen();

create function private.arena_time_points_guard() returns trigger language plpgsql set search_path='' as $$
declare rules jsonb; expected integer;
begin
 if old.submitted_at is not null and (new.submitted_at is distinct from old.submitted_at or new.was_correct is distinct from old.was_correct
 or new.awarded_points is distinct from old.awarded_points or new.question_id is distinct from old.question_id or new.submitted_choice is distinct from old.submitted_choice) then
  raise exception 'Submitted answer is immutable' using errcode='22023';
 end if;
 if old.submitted_at is null and new.submitted_at is not null then
  select d.rules into strict rules from private.arena_time_decks d where d.match_id=new.match_id;
  expected:=case when new.was_correct then private.arena_time_base_points(rules,new.question_id) else 0 end;
  if new.awarded_points is distinct from expected then raise exception 'Incorrect awarded points' using errcode='22023';end if;
 end if;
 return new;
end;$$;
create trigger arena_time_points_guard before update of submitted_at,was_correct,awarded_points,question_id,submitted_choice
 on private.arena_time_instances for each row execute function private.arena_time_points_guard();

-- Replace the original fixed-100 CHECK atomically with bounded weighted checks.
do $$
declare name text; amount integer;
begin
 select count(*),min(conname) into amount,name from pg_constraint where conrelid='public.arena_time_players'::regclass and contype='c'
 and replace(pg_get_constraintdef(oid),' ','') like '%score=(correct*100)%';
 if amount<>1 then raise exception 'Expected original score constraint';end if;
 execute format('alter table public.arena_time_players drop constraint %I',name);
end;$$;
alter table public.arena_time_players add constraint arena_time_score_bounds
 check(score>=correct::bigint*100 and score<=correct::bigint*300 and score%50=0);

-- The match lock already serializes answer writes. Verify the authoritative
-- accepted-answer ledger, not a browser-supplied total; legacy remains exact 100.
create function private.arena_time_score_guard() returns trigger language plpgsql set search_path='' as $$
declare rules jsonb; total bigint; right_count bigint; attempts bigint;
begin
 select d.rules into strict rules from private.arena_time_decks d where d.match_id=new.match_id;
 if not rules ? 'scoring_version' then
  if new.score::bigint<>new.correct::bigint*100 then raise exception 'Legacy score mismatch' using errcode='23514';end if;
 else
  if rules->'scoring_version' is distinct from '2'::jsonb then raise exception 'Unsupported scoring version' using errcode='22023';end if;
  select coalesce(sum(awarded_points),0),count(*) filter(where was_correct),count(*) into total,right_count,attempts
   from private.arena_time_instances where match_id=new.match_id and user_id=new.user_id and submitted_at is not null;
  if new.score<>total or new.correct<>right_count or new.attempted<>attempts then raise exception 'Score ledger mismatch' using errcode='23514';end if;
 end if;
 return new;
end;$$;
create trigger arena_time_score_guard before insert or update of score,correct,attempted on public.arena_time_players
 for each row execute function private.arena_time_score_guard();

revoke all on function private.arena_time_scoring_valid(jsonb,text[]),private.arena_time_scoring_v2(jsonb,text[]),private.arena_time_base_points(jsonb,text),private.arena_time_scoring_frozen(),private.arena_time_points_guard(),private.arena_time_score_guard() from public,anon,authenticated,service_role;

-- Replace guarded, exact fragments of the already-reviewed engine. No changes
-- to question order, timers, penalties, item charges/effects, finalizer or Elo.
do $$
declare signature text; definition text; old_fragment text; new_fragment text;
begin
 foreach signature in array array['public.arena_time_request(uuid,text,jsonb)','private.arena_time_rematch(uuid,uuid,text)'] loop
  definition:=pg_get_functiondef(to_regprocedure(signature));
  old_fragment:=case when signature like 'public.%' then 'insert into private.arena_time_decks values(match,ids,rules);' else 'insert into private.arena_time_decks values(new_id,ids,rules);' end;
  if strpos(definition,old_fragment)=0 or strpos(definition,'publication_status=''published'' and validation_status=''validated''')=0 then raise exception 'Unexpected deck creation definition: %',signature;end if;
  definition:=replace(definition,old_fragment,'rules:=private.arena_time_scoring_v2(rules,ids);'||chr(10)||old_fragment);
  if signature like 'public.%' then
   old_fragment:='-- Expired games are resolved on traffic; this never trusts a browser deadline.';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected request validation definition';end if;
   definition:=replace(definition,old_fragment,$patch$
 if p_action='answer' and (not(p_payload ?& array['match_id','instance_id','choice_id']) or p_payload-array['match_id','instance_id','choice_id']<>'{}'::jsonb) then raise exception 'Unexpected answer fields' using errcode='22023';end if;
$patch$||old_fragment);
   old_fragment:='submitted_choice=choice,was_correct=is_right where id=i.id;';
   new_fragment:='submitted_choice=choice,was_correct=is_right,awarded_points=case when is_right then private.arena_time_base_points(rules,i.question_id) else 0 end where id=i.id;';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected answer ledger definition';end if;
   definition:=replace(definition,old_fragment,new_fragment);
   old_fragment:='score=p.score+case when is_right then 100 else 0 end';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected score definition';end if;
   definition:=replace(definition,old_fragment,'score=p.score+case when is_right then private.arena_time_base_points(rules,i.question_id) else 0 end');
  end if;
  execute definition;
 end loop;
 definition:=pg_get_functiondef('private.arena_time_project(uuid,uuid)'::regprocedure);
 old_fragment:='''difficulty'',q.difficulty,';
 if strpos(definition,old_fragment)=0 then raise exception 'Unexpected question projection';end if;
 definition:=replace(definition,old_fragment,old_fragment||'''base_points'',private.arena_time_base_points((select d.rules from private.arena_time_decks d where d.match_id=p_match),q.id),');
 old_fragment:='''correct'',x.was_correct,';
 if strpos(definition,old_fragment)=0 then raise exception 'Unexpected feedback projection';end if;
 definition:=replace(definition,old_fragment,old_fragment||'''awarded_points'',coalesce(x.awarded_points,case when x.was_correct then 100 else 0 end),');
 old_fragment:='''question'',question,''feedback'',feedback,';
 if strpos(definition,old_fragment)=0 then raise exception 'Unexpected snapshot projection';end if;
 definition:=replace(definition,old_fragment,old_fragment||'''scoring_version'',coalesce((select d.rules->''scoring_version'' from private.arena_time_decks d where d.match_id=p_match),''1''::jsonb),');
 execute definition;
end;$$;
commit;
