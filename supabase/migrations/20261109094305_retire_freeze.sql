-- Retire Freeze using the existing retirement mechanism; preserve every ledger
-- record and all remaining effects, match deadlines, scores and RP.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
update private.arena_time_items set retired_at=private.arena_time_now()
 where kind='freeze' and consumed_at is null and retired_at is null;
alter table private.arena_time_items drop constraint arena_time_items_kind_check;
alter table private.arena_time_items add constraint arena_time_items_kind_check check
 (kind in('blackout','shuffle','shield','fifty_fifty','double_points') or
 (kind in('reflect','hint','freeze') and (consumed_at is not null or retired_at is not null)));
-- Weights are relative, normalized by the existing picker: 15/85=3/17 each,
-- Shield 25/85=5/17. Exact proportional redistribution without rounded totals.
update private.arena_time_config set rules=jsonb_set(rules-'freeze_seconds','{weights}',(rules->'weights')-'freeze');
update private.arena_time_decks d set rules=jsonb_set(rules-'freeze_seconds','{weights}',(rules->'weights')-'freeze')
 where exists(select 1 from public.arena_time_matches m where m.id=d.match_id and m.finalized_at is null);
update private.arena_time_state set
 protected_until=case when protected_until=freeze_until+interval '8 seconds' then
  case when blackout_until+interval '8 seconds'>private.arena_time_now() then blackout_until+interval '8 seconds' end
  else protected_until end,
 freeze_until=null where freeze_until is not null;
do $$
declare d text; a text;
begin
 d:=pg_get_functiondef('private.arena_time_pick(jsonb)'::regprocedure);
 a:='jsonb_each_text(p_rules->''weights'')';
 if strpos(d,a)=0 then raise exception 'Unexpected item picker';end if;
 execute replace(d,a,'jsonb_each_text((p_rules->''weights'')-''freeze'')');
 d:=pg_get_functiondef('private.arena_time_use(uuid,uuid,uuid)'::regprocedure);
 a:='if it.consumed_at is not null or it.retired_at is not null then';
 if strpos(d,a)=0 then raise exception 'Unexpected item ownership guard';end if;
 d:=replace(d,a,'if it.kind=''freeze'' then raise exception ''Freeze is retired; item not consumed'' using errcode=''P0001'';end if; '||a);
 d:=replace(d,'(''blackout'',''freeze'',''shuffle'')','(''blackout'',''shuffle'')');
 d:=replace(d,'it.kind in(''blackout'',''freeze'')','it.kind=''blackout''');
 a:=' when ''freeze'' then interval ''4 seconds''';
 if strpos(d,a)=0 then raise exception 'Unexpected Freeze duration';end if;
 d:=replace(d,a,'');
 a:=$old$elsif it.kind='freeze' then
    update private.arena_time_state set freeze_until=until_at,protected_until=until_at+interval '8 seconds' where match_id=p_match and user_id=target;
   $old$;
 if strpos(d,a)=0 then raise exception 'Unexpected Freeze handler';end if;
 execute replace(d,a,'');
 d:=pg_get_functiondef('private.arena_time_submission_guard()'::regprocedure);
 a:=' or s.freeze_until>private.arena_time_now()';
 if strpos(d,a)=0 then raise exception 'Unexpected Freeze submission guard';end if;
 execute replace(d,a,'');
end;$$;
-- Publish the retired inventory/state to connected players immediately.
update public.arena_time_matches set revision=revision+1 where finalized_at is null and mode='items';
commit;
