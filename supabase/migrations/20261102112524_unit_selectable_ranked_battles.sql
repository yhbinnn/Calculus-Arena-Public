-- Additive unit selection only. NULL means All Units, including historical matches.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table public.arena_time_matches add column unit_scope smallint
 check(unit_scope between 1 and 4);
create index arena_time_waiting_unit_scope on public.arena_time_matches(mode,duration_seconds,unit_scope,created_at,id)
 where status='waiting';

create function private.arena_time_unit_scope_frozen() returns trigger
language plpgsql set search_path='' as $$
begin
 if new.unit_scope is distinct from old.unit_scope then
  raise exception 'Match unit scope is frozen' using errcode='22023';
 end if;
 return new;
end;$$;
revoke all on function private.arena_time_unit_scope_frozen() from public,anon,authenticated,service_role;
create trigger arena_time_unit_scope_frozen before update of unit_scope on public.arena_time_matches
 for each row execute function private.arena_time_unit_scope_frozen();

-- Guard exact anchors so an unexpected engine version aborts instead of overwriting it.
do $$
declare signature text; definition text; old_fragment text; new_fragment text; scope_expression text;
begin
 if to_regprocedure('private.arena_time_scoring_v2(jsonb,text[])') is null then
  raise exception 'Difficulty Scoring V2 must be installed first';
 end if;
 foreach signature in array array['public.arena_time_request(uuid,text,jsonb)','private.arena_time_rematch(uuid,uuid,text)'] loop
  definition:=pg_get_functiondef(to_regprocedure(signature));
  if definition is null or strpos(definition,'rules:=private.arena_time_scoring_v2(rules,ids);')=0 then
   raise exception 'Unexpected scoring engine: %',signature;
  end if;
  scope_expression:=case when signature like 'public.%' then 'v_unit' else 'm.unit_scope' end;
  old_fragment:='where review_hold is null and publication_status=''published'' and validation_status=''validated''';
  new_fragment:=old_fragment||' and unit between 1 and 4 and ('||scope_expression||' is null or unit='||scope_expression||')';
  if strpos(definition,old_fragment)=0 then raise exception 'Unexpected eligibility definition: %',signature;end if;
  definition:=replace(definition,old_fragment,new_fragment);
  if signature like 'public.%' then
   old_fragment:='v_mode text; v_duration integer;';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected request declarations';end if;
   definition:=replace(definition,old_fragment,old_fragment||' v_unit smallint;');
   old_fragment:='-- Expired games are resolved on traffic; this never trusts a browser deadline.';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected request guard';end if;
   definition:=replace(definition,old_fragment,$patch$
 if p_action<>'matchmake' and p_payload ? 'unit_scope' then
  raise exception 'Unit scope is only accepted at matchmaking' using errcode='22023';
 end if;
$patch$||old_fragment);
   old_fragment:='p_payload-array[''mode'',''duration_seconds'']';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected matchmaking payload guard';end if;
   definition:=replace(definition,old_fragment,'p_payload-array[''mode'',''duration_seconds'',''unit_scope'']');
   old_fragment:='v_mode:=p_payload->>''mode'';v_duration:=(p_payload->>''duration_seconds'')::integer;';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected matchmaking settings';end if;
   definition:=replace(definition,old_fragment,old_fragment||$patch$
  if not p_payload ? 'unit_scope' or p_payload->'unit_scope'='"all"'::jsonb then v_unit:=null;
  elsif jsonb_typeof(p_payload->'unit_scope')='number' and p_payload->'unit_scope' in('1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb) then v_unit:=(p_payload->>'unit_scope')::smallint;
  else raise exception 'Invalid unit scope' using errcode='22023';end if;
$patch$);
   old_fragment:='if match is null then'||chr(10)||'   select mt.id into match';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected queue entry';end if;
   definition:=replace(definition,old_fragment,$patch$if match is null then
   if (select count(*) from private.arena_time_questions where review_hold is null and publication_status='published' and validation_status='validated' and unit between 1 and 4 and (v_unit is null or unit=v_unit))<4 then
    raise exception 'Not enough eligible questions for the selected unit (minimum 4)' using errcode='P0201';
   end if;
   select mt.id into match$patch$);
   old_fragment:='mt.mode=v_mode and mt.duration_seconds=v_duration';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected queue partition';end if;
   definition:=replace(definition,old_fragment,old_fragment||' and mt.unit_scope is not distinct from v_unit');
   old_fragment:='insert into public.arena_time_matches(mode,duration_seconds,created_at) values(v_mode,v_duration,private.arena_time_now())';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected match creation';end if;
   definition:=replace(definition,old_fragment,'insert into public.arena_time_matches(mode,duration_seconds,unit_scope,created_at) values(v_mode,v_duration,v_unit,private.arena_time_now())');
   old_fragment:='if coalesce(array_length(ids,1),0)<4 then raise exception ''Question bank unavailable'';end if;';
  else
   old_fragment:='insert into public.arena_time_matches(mode,duration_seconds,status,created_at,started_at,ends_at,revision)';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected rematch columns';end if;
   definition:=replace(definition,old_fragment,'insert into public.arena_time_matches(mode,duration_seconds,unit_scope,status,created_at,started_at,ends_at,revision)');
   old_fragment:='values(m.mode,m.duration_seconds,''countdown''';
   if strpos(definition,old_fragment)=0 then raise exception 'Unexpected rematch settings';end if;
   definition:=replace(definition,old_fragment,'values(m.mode,m.duration_seconds,m.unit_scope,''countdown''');
   old_fragment:='if coalesce(cardinality(ids),0)<4 then raise exception ''Question bank unavailable'';end if;';
  end if;
  if strpos(definition,old_fragment)=0 then raise exception 'Unexpected pool-size guard: %',signature;end if;
  definition:=replace(definition,old_fragment,'if coalesce(cardinality(ids),0)<4 then raise exception ''Not enough eligible questions for the selected unit (minimum 4)'' using errcode=''P0201'';end if;');
  execute definition;
 end loop;
end;$$;
commit;
