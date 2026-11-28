-- Local proposal: additive casual Time Attack. Never rewrites ranked results or historical XP.
begin;
create table private.arena_time_config(singleton boolean primary key default true check(singleton), rules jsonb not null);
create table private.arena_time_questions(
 id text primary key, unit integer not null check(unit>0), topic text not null,
 difficulty integer not null check(difficulty between 1 and 5), target_seconds integer not null check(target_seconds>0),
 question text not null, choices jsonb not null check(jsonb_typeof(choices)='object' and choices ?& array['A','B','C','D'] and choices-array['A','B','C','D']='{}'::jsonb),
 correct_answer text not null check(correct_answer in('A','B','C','D')), explanation text not null, hint text,
 review_hold text
);
create table public.arena_time_matches(
 id uuid primary key default gen_random_uuid(), mode text not null check(mode in('normal','items')),
 duration_seconds integer not null check(duration_seconds in(180,300)),
 status text not null default 'waiting' check(status in('waiting','ready','countdown','active','completed','cancelled')),
 created_at timestamptz not null default clock_timestamp(), started_at timestamptz, ends_at timestamptz,
 finalized_at timestamptz, revision integer not null default 0, result jsonb,
 check((started_at is null)=(ends_at is null)), check(ends_at is null or ends_at=started_at+duration_seconds*interval '1 second')
);
create index arena_time_queue on public.arena_time_matches(mode,duration_seconds,created_at) where status='waiting';
create index arena_time_expiry on public.arena_time_matches(ends_at) where status in('active','countdown');
create table public.arena_time_players(
 match_id uuid not null references public.arena_time_matches(id), user_id uuid not null references public.profiles(id),
 slot integer not null check(slot in(1,2)), ready boolean not null default false, is_current boolean not null default true,
 score integer not null default 0 check(score>=0 and score=correct*100), correct integer not null default 0 check(correct>=0),
 attempted integer not null default 0 check(attempted>=correct), items_used integer not null default 0 check(items_used>=0),
 primary key(match_id,user_id), unique(match_id,slot)
);
create unique index arena_time_one_current on public.arena_time_players(user_id) where is_current;
create index arena_time_player_user on public.arena_time_players(user_id,match_id);
create table private.arena_time_decks(match_id uuid primary key references public.arena_time_matches(id), question_ids text[] not null, rules jsonb not null);
create table private.arena_time_state(
 match_id uuid not null, user_id uuid not null, last_seen timestamptz not null default clock_timestamp(),
 cursor integer not null default 0 check(cursor>=0), charge integer not null default 0 check(charge between 0 and 200),
 shield boolean not null default false, effect jsonb, protected_until timestamptz,
 primary key(match_id,user_id), foreign key(match_id,user_id) references public.arena_time_players(match_id,user_id)
);
create table private.arena_time_instances(
 id uuid primary key default gen_random_uuid(), match_id uuid not null, user_id uuid not null,
 ordinal integer not null, question_id text not null references private.arena_time_questions(id),
 issued_at timestamptz not null, choice_ids jsonb not null, choice_order text[] not null,
 eliminated text[] not null default '{}', hint_used boolean not null default false,
 submitted_at timestamptz, submitted_choice text, was_correct boolean,
 foreign key(match_id,user_id) references public.arena_time_players(match_id,user_id), unique(match_id,user_id,ordinal),
 check((submitted_at is null)=(was_correct is null))
);
create unique index arena_time_one_question on private.arena_time_instances(match_id,user_id) where submitted_at is null;
create index arena_time_instance_question on private.arena_time_instances(question_id);
create table private.arena_time_items(
 id uuid primary key default gen_random_uuid(), match_id uuid not null, user_id uuid not null,
 kind text not null check(kind in('blackout','shuffle','shield','hint','fifty_fifty')),
 awarded_at timestamptz not null, consumed_at timestamptz, retired_at timestamptz,
 foreign key(match_id,user_id) references public.arena_time_players(match_id,user_id)
);
create index arena_time_inventory on private.arena_time_items(match_id,user_id,awarded_at) where consumed_at is null and retired_at is null;
create table private.arena_time_events(
 id uuid primary key default gen_random_uuid(), match_id uuid not null references public.arena_time_matches(id),
 actor uuid, target uuid, kind text not null, at timestamptz not null
);
create index arena_time_event_match on private.arena_time_events(match_id,at);

insert into private.arena_time_config(rules) values('{"points_correct":100,"charge_correct":40,"charge_incorrect":10,"charge_threshold":100,"max_charge":200,"inventory_capacity":2,"countdown_seconds":3,"blackout_seconds":3,"shuffle_seconds":0.75,"immunity_seconds":8,"disconnect_seconds":45,"room_ttl_seconds":120,"minimum_answer_ms":600,"xp_minimum_attempts":5,"weights":{"blackout":20,"shuffle":20,"shield":25,"hint":20,"fifty_fifty":15}}'::jsonb);
-- Question rows are provisioned separately from this schema.

create function private.arena_time_now() returns timestamptz language sql volatile set search_path='' as $$select clock_timestamp()$$;
create function private.arena_time_member(p_match uuid) returns boolean language sql stable security definer set search_path='' as $$
 select public.is_approved_student() and exists(select 1 from public.arena_time_players where match_id=p_match and user_id=(select auth.uid()))
 and exists(select 1 from public.profiles where id=(select auth.uid()) and onboarding_completed);
$$;
alter table public.arena_time_matches enable row level security;
alter table public.arena_time_players enable row level security;
create policy arena_time_match_members on public.arena_time_matches for select to authenticated using((select private.arena_time_member(id)));
create policy arena_time_player_members on public.arena_time_players for select to authenticated using((select private.arena_time_member(match_id)));
revoke all on public.arena_time_matches,public.arena_time_players from public,anon,authenticated,service_role;
grant select on public.arena_time_matches,public.arena_time_players to authenticated;

-- Shared queue-before-match ordering across both engines; no overlapping casual/ranked session.
create function private.arena_time_claim_guard() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));
 if tg_table_name='battle_match_players' then
  if exists(select 1 from public.arena_time_players where user_id=new.user_id and is_current) then raise exception 'Finish current Time Attack first' using errcode='P0001';end if;
 else
  if exists(select 1 from public.battle_match_players where user_id=new.user_id and is_current) then raise exception 'Finish current ranked Battle first' using errcode='P0001';end if;
 end if;
 return new;
end;$$;
create trigger arena_time_classic_guard before insert or update of is_current on public.battle_match_players for each row when(new.is_current) execute function private.arena_time_claim_guard();
create trigger arena_time_casual_guard before insert or update of is_current on public.arena_time_players for each row when(new.is_current) execute function private.arena_time_claim_guard();

create function private.arena_time_pick(p_rules jsonb) returns text language plpgsql volatile set search_path='' as $$
declare choice text; total numeric; draw numeric;
begin
 select sum(value::numeric) into total from jsonb_each_text(p_rules->'weights');
 if total<=0 then raise exception 'Invalid item distribution';end if;
 draw:=random()*total;
 foreach choice in array array['blackout','shuffle','shield','hint','fifty_fifty'] loop
  draw:=draw-(p_rules->'weights'->>choice)::numeric;if draw<0 then return choice;end if;
 end loop;
 return 'fifty_fifty';
end;$$;
create function private.arena_time_award(p_match uuid,p_user uuid) returns void language plpgsql set search_path='' as $$
declare rules jsonb; s private.arena_time_state%rowtype; kind text;
begin
 select d.rules into rules from private.arena_time_decks d where match_id=p_match;
 select * into strict s from private.arena_time_state where match_id=p_match and user_id=p_user;
 while s.charge>=(rules->>'charge_threshold')::integer and (select count(*) from private.arena_time_items where match_id=p_match and user_id=p_user and consumed_at is null and retired_at is null)<(rules->>'inventory_capacity')::integer loop
  kind:=private.arena_time_pick(rules);
  insert into private.arena_time_items(match_id,user_id,kind,awarded_at) values(p_match,p_user,kind,private.arena_time_now());
  s.charge:=s.charge-(rules->>'charge_threshold')::integer;
  insert into private.arena_time_events(match_id,actor,target,kind,at) values(p_match,p_user,p_user,'item_acquired',private.arena_time_now());
 end loop;
 update private.arena_time_state set charge=s.charge where match_id=p_match and user_id=p_user;
end;$$;
create function private.arena_time_question(p_match uuid,p_user uuid) returns void language plpgsql set search_path='' as $$
declare ids text[]; position integer; bank_id text; stamp timestamptz;
begin
 if exists(select 1 from private.arena_time_instances where match_id=p_match and user_id=p_user and submitted_at is null) then return;end if;
 select question_ids into ids from private.arena_time_decks where match_id=p_match;
 select cursor into position from private.arena_time_state where match_id=p_match and user_id=p_user;
 bank_id:=ids[(position%array_length(ids,1))+1];stamp:=private.arena_time_now();
 insert into private.arena_time_instances(match_id,user_id,ordinal,question_id,issued_at,choice_ids,choice_order)
 values(p_match,p_user,position,bank_id,stamp,jsonb_build_object('A',gen_random_uuid(),'B',gen_random_uuid(),'C',gen_random_uuid(),'D',gen_random_uuid()),
  (select array_agg(key order by random()) from unnest(array['A','B','C','D'])key));
 update public.arena_time_matches set revision=revision+1 where id=p_match;
end;$$;

create function private.arena_time_finish(p_match uuid,p_reason text,p_winner uuid default null) returns void language plpgsql set search_path='' as $$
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
 update private.arena_time_state set effect=null,shield=false,protected_until=null,charge=0 where match_id=p_match;
 update private.arena_time_items set retired_at=stamp where match_id=p_match and consumed_at is null;
 insert into private.arena_time_events(match_id,kind,at) values(p_match,p_reason,stamp);
end;$$;
create function private.arena_time_settle(p_match uuid) returns void language plpgsql set search_path='' as $$
declare m public.arena_time_matches%rowtype; stamp timestamptz; rules jsonb; lost uuid[]; grace interval;
begin
 select * into strict m from public.arena_time_matches where id=p_match for update;
 if m.finalized_at is not null then return;end if;
 stamp:=private.arena_time_now();select d.rules into rules from private.arena_time_decks d where match_id=p_match;
 if m.status in('waiting','ready') and m.created_at+(rules->>'room_ttl_seconds')::integer*interval '1 second'<=stamp then
  perform private.arena_time_finish(p_match,'room_expired');return;
 end if;
 if m.status in('countdown','active') then
  grace:=(rules->>'disconnect_seconds')::integer*interval '1 second';
  select array_agg(user_id) into lost from private.arena_time_state where match_id=p_match and last_seen+grace<=stamp and last_seen+grace<m.ends_at;
  if array_length(lost,1)=2 then perform private.arena_time_finish(p_match,'both_disconnected');return;
  elsif array_length(lost,1)=1 then perform private.arena_time_finish(p_match,'disconnect',(select user_id from public.arena_time_players where match_id=p_match and user_id<>lost[1]));return;end if;
  if stamp>=m.ends_at then perform private.arena_time_finish(p_match,'time_limit');return;end if;
  if m.status='countdown' and stamp>=m.started_at then update public.arena_time_matches set status='active',revision=revision+1 where id=p_match;end if;
  update private.arena_time_state set effect=null where match_id=p_match and effect is not null and (effect->>'until')::timestamptz<=stamp;
 end if;
end;$$;
create function private.arena_time_sweep() returns integer language plpgsql set search_path='' as $$
declare item record; amount integer:=0;
begin
 for item in select id from public.arena_time_matches where finalized_at is null and
  (status in('waiting','ready') and created_at<private.arena_time_now()-interval '120 seconds' or status in('countdown','active')) order by id limit 25 for update skip locked loop
  perform private.arena_time_settle(item.id);amount:=amount+1;
 end loop;return amount;
end;$$;
create function public.arena_time_sweep() returns integer language sql security definer set search_path='' as $$select private.arena_time_sweep()$$;

create function private.arena_time_project(p_match uuid,p_user uuid) returns jsonb language plpgsql set search_path='' as $$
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
    'hint_available',q.hint is not null,'hint',case when i.hint_used then q.hint else null end,'fifty_used',cardinality(i.eliminated)>0,
    'choices',(select jsonb_agg(jsonb_build_object('id',i.choice_ids->>key,'text',q.choices->>key) order by ord) from unnest(i.choice_order) with ordinality t(key,ord) where not key=any(i.eliminated)));
  end if;
 end if;
 select jsonb_build_object('id',x.id,'correct',x.was_correct,'explanation',b.explanation,'at',x.submitted_at) into feedback
  from private.arena_time_instances x join private.arena_time_questions b on b.id=x.question_id
  where x.match_id=p_match and x.user_id=p_user and x.submitted_at is not null order by x.ordinal desc limit 1;
 return jsonb_build_object('server_now',private.arena_time_now(),'match',to_jsonb(m),'legacy_active',false,
  'players',(select jsonb_agg(to_jsonb(p) order by slot) from public.arena_time_players p where match_id=p_match),
  'question',question,'feedback',feedback,
  'own',jsonb_build_object('charge',s.charge,'shield',s.shield,'effect',s.effect,'protected_until',s.protected_until,
   'inventory',coalesce((select jsonb_agg(jsonb_build_object('id',id,'kind',kind) order by awarded_at,id) from private.arena_time_items where match_id=p_match and user_id=p_user and consumed_at is null and retired_at is null),'[]'::jsonb)),
  'opponent_status',(select jsonb_build_object('shield',shield,'protected_until',protected_until,'effect_until',effect->>'until') from private.arena_time_state where match_id=p_match and user_id=peer),
  'events',coalesce((select jsonb_agg(to_jsonb(e) order by at,id) from (select id,actor,target,kind,at from private.arena_time_events where match_id=p_match order by at desc,id desc limit 12)e),'[]'::jsonb));
end;$$;

create function private.arena_time_use(p_match uuid,p_user uuid,p_item uuid) returns void language plpgsql set search_path='' as $$
declare it private.arena_time_items%rowtype; m public.arena_time_matches%rowtype; me private.arena_time_state%rowtype;
 target_state private.arena_time_state%rowtype; i private.arena_time_instances%rowtype; q private.arena_time_questions%rowtype;
 peer uuid; target uuid; rules jsonb; stamp timestamptz; until_at timestamptz; blocked boolean:=false;
begin
 select * into strict m from public.arena_time_matches where id=p_match;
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
  if target_state.shield then
   blocked:=true;update private.arena_time_state set shield=false,protected_until=stamp+(rules->>'immunity_seconds')::numeric*interval '1 second' where match_id=p_match and user_id=target;
  else
   perform private.arena_time_question(p_match,target);
   select * into strict i from private.arena_time_instances where match_id=p_match and user_id=target and submitted_at is null;
   until_at:=least(m.ends_at,stamp+(rules->>case when it.kind='blackout' then 'blackout_seconds' else 'shuffle_seconds' end)::numeric*interval '1 second');
   update private.arena_time_state set effect=jsonb_build_object('id',it.id,'kind',it.kind,'question_instance_id',i.id,'until',until_at),
    protected_until=until_at+(rules->>'immunity_seconds')::numeric*interval '1 second' where match_id=p_match and user_id=target;
   if it.kind='shuffle' then
    -- Rotate a randomly shuffled permutation if it accidentally matches the old order.
    update private.arena_time_instances set choice_order=(select array_agg(key order by random()) from unnest(choice_order)key) where id=i.id;
    if (select choice_order=i.choice_order from private.arena_time_instances where id=i.id) then update private.arena_time_instances set choice_order=i.choice_order[2:4]||i.choice_order[1] where id=i.id;end if;
   end if;
  end if;
 elsif it.kind='shield' then
  if target_state.shield then raise exception 'Only one shield can be active' using errcode='P0001';end if;
  update private.arena_time_state set shield=true where match_id=p_match and user_id=p_user;
 else
  perform private.arena_time_question(p_match,p_user);
  select * into strict i from private.arena_time_instances where match_id=p_match and user_id=p_user and submitted_at is null;
  select * into strict q from private.arena_time_questions where id=i.question_id;
  if it.kind='hint' then
   if q.hint is null or i.hint_used then raise exception 'No unused verified hint for this question' using errcode='P0001';end if;
   update private.arena_time_instances set hint_used=true where id=i.id;
  else
   if cardinality(i.eliminated)>0 then raise exception '50/50 already used on this question' using errcode='P0001';end if;
   update private.arena_time_instances set eliminated=array(select key from unnest(array['A','B','C','D'])key where key<>q.correct_answer order by random() limit 2) where id=i.id;
  end if;
 end if;
 update private.arena_time_items set consumed_at=stamp where id=it.id;
 update public.arena_time_players set items_used=items_used+1 where match_id=p_match and user_id=p_user;
 insert into private.arena_time_events(match_id,actor,target,kind,at) values(p_match,p_user,target,case when blocked then 'shield_blocked' else it.kind end,stamp);
 perform private.arena_time_award(p_match,p_user);
 update public.arena_time_matches set revision=revision+1 where id=p_match;
end;$$;

create function public.arena_time_request(p_user_id uuid,p_action text,p_payload jsonb default '{}'::jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m public.arena_time_matches%rowtype; match uuid; v_mode text; v_duration integer; ids text[]; rules jsonb; stamp timestamptz;
 i private.arena_time_instances%rowtype; q private.arena_time_questions%rowtype; choice text; is_right boolean; peer uuid; rejected text;
begin
 perform private.assert_battle_student(p_user_id);
 if p_action is null or p_action not in('restore','matchmake','ready','answer','item','leave','cancel','history') then raise exception 'Invalid command' using errcode='22023';end if;
 if p_payload is null or jsonb_typeof(p_payload)<>'object' then raise exception 'Invalid payload' using errcode='22023';end if;
 -- Expired games are resolved on traffic; this never trusts a browser deadline.
 -- Matchmaking already acquires the global queue lock before any claim/match locks.
 if p_action='matchmake' then perform pg_advisory_xact_lock(hashtextextended('calculus-arena:battle-matchmaking',0));end if;
 perform private.arena_time_sweep();
 if p_action='history' then return jsonb_build_object('history',coalesce((select jsonb_agg(to_jsonb(x) order by x.finalized_at desc) from
  (select m.* from public.arena_time_matches m join public.arena_time_players p on p.match_id=m.id where p.user_id=p_user_id and m.finalized_at is not null order by m.finalized_at desc limit 5)x),'[]'::jsonb));end if;
 if p_action='matchmake' then
  if p_payload-array['mode','duration_seconds']<>'{}'::jsonb then raise exception 'Unexpected fields' using errcode='22023';end if;
  v_mode:=p_payload->>'mode';v_duration:=(p_payload->>'duration_seconds')::integer;
  if v_mode is null or v_mode not in('normal','items') or v_duration is null or v_duration not in(180,300) then raise exception 'Invalid mode/duration' using errcode='22023';end if;
  if exists(select 1 from public.battle_match_players where user_id=p_user_id and is_current) then raise exception 'Finish your ranked Battle first' using errcode='P0001';end if;
  select match_id into match from public.arena_time_players where user_id=p_user_id and is_current;
  if match is null then
   select mt.id into match from public.arena_time_matches mt join public.arena_time_players pl on pl.match_id=mt.id and pl.slot=1
    where mt.status='waiting' and mt.mode=v_mode and mt.duration_seconds=v_duration and pl.user_id<>p_user_id and pl.is_current and private.is_school_identity(pl.user_id)
    order by mt.created_at,mt.id limit 1 for update of mt;
   if match is null then
    select c.rules into rules from private.arena_time_config c;
    select array_agg(id order by wave,difficulty,unit,tie) into ids from
     (select id,unit,difficulty,row_number() over(partition by unit,difficulty order by random()) as wave,random() as tie from private.arena_time_questions where review_hold is null)x;
    if coalesce(array_length(ids,1),0)<4 then raise exception 'Question bank unavailable';end if;
    insert into public.arena_time_matches(mode,duration_seconds,created_at) values(v_mode,v_duration,private.arena_time_now()) returning id into match;
    insert into private.arena_time_decks values(match,ids,rules);
    insert into public.arena_time_players(match_id,user_id,slot) values(match,p_user_id,1);
   else
    insert into public.arena_time_players(match_id,user_id,slot) values(match,p_user_id,2);
    update public.arena_time_matches set status='ready',revision=revision+1 where id=match;
   end if;
   insert into private.arena_time_state(match_id,user_id,last_seen) values(match,p_user_id,private.arena_time_now());
  end if;
 elsif p_payload ? 'match_id' then match:=(p_payload->>'match_id')::uuid;
 else
  if exists(select 1 from public.battle_match_players where user_id=p_user_id and is_current) and not exists(select 1 from public.arena_time_players where user_id=p_user_id and is_current) then
   return jsonb_build_object('server_now',private.arena_time_now(),'match',null,'players','[]'::jsonb,'legacy_active',true);
  end if;
  select p.match_id into match from public.arena_time_players p join public.arena_time_matches mt on mt.id=p.match_id where p.user_id=p_user_id order by p.is_current desc,mt.created_at desc,mt.id limit 1;
 end if;
 if match is null then return jsonb_build_object('server_now',private.arena_time_now(),'match',null,'players','[]'::jsonb,'legacy_active',exists(select 1 from public.battle_match_players where user_id=p_user_id and is_current));end if;
 if not exists(select 1 from public.arena_time_players where match_id=match and user_id=p_user_id) then raise exception 'Match access denied' using errcode='42501';end if;
 perform private.arena_time_settle(match);
 select * into strict m from public.arena_time_matches where id=match for update;
 stamp:=private.arena_time_now();
 if m.ends_at is not null and stamp>=m.ends_at then
  perform private.arena_time_settle(match);
  return private.arena_time_project(match,p_user_id)||case when p_action not in('restore','matchmake') then jsonb_build_object('rejection','Match has ended') else '{}'::jsonb end;
 end if;
 select d.rules into rules from private.arena_time_decks d where match_id=match;
 if m.finalized_at is not null then
  return private.arena_time_project(match,p_user_id)||case when p_action not in('restore','matchmake') then jsonb_build_object('rejection','Match has ended') else '{}'::jsonb end;
 end if;
 update private.arena_time_state set last_seen=stamp where match_id=match and user_id=p_user_id;
 if p_action='ready' then
  if m.status not in('ready','countdown','active') then raise exception 'Wait for an opponent' using errcode='P0001';end if;
  update public.arena_time_players set ready=true where match_id=match and user_id=p_user_id and not ready;
  if m.status='ready' and (select count(*) from public.arena_time_players where match_id=match and ready)=2 then
   update public.arena_time_matches set status='countdown',started_at=stamp+(rules->>'countdown_seconds')::integer*interval '1 second',
    ends_at=stamp+((rules->>'countdown_seconds')::integer+m.duration_seconds)*interval '1 second',revision=revision+1 where id=match;
  end if;
 elsif p_action in('cancel','leave') then
  if p_action='cancel' and m.status<>'waiting' then raise exception 'Queue already paired; restore the match' using errcode='P0001';end if;
  select user_id into peer from public.arena_time_players where match_id=match and user_id<>p_user_id;
  perform private.arena_time_finish(match,case when m.status in('waiting','ready') then 'queue_cancelled' else 'forfeit' end,case when m.status in('waiting','ready') then null else peer end);
 elsif p_action in('answer','item') then
  if m.status<>'active' then raise exception 'Match not active' using errcode='P0001';end if;
  if p_action='item' then perform private.arena_time_use(match,p_user_id,(p_payload->>'item_id')::uuid);
  else
   select * into i from private.arena_time_instances where id=(p_payload->>'instance_id')::uuid and match_id=match and user_id=p_user_id;
   if i.id is null then raise exception 'Question access denied' using errcode='42501';end if;
   if i.submitted_at is not null then raise exception 'Answer already locked' using errcode='P0001';end if;
   if stamp<i.issued_at+(rules->>'minimum_answer_ms')::integer*interval '1 millisecond' then raise exception 'Question just opened; retry shortly' using errcode='P0001';end if;
   select key into choice from jsonb_each_text(i.choice_ids) where value=p_payload->>'choice_id';
   if choice is null or choice=any(i.eliminated) then raise exception 'Choice unavailable' using errcode='22023';end if;
   select * into strict q from private.arena_time_questions where id=i.question_id;is_right:=choice=q.correct_answer;
   update private.arena_time_instances set submitted_at=stamp,submitted_choice=choice,was_correct=is_right where id=i.id;
   update public.arena_time_players p set attempted=p.attempted+1,correct=p.correct+case when is_right then 1 else 0 end,score=p.score+case when is_right then 100 else 0 end where p.match_id=match and p.user_id=p_user_id;
   update private.arena_time_state set cursor=cursor+1,charge=case when m.mode='items' then least((rules->>'max_charge')::integer,charge+(rules->>case when is_right then 'charge_correct' else 'charge_incorrect' end)::integer) else 0 end where match_id=match and user_id=p_user_id;
   if m.mode='items' then perform private.arena_time_award(match,p_user_id);end if;
   update public.arena_time_matches set revision=revision+1 where id=match;
  end if;
 end if;
 if (select status='active' from public.arena_time_matches where id=match) then perform private.arena_time_question(match,p_user_id);end if;
 return private.arena_time_project(match,p_user_id);
end;$$;

-- Restrict every new private table/helper despite broad hosted default grants.
do $$declare r record;begin
 for r in select tablename from pg_tables where schemaname='private' and tablename like 'arena_time_%' loop
  execute format('alter table private.%I enable row level security',r.tablename);
  execute format('revoke all on private.%I from public,anon,authenticated,service_role',r.tablename);
 end loop;
 for r in select p.oid::regprocedure as signature from pg_proc p join pg_namespace n on n.oid=p.pronamespace where p.proname like 'arena_time_%' and n.nspname in('public','private') loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',r.signature);
 end loop;
end;$$;
grant execute on function private.arena_time_member(uuid) to authenticated;
grant execute on function public.arena_time_request(uuid,text,jsonb),public.arena_time_sweep() to service_role;
do $$begin
 if exists(select 1 from pg_publication where pubname='supabase_realtime') then
  alter publication supabase_realtime add table public.arena_time_matches,public.arena_time_players;
 end if;
end;$$;
commit;
