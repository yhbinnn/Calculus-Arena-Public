-- Change only attack timing and the visible Shuffle permutation. Existing
-- match/item locks, single-instance claims, Shield and immunity remain intact.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
do $$
declare d text; a text; b text;
begin
 d:=pg_get_functiondef('private.arena_time_use(uuid,uuid,uuid)'::regprocedure);
 a:='when ''blackout'' then interval ''3 seconds'' when ''freeze'' then interval ''2 seconds''';
 if strpos(d,a)=0 then raise exception 'Unexpected attack duration guard';end if;
 d:=replace(d,a,'when ''blackout'' then interval ''5.5 seconds'' when ''freeze'' then interval ''4 seconds''');
 a:='peer uuid; target uuid; rules jsonb;';
 if strpos(d,a)=0 then raise exception 'Unexpected attack declarations';end if;
 d:=replace(d,a,'visible_before text[]; visible_after text[]; shuffled text[]; '||a);
 a:=$old$update private.arena_time_instances set choice_order=(select array_agg(key order by random()) from unnest(choice_order)key) where id=i.id;
    if (select choice_order=i.choice_order from private.arena_time_instances where id=i.id) then update private.arena_time_instances set choice_order=i.choice_order[2:4]||i.choice_order[1] where id=i.id;end if;$old$;
 b:=$new$select array_agg(key order by ord) into visible_before
     from unnest(i.choice_order) with ordinality t(key,ord) where not key=any(i.eliminated);
    select array_agg(key order by random()) into shuffled from unnest(i.choice_order)key;
    select array_agg(key order by ord) into visible_after
     from unnest(shuffled) with ordinality t(key,ord) where not key=any(i.eliminated);
    if visible_after=visible_before then
     -- Rotate the visible options, including after 50/50. Moving only hidden
     -- options is not a successful visible Shuffle. IDs/content never change.
     select array_agg(case when key=any(i.eliminated) then key
       else visible_before[(array_position(visible_before,key)%cardinality(visible_before))+1] end order by ord)
      into shuffled from unnest(i.choice_order) with ordinality t(key,ord);
    end if;
    update private.arena_time_instances set choice_order=shuffled where id=i.id;$new$;
 if strpos(d,a)=0 then raise exception 'Unexpected Shuffle guard';end if;
 execute replace(d,a,b);
end;$$;
-- Record durations in both future and unfinished rooms without altering any
-- other frozen match rules or extending effects that have already started.
update private.arena_time_config set rules=rules||'{"blackout_seconds":5.5,"freeze_seconds":4}'::jsonb;
update private.arena_time_decks d set rules=rules||'{"blackout_seconds":5.5,"freeze_seconds":4}'::jsonb
 where exists(select 1 from public.arena_time_matches m where m.id=d.match_id and m.finalized_at is null);
commit;
