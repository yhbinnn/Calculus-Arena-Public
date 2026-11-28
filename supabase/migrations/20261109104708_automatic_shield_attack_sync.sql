-- Shield alone activates on award. All other obtainable items stay manual.
-- Reuse existing item instances, match locks, state timestamps and event IDs.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

create or replace function private.arena_time_award(p_match uuid,p_user uuid) returns void
language plpgsql set search_path='' as $$
declare m public.arena_time_matches%rowtype; rules jsonb; chosen text; awarded uuid; stamp timestamptz;
begin
 select * into strict m from public.arena_time_matches where id=p_match for update;
 stamp:=private.arena_time_now();
 if m.mode<>'items' or m.status<>'active' or stamp>=m.ends_at then return;end if;
 select d.rules into strict rules from private.arena_time_decks d where match_id=p_match;
 chosen:=private.arena_time_pick(rules);
 -- Keep the original relative weights. Full manual slots discard a manual
 -- draw, but never prevent a slot-free automatic Shield award.
 if chosen<>'shield' and (select count(*) from private.arena_time_items
  where match_id=p_match and user_id=p_user and consumed_at is null and retired_at is null)>=2 then return;end if;
 insert into private.arena_time_items(match_id,user_id,kind,awarded_at,consumed_at)
  values(p_match,p_user,chosen,stamp,case when chosen='shield' then stamp end) returning id into awarded;
 insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id)
  values(p_match,p_user,p_user,'item_acquired',stamp,chosen,awarded);
 if chosen='shield' then
  update private.arena_time_state set shield=true,shield_until=least(m.ends_at,stamp+interval '20 seconds')
   where match_id=p_match and user_id=p_user;
  update public.arena_time_players set items_used=items_used+1 where match_id=p_match and user_id=p_user;
  insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id)
   values(p_match,p_user,p_user,'item_used',stamp,chosen,awarded);
 end if;
 update public.arena_time_matches set revision=revision+1 where id=p_match;
end;$$;

do $$
declare d text; a text;
begin
 d:=pg_get_functiondef('private.arena_time_use(uuid,uuid,uuid)'::regprocedure);
 a:='if it.consumed_at is not null or it.retired_at is not null then';
 if strpos(d,a)=0 then raise exception 'Unexpected item claim guard';end if;
 d:=replace(d,a,'if it.kind=''shield'' then raise exception ''Shield activates automatically on award'' using errcode=''P0001'';end if; '||a);
 a:='update private.arena_time_state set shield=false,shield_until=null where match_id=p_match and user_id=target;';
 if strpos(d,a)=0 then raise exception 'Unexpected one-use Shield block';end if;
 d:=replace(d,a,'-- Timed Shield remains active after every blocked attack.');
 a:=$manual$elsif it.kind='shield' then
  if target_state.shield and target_state.shield_until>stamp then raise exception 'Only one shield can be active' using errcode='P0001';end if;
  update private.arena_time_state set shield=true,shield_until=least(m.ends_at,stamp+interval '20 seconds') where match_id=p_match and user_id=p_user;
 $manual$;
 if strpos(d,a)=0 then raise exception 'Unexpected manual Shield activation';end if;
 execute replace(d,a,'');
end;$$;

-- Activate pending legacy Shields only in live matches; preserve every record.
-- Match-first lock ordering matches RPCs, preventing item/match lock inversion.
do $$
declare m record; it record; stamp timestamptz:=private.arena_time_now();
begin
 for m in select id,ends_at from public.arena_time_matches where mode='items' and status='active' and ends_at>stamp order by id for update loop
  for it in select id,user_id from private.arena_time_items where match_id=m.id and kind='shield' and consumed_at is null and retired_at is null for update loop
   update private.arena_time_items set consumed_at=stamp where id=it.id;
   update private.arena_time_state set shield=true,shield_until=least(m.ends_at,stamp+interval '20 seconds') where match_id=m.id and user_id=it.user_id;
   update public.arena_time_players set items_used=items_used+1 where match_id=m.id and user_id=it.user_id;
   insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id)
    values(m.id,it.user_id,it.user_id,'item_used',stamp,'shield',it.id);
  end loop;
 end loop;
end;$$;
update private.arena_time_items set retired_at=private.arena_time_now()
 where kind='shield' and consumed_at is null and retired_at is null;
alter table private.arena_time_items drop constraint arena_time_items_kind_check;
alter table private.arena_time_items add constraint arena_time_items_kind_check check
 (kind in('blackout','shuffle','fifty_fifty','double_points') or
 (kind in('shield','reflect','hint','freeze') and (consumed_at is not null or retired_at is not null)));
update public.arena_time_matches set revision=revision+1 where mode='items' and finalized_at is null;
commit;
