-- Item Battle revision. No user/profile/score/history deletion or RLS changes.
-- Apply before the matching app deployment; do not edit previously applied migrations.
begin;
alter table private.arena_time_state add column reflect boolean not null default false;
alter table private.arena_time_events add column item_kind text, add column item_id uuid,
 add column sequence bigint generated always as identity;
-- Replace only the item kind CHECK, preserving consumed/retired historical Hint records.
alter table private.arena_time_items drop constraint arena_time_items_kind_check;
update private.arena_time_items set kind='reflect' where kind='hint' and consumed_at is null and retired_at is null;
alter table private.arena_time_items add constraint arena_time_items_kind_check check
 (kind in('blackout','shuffle','shield','reflect','fifty_fifty') or (kind='hint' and (consumed_at is not null or retired_at is not null)));
-- Preserve configured weight amounts, including in-flight deck rules; replace only Hint's key.
update private.arena_time_config set rules=jsonb_set(rules,'{weights}',((rules->'weights')-'hint')||jsonb_build_object('reflect',coalesce(rules->'weights'->'hint','20'::jsonb)));
update private.arena_time_decks d set rules=jsonb_set(rules,'{weights}',((rules->'weights')-'hint')||jsonb_build_object('reflect',coalesce(rules->'weights'->'hint','20'::jsonb))) where exists(select 1 from public.arena_time_matches m where m.id=d.match_id and m.finalized_at is null);
create or replace function private.arena_time_pick(p_rules jsonb) returns text language plpgsql volatile set search_path='' as $$
declare choice text; total numeric; draw numeric;
begin
 select sum(value::numeric) into total from jsonb_each_text(p_rules->'weights');
 if total<=0 then raise exception 'Invalid item distribution';end if;
 draw:=random()*total;
 foreach choice in array array['blackout','shuffle','shield','reflect','fifty_fifty'] loop
  draw:=draw-(p_rules->'weights'->>choice)::numeric;if draw<0 then return choice;end if;
 end loop;
 return 'fifty_fifty';
end;$$;
create or replace function private.arena_time_award(p_match uuid,p_user uuid) returns void language plpgsql set search_path='' as $$
declare rules jsonb; s private.arena_time_state%rowtype; kind text; awarded uuid;
begin
 select d.rules into rules from private.arena_time_decks d where match_id=p_match;
 select * into strict s from private.arena_time_state where match_id=p_match and user_id=p_user;
 while s.charge>=(rules->>'charge_threshold')::integer and (select count(*) from private.arena_time_items where match_id=p_match and user_id=p_user and consumed_at is null and retired_at is null)<(rules->>'inventory_capacity')::integer loop
  kind:=private.arena_time_pick(rules);
  insert into private.arena_time_items(match_id,user_id,kind,awarded_at) values(p_match,p_user,kind,private.arena_time_now()) returning id into awarded;
  s.charge:=s.charge-(rules->>'charge_threshold')::integer;
  insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id) values(p_match,p_user,p_user,'item_acquired',private.arena_time_now(),kind,awarded);
 end loop;
 update private.arena_time_state set charge=s.charge where match_id=p_match and user_id=p_user;
end;$$;
create or replace function private.arena_time_project(p_match uuid,p_user uuid) returns jsonb language plpgsql set search_path='' as $$
declare m public.arena_time_matches%rowtype; s private.arena_time_state%rowtype; i private.arena_time_instances%rowtype; q private.arena_time_questions%rowtype;
 question jsonb; feedback jsonb; peer uuid;
begin
 select * into strict m from public.arena_time_matches where id=p_match;
 select * into strict s from private.arena_time_state where match_id=p_match and user_id=p_user;
 select user_id into peer from public.arena_time_players where match_id=p_match and user_id<>p_user;
 if m.status='active' then
  select * into i from private.arena_time_instances where match_id=p_match and user_id=p_user and submitted_at is null;
  if i.id is not null then
   select * into strict q from private.arena_time_questions where id=i.question_id;
   question:=jsonb_build_object('instance_id',i.id,'id',q.id,'number',i.ordinal+1,'unit',q.unit,'topic',q.topic,'difficulty',q.difficulty,'target_seconds',q.target_seconds,'text',q.question,'issued_at',i.issued_at,
    'fifty_used',cardinality(i.eliminated)>0,
    'choices',(select jsonb_agg(jsonb_build_object('id',i.choice_ids->>key,'text',q.choices->>key) order by ord) from unnest(i.choice_order) with ordinality t(key,ord) where not key=any(i.eliminated)));
  end if;
 end if;
 select jsonb_build_object('id',x.id,'correct',x.was_correct,'explanation',b.explanation,'at',x.submitted_at) into feedback
  from private.arena_time_instances x join private.arena_time_questions b on b.id=x.question_id
  where x.match_id=p_match and x.user_id=p_user and x.submitted_at is not null order by x.ordinal desc limit 1;
 return jsonb_build_object('server_now',private.arena_time_now(),'match',to_jsonb(m),'legacy_active',false,
  'players',(select jsonb_agg(to_jsonb(p) order by slot) from public.arena_time_players p where match_id=p_match),
  'question',question,'feedback',feedback,
  'own',jsonb_build_object('charge',s.charge,'shield',s.shield,'reflect',s.reflect,'streak',(select count(*) from private.arena_time_instances x where x.match_id=p_match and x.user_id=p_user and x.was_correct=true and x.ordinal>coalesce((select max(z.ordinal) from private.arena_time_instances z where z.match_id=p_match and z.user_id=p_user and z.was_correct=false),-1)),'effect',s.effect,'protected_until',s.protected_until,
   'inventory',coalesce((select jsonb_agg(jsonb_build_object('id',id,'kind',kind) order by awarded_at,id) from private.arena_time_items where match_id=p_match and user_id=p_user and consumed_at is null and retired_at is null),'[]'::jsonb)),
  'opponent_status',(select jsonb_build_object('shield',shield,'reflect',reflect,'protected_until',protected_until,'effect_until',effect->>'until') from private.arena_time_state where match_id=p_match and user_id=peer),
  'events',coalesce((select jsonb_agg(to_jsonb(e) order by sequence) from (select id,actor,target,kind,at,sequence,case when kind<>'item_acquired' or actor=p_user then item_kind end as item_kind,case when actor=p_user then item_id end as item_id from private.arena_time_events where match_id=p_match order by sequence desc limit 32)e),'[]'::jsonb));
end;$$;

-- The existing request RPC owns the match lock. Re-entry and simultaneous commands
-- remain serialized; no extra public function or browser capability is introduced.
create or replace function private.arena_time_use(p_match uuid,p_user uuid,p_item uuid) returns void language plpgsql set search_path='' as $$
declare it private.arena_time_items%rowtype; m public.arena_time_matches%rowtype;
 target_state private.arena_time_state%rowtype; i private.arena_time_instances%rowtype; q private.arena_time_questions%rowtype;
 peer uuid; target uuid; rules jsonb; stamp timestamptz; until_at timestamptz; reflected boolean:=false; blocked boolean:=false;
begin
 select * into strict m from public.arena_time_matches where id=p_match for update;
 if m.mode<>'items' or m.status<>'active' then raise exception 'Item Battle must be active' using errcode='P0001';end if;
 select * into it from private.arena_time_items where id=p_item and match_id=p_match and user_id=p_user;
 if it.id is null then raise exception 'Item access denied' using errcode='42501';end if;
 if it.consumed_at is not null or it.retired_at is not null then raise exception 'Item already consumed' using errcode='P0001';end if;
 stamp:=private.arena_time_now();select d.rules into rules from private.arena_time_decks d where match_id=p_match;
 select user_id into strict peer from public.arena_time_players where match_id=p_match and user_id<>p_user;
 target:=case when it.kind in('blackout','shuffle') then peer else p_user end;
 select * into strict target_state from private.arena_time_state where match_id=p_match and user_id=target;
 if it.kind in('blackout','shuffle') then
  if target_state.protected_until>stamp then raise exception 'Opponent is protected; item not consumed' using errcode='P0001';end if;
  -- Reflect has priority over Shield, consumes once, never reflects a reflection.
  if target_state.reflect then
   reflected:=true;
   update private.arena_time_state set reflect=false,protected_until=stamp+(rules->>'immunity_seconds')::numeric*interval '1 second' where match_id=p_match and user_id=peer;
   target:=p_user;
   select * into strict target_state from private.arena_time_state where match_id=p_match and user_id=target;
   insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id) values(p_match,peer,target,'attack_reflected',stamp,it.kind,it.id);
  end if;
  if reflected and target_state.protected_until>stamp then
   blocked:=true;
   insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id) values(p_match,peer,target,'attack_absorbed',stamp,it.kind,it.id);
  elsif target_state.shield then
   blocked:=true;
   update private.arena_time_state set shield=false,protected_until=stamp+(rules->>'immunity_seconds')::numeric*interval '1 second' where match_id=p_match and user_id=target;
   insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id) values(p_match,case when reflected then peer else p_user end,target,'shield_blocked',stamp,it.kind,it.id);
  end if;
  if not blocked then
   perform private.arena_time_question(p_match,target);
   select * into strict i from private.arena_time_instances where match_id=p_match and user_id=target and submitted_at is null;
   until_at:=least(m.ends_at,stamp+(rules->>case when it.kind='blackout' then 'blackout_seconds' else 'shuffle_seconds' end)::numeric*interval '1 second');
   update private.arena_time_state set effect=jsonb_build_object('id',it.id,'kind',it.kind,'question_instance_id',i.id,'until',until_at),
    protected_until=until_at+(rules->>'immunity_seconds')::numeric*interval '1 second' where match_id=p_match and user_id=target;
   if it.kind='shuffle' then
    update private.arena_time_instances set choice_order=(select array_agg(key order by random()) from unnest(choice_order)key) where id=i.id;
    if (select choice_order=i.choice_order from private.arena_time_instances where id=i.id) then update private.arena_time_instances set choice_order=i.choice_order[2:4]||i.choice_order[1] where id=i.id;end if;
   end if;
  end if;
 elsif it.kind='shield' then
  if target_state.shield then raise exception 'Only one shield can be active' using errcode='P0001';end if;
  update private.arena_time_state set shield=true where match_id=p_match and user_id=p_user;
 elsif it.kind='reflect' then
  if target_state.reflect then raise exception 'Only one reflect can be active' using errcode='P0001';end if;
  update private.arena_time_state set reflect=true where match_id=p_match and user_id=p_user;
 elsif it.kind='fifty_fifty' then
  perform private.arena_time_question(p_match,p_user);
  select * into strict i from private.arena_time_instances where match_id=p_match and user_id=p_user and submitted_at is null;
  select * into strict q from private.arena_time_questions where id=i.question_id;
  if cardinality(i.eliminated)>0 then raise exception '50/50 already used on this question' using errcode='P0001';end if;
  update private.arena_time_instances set eliminated=array(select key from unnest(array['A','B','C','D'])key where key<>q.correct_answer order by random() limit 2) where id=i.id;
 else raise exception 'Item unavailable' using errcode='P0001';
 end if;
 update private.arena_time_items set consumed_at=stamp where id=it.id;
 update public.arena_time_players set items_used=items_used+1 where match_id=p_match and user_id=p_user;
 insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id) values(p_match,p_user,target,'item_used',stamp,it.kind,it.id);
 perform private.arena_time_award(p_match,p_user);
 update public.arena_time_matches set revision=revision+1 where id=p_match;
end;$$;

-- Database-level answer lock: clicking, keyboard submission, API calls and
-- refresh cannot bypass a live Blackout. Selection itself remains client state.
create function private.arena_time_submission_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.submitted_at is not null and old.submitted_at is null and exists(
  select 1 from private.arena_time_state s where s.match_id=new.match_id and s.user_id=new.user_id
   and s.effect->>'kind'='blackout' and (s.effect->>'until')::timestamptz>private.arena_time_now()
 ) then raise exception 'Blackout active; wait for the screen to restore' using errcode='P0001';end if;
 return new;
end;$$;
create trigger arena_time_blackout_answer_guard before update of submitted_at on private.arena_time_instances for each row execute function private.arena_time_submission_guard();
create or replace function private.arena_time_finish(p_match uuid,p_reason text,p_winner uuid default null) returns void language plpgsql set search_path='' as $$
declare m public.arena_time_matches%rowtype; p record; earned integer; before_xp integer; result_players jsonb:='[]'; stamp timestamptz;
begin
 select * into strict m from public.arena_time_matches where id=p_match for update;
 if m.finalized_at is not null then return;end if;
 stamp:=private.arena_time_now();
 if p_reason='time_limit' then
  select case when count(distinct score)=1 then null else (array_agg(user_id order by score desc))[1] end into p_winner from public.arena_time_players where match_id=p_match;
 end if;
 -- Match first, then profile IDs in one canonical order (same as existing career finalizer).
 perform id from public.profiles where id in(select user_id from public.arena_time_players where match_id=p_match) order by id for update;
 for p in select pl.*,pr.total_xp from public.arena_time_players pl join public.profiles pr on pr.id=pl.user_id where match_id=p_match order by slot loop
  earned:=0;before_xp:=p.total_xp;
  if p_reason='time_limit' and p.attempted >= (select (rules->>'xp_minimum_attempts')::integer from private.arena_time_decks where match_id=p_match) then
   earned:=50+case when p.user_id=p_winner then 25 else 0 end+case when p.correct=p.attempted then 25 else 0 end;
   update public.profiles set total_xp=total_xp+earned where id=p.user_id;
  end if;
  result_players:=result_players||jsonb_build_array(jsonb_build_object('user_id',p.user_id,'score',p.score,'correct',p.correct,'attempted',p.attempted,'items_used',p.items_used,
   'xp_earned',earned,'xp_before',before_xp,'total_xp',before_xp+earned,'level_before',private.battle_level(before_xp),'level_after',private.battle_level(before_xp+earned)));
 end loop;
 update public.arena_time_matches set status=case when p_reason in('room_expired','both_disconnected','queue_cancelled') then 'cancelled' else 'completed' end,
  finalized_at=stamp,revision=revision+1,result=jsonb_build_object('winner',p_winner,'reason',p_reason,'players',result_players,'ranked',false) where id=p_match;
 update public.arena_time_players set is_current=false where match_id=p_match;
 update private.arena_time_state set effect=null,shield=false,reflect=false,protected_until=null,charge=0 where match_id=p_match;
 update private.arena_time_items set retired_at=stamp where match_id=p_match and consumed_at is null;
 insert into private.arena_time_events(match_id,kind,at) values(p_match,p_reason,stamp);
end;$$;
revoke all on function private.arena_time_submission_guard() from public,anon,authenticated,service_role;
-- Existing private function grants stay revoked under CREATE OR REPLACE.
revoke all on sequence private.arena_time_events_sequence_seq from public,anon,authenticated,service_role;
commit;
