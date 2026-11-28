-- New matchmaking/rematches use one fixed policy. Historical rows remain valid.
-- No changes to scoring, RP, finalization, question pools, or authentication.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table public.arena_time_matches
 drop constraint arena_time_matches_duration_seconds_check,
 add constraint arena_time_matches_duration_seconds_check
 check(duration_seconds in(180,210,300));

do $$
declare definition text; old_fragment text;
begin
 if not exists(select 1 from information_schema.columns where table_schema='public'
  and table_name='arena_time_matches' and column_name='unit_scope') then
  raise exception 'Unit-selectable ranked battles must be installed first';
 end if;
 definition:=pg_get_functiondef('public.arena_time_request(uuid,text,jsonb)'::regprocedure);
 old_fragment:='if v_mode is null or v_mode not in(''normal'',''items'') or v_duration is null or v_duration not in(180,300) then raise exception ''Invalid mode/duration'' using errcode=''22023'';end if;';
 if strpos(definition,old_fragment)=0 then raise exception 'Unexpected matchmaking settings guard';end if;
 definition:=replace(definition,old_fragment,
  'if v_mode is distinct from ''items'' or v_duration is distinct from 210 then raise exception ''Ranked battles require Item Battle and 210 seconds'' using errcode=''22023'';end if;');
 execute definition;

 definition:=pg_get_functiondef('private.arena_time_rematch(uuid,uuid,text)'::regprocedure);
 old_fragment:='values(m.mode,m.duration_seconds,m.unit_scope,''countdown''';
 if strpos(definition,old_fragment)=0 then raise exception 'Unexpected rematch creation';end if;
 definition:=replace(definition,old_fragment,'values(''items'',210,m.unit_scope,''countdown''');
 old_fragment:='stamp+((rules->>''countdown_seconds'')::integer+m.duration_seconds)*interval ''1 second''';
 if strpos(definition,old_fragment)=0 then raise exception 'Unexpected rematch deadline';end if;
 definition:=replace(definition,old_fragment,'stamp+((rules->>''countdown_seconds'')::integer+210)*interval ''1 second''');
 execute definition;
end;$$;
commit;
