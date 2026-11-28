-- Only new ranked decks use the launch pool. Preserve all question, match,
-- achievement, and title records and allow active matches to finish as dealt.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
select pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));

do $$
declare definition text; anchor text; available_units text; unavailable_units text;
begin
 if exists (
  select 1 from public.arena_time_matches m
  left join private.arena_time_decks d on d.match_id=m.id
  where m.status in ('waiting','ready','countdown')
   and (m.unit_scope>4 or exists (
    select 1 from private.arena_time_questions q where q.id=any(d.question_ids) and q.unit>4
   ))
 ) then
  raise exception 'Drain waiting, ready and countdown matches with unavailable questions before cutover';
 end if;

 definition:=pg_get_functiondef('public.arena_time_request(uuid,text,jsonb)'::regprocedure);
 if regexp_count(definition,'unit between 1 and 10')<>2 then
  raise exception 'Unexpected ranked matchmaking pool definition';
 end if;
 definition:=replace(definition,'unit between 1 and 10','unit between 1 and 4');
 available_units:=$units$'1'::jsonb,'2'::jsonb,'3'::jsonb,'4'::jsonb$units$;
 unavailable_units:=$units$'5'::jsonb,'6'::jsonb,'7'::jsonb,'8'::jsonb,'9'::jsonb,'10'::jsonb$units$;
 anchor:='in('||available_units||','||unavailable_units||') then v_unit:=(p_payload->>''unit_scope'')::smallint;';
 if strpos(definition,anchor)=0 then raise exception 'Unexpected ranked unit request definition';end if;
 execute replace(definition,anchor,
  'in('||available_units||') then v_unit:=(p_payload->>''unit_scope'')::smallint;'||chr(10)||
  '  elsif p_payload->''unit_scope'' in('||unavailable_units||') then'||chr(10)||
  '   raise exception ''This ranked unit is Coming Soon.'' using errcode=''P0202'';');

 definition:=pg_get_functiondef('private.arena_time_rematch(uuid,uuid,text)'::regprocedure);
 if regexp_count(definition,'unit between 1 and 10')<>1 then raise exception 'Unexpected ranked rematch pool definition';end if;
 definition:=replace(definition,'unit between 1 and 10','unit between 1 and 4');
 anchor:='select * into r from public.arena_time_rematches where source_match_id=p_source for update;';
 if strpos(definition,anchor)=0 then raise exception 'Unexpected ranked rematch request definition';end if;
 execute replace(definition,anchor,anchor||$patch$
 if m.unit_scope>4 and p_decision<>'decline' and r.status is distinct from 'accepted' then
  raise exception 'This ranked unit is Coming Soon.' using errcode='P0202';
 end if;$patch$);

 definition:=pg_get_functiondef('private.award_ranked_achievement_collection(uuid,uuid,uuid,text)'::regprocedure);
 anchor:='where progress.eligible and not exists(';
 if strpos(definition,anchor)=0 then raise exception 'Unexpected achievement award definition';end if;
 execute replace(definition,anchor,
  'where progress.eligible and progress.id not in (''curve_whisperer'',''calculus_master'') and not exists(');
end;$$;

commit;
