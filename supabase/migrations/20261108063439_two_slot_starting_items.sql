-- Two slots, one-instance consumption, and once-only start rewards.
-- No changes to item weights/effects, scoring, RP, or match deadlines.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

-- Existing rooms must not receive retroactive start rewards. New state rows opt in.
alter table private.arena_time_state add column starting_item_granted boolean not null default true;
alter table private.arena_time_state alter column starting_item_granted set default false;
update private.arena_time_config set rules=jsonb_set(rules,'{inventory_capacity}','2');
update private.arena_time_decks d set rules=jsonb_set(rules,'{inventory_capacity}','2')
 where exists(select 1 from public.arena_time_matches m where m.id=d.match_id and m.finalized_at is null);
-- Preserve the oldest two instances and retain surplus records as retired history.
with inventory as (
 select id,row_number() over(partition by match_id,user_id order by awarded_at,id) as slot
 from private.arena_time_items where consumed_at is null and retired_at is null
)
update private.arena_time_items set retired_at=private.arena_time_now()
 where id in(select id from inventory where slot>2);

do $$
declare d text; a text; b text;
begin
 d:=pg_get_functiondef('private.arena_time_award(uuid,uuid)'::regprocedure);
 a:='retired_at is null)>=3 then return;end if;';
 if strpos(d,a)=0 then raise exception 'Unexpected item capacity guard';end if;
 execute replace(d,a,'retired_at is null)>=2 then return;end if;');

 d:=pg_get_functiondef('private.arena_time_use(uuid,uuid,uuid)'::regprocedure);
 a:='where id=p_item and match_id=p_match and user_id=p_user;';
 if strpos(d,a)=0 then raise exception 'Unexpected item ownership guard';end if;
 d:=replace(d,a,'where id=p_item and match_id=p_match and user_id=p_user for update;');
 a:='update private.arena_time_items set consumed_at=stamp where id=it.id;';
 if strpos(d,a)=0 then raise exception 'Unexpected item consumption';end if;
 -- Claim exactly this item before effects. Any subsequent failure rolls back the claim.
 d:=replace(d,a,'');
 a:='stamp:=private.arena_time_now();';
 if strpos(d,a)=0 then raise exception 'Unexpected item activation';end if;
 d:=replace(d,a,a||$claim$
 update private.arena_time_items set consumed_at=stamp
  where id=p_item and match_id=p_match and user_id=p_user and consumed_at is null and retired_at is null;
 if not found then raise exception 'Item already consumed' using errcode='P0001';end if;
$claim$);
 execute d;

 d:=pg_get_functiondef('private.arena_time_settle(uuid)'::regprocedure);
 a:='if m.status=''countdown'' and stamp>=m.started_at then update public.arena_time_matches set status=''active'',revision=revision+1 where id=p_match;end if;';
 b:=$start$if m.status='countdown' and stamp>=m.started_at then
  update public.arena_time_matches set status='active',revision=revision+1 where id=p_match;
  if m.mode='items' then
   -- The existing match lock serializes both players, restores, answers and rematches.
   perform private.arena_time_award(p_match,s.user_id) from private.arena_time_state s
    where s.match_id=p_match and not s.starting_item_granted;
   update private.arena_time_state set starting_item_granted=true where match_id=p_match;
  end if;
 end if;$start$;
 if strpos(d,a)=0 then raise exception 'Unexpected battle start transition';end if;
 execute replace(d,a,b);
end;$$;
commit;
