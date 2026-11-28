-- Additive gameplay response update. No data deletion, auth, XP, rating or RLS changes.
-- Apply before deploying the matching client. Existing applied migrations stay intact.
begin;
-- Derive the gate from accepted private answers: reconnects, tabs and forged requests
-- cannot skip it. No sleeping transaction, public penalty table or client clock trust.
create function private.arena_time_answer_available_at(p_match uuid,p_user uuid) returns timestamptz
language sql stable set search_path='' as $$
 select case when not was_correct then submitted_at+interval '2.5 seconds' end
 from private.arena_time_instances where match_id=p_match and user_id=p_user and submitted_at is not null
 order by ordinal desc limit 1
$$;
revoke all on function private.arena_time_answer_available_at(uuid,uuid) from public,anon,authenticated,service_role;

-- Only settle games that need attention. Answer/restore/item requests settle their
-- own match, avoiding cross-match locks and all-active-game scans on every answer.
create or replace function private.arena_time_sweep() returns integer language plpgsql set search_path='' as $$
declare item record; amount integer:=0; stamp timestamptz:=private.arena_time_now();
begin
 for item in
  select m.id from public.arena_time_matches m join private.arena_time_decks d on d.match_id=m.id
  where m.finalized_at is null and (
   (m.status in('waiting','ready') and m.created_at+(d.rules->>'room_ttl_seconds')::integer*interval '1 second'<=stamp)
   or (m.status in('countdown','active') and (m.ends_at<=stamp or (m.status='countdown' and m.started_at<=stamp)
    or exists(select 1 from private.arena_time_state s where s.match_id=m.id
     and s.last_seen+(d.rules->>'disconnect_seconds')::integer*interval '1 second'<=stamp
     and s.last_seen+(d.rules->>'disconnect_seconds')::integer*interval '1 second'<m.ends_at))))
  order by m.id limit 25 for update of m skip locked
 loop perform private.arena_time_settle(item.id);amount:=amount+1;end loop;
 return amount;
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
  'players',(select jsonb_agg(to_jsonb(p)||jsonb_build_object('nickname',coalesce(pr.nickname,'Student'),'hasPhoto',pr.profile_image_path is not null) order by p.slot) from public.arena_time_players p join public.profiles pr on pr.id=p.user_id where p.match_id=p_match),
  'question',question,'feedback',feedback,
  'own',jsonb_build_object('answer_available_at',private.arena_time_answer_available_at(p_match,p_user),'charge',s.charge,'shield',s.shield,'reflect',s.reflect,'streak',(select count(*) from private.arena_time_instances x where x.match_id=p_match and x.user_id=p_user and x.was_correct=true and x.ordinal>coalesce((select max(z.ordinal) from private.arena_time_instances z where z.match_id=p_match and z.user_id=p_user and z.was_correct=false),-1)),'effect',s.effect,'protected_until',s.protected_until,
   'inventory',coalesce((select jsonb_agg(jsonb_build_object('id',id,'kind',kind) order by awarded_at,id) from private.arena_time_items where match_id=p_match and user_id=p_user and consumed_at is null and retired_at is null),'[]'::jsonb)),
  'opponent_status',(select jsonb_build_object('shield',shield,'reflect',reflect,'protected_until',protected_until,'effect_until',effect->>'until') from private.arena_time_state where match_id=p_match and user_id=peer),
  'events',coalesce((select jsonb_agg(to_jsonb(e) order by sequence) from (select id,actor,target,kind,at,sequence,case when kind<>'item_acquired' or actor=p_user then item_kind end as item_kind,case when actor=p_user then item_id end as item_id from private.arena_time_events where match_id=p_match order by sequence desc limit 32)e),'[]'::jsonb));
end;$$;

create or replace function private.arena_time_submission_guard() returns trigger language plpgsql set search_path='' as $$
begin
 if new.submitted_at is not null and old.submitted_at is null and private.arena_time_answer_available_at(new.match_id,new.user_id)>private.arena_time_now() then
  raise exception 'Incorrect answer penalty active' using errcode='P0001';
 end if;
 if new.submitted_at is not null and old.submitted_at is null and exists(
  select 1 from private.arena_time_state s where s.match_id=new.match_id and s.user_id=new.user_id
   and s.effect->>'kind'='blackout' and (s.effect->>'until')::timestamptz>private.arena_time_now()
 ) then raise exception 'Blackout active; wait for the screen to restore' using errcode='P0001';end if;
 return new;
end;$$;

create or replace function public.arena_time_request(p_user_id uuid,p_action text,p_payload jsonb default '{}'::jsonb) returns jsonb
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
 if p_action in('matchmake','history') then perform private.arena_time_sweep();end if;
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
   if private.arena_time_answer_available_at(match,p_user_id)>stamp then raise exception 'Incorrect answer penalty active' using errcode='P0001';end if;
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

-- The fixed-question ranked mode exposes ONLY the requesting player's accepted
-- correctness, never the opponent's live answer or the answer key.
create function private.battle_response_clock() returns timestamptz language sql volatile set search_path='' as $$select clock_timestamp()$$;
create function private.battle_answer_available_at(p_match uuid,p_user uuid) returns timestamptz
language sql stable set search_path='' as $$
 select case when not a.is_correct then a.submitted_at+interval '2.5 seconds' end
 from private.battle_answers a join public.battle_matches m on m.id=a.match_id
 where a.match_id=p_match and a.user_id=p_user order by array_position(m.question_ids,a.question_id) desc limit 1
$$;
revoke all on function private.battle_response_clock(),private.battle_answer_available_at(uuid,uuid) from public,anon,authenticated,service_role;
create or replace function public.battle_submit_answer(p_user_id uuid,p_match_id uuid,p_question_id text,p_submitted_answer text,p_is_correct boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare m public.battle_matches%rowtype; p public.battle_match_players%rowtype; stamp timestamptz;
begin
  perform private.assert_battle_student(p_user_id);
  -- Reject outsiders before locking/revealing existence of a match. Re-read progress after the lock.
  if not exists(select 1 from public.battle_match_players where match_id=p_match_id and user_id=p_user_id) then
    raise exception 'Match access denied' using errcode='42501';
  end if;
  select * into strict m from public.battle_matches where id=p_match_id for update;
  select * into p from public.battle_match_players where match_id=p_match_id and user_id=p_user_id;
  if p.user_id is null then raise exception 'Match access denied' using errcode='42501'; end if;
  if m.status='countdown' and private.battle_response_clock()>=m.started_at then
    update public.battle_matches set status='active',revision=revision+1 where id=p_match_id;
    m.status:='active';
  end if;
  if m.status<>'active' then raise exception 'Match is not active' using errcode='P0001'; end if;
  if p.submitted_count>=5 or m.question_ids[p.submitted_count+1]<>p_question_id then
    raise exception 'Question already answered or out of order' using errcode='P0001';
  end if;
  if p_submitted_answer is null or length(p_submitted_answer) not between 1 and 64 or p_is_correct is null then
    raise exception 'Invalid answer';
  end if;
  stamp:=private.battle_response_clock();
  if private.battle_answer_available_at(p_match_id,p_user_id)>stamp then
    raise exception 'Incorrect answer penalty active' using errcode='P0001';
  end if;
  insert into private.battle_answers(match_id,user_id,question_id,submitted_answer,is_correct,submitted_at)
    values(p_match_id,p_user_id,p_question_id,p_submitted_answer,p_is_correct,stamp);
  update public.battle_match_players set submitted_count=submitted_count+1,
    finished_at=case when submitted_count=4 then stamp else null end where match_id=p_match_id and user_id=p_user_id;
  update public.battle_matches set revision=revision+1 where id=p_match_id;
  perform private.finalize_battle(p_match_id);
  return p_match_id;
end;
$$;
create or replace function public.battle_snapshot(p_user_id uuid,p_match_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
declare m public.battle_matches%rowtype; v_id uuid; peer uuid; r public.battle_rematch_requests%rowtype;
begin
  perform private.assert_battle_student(p_user_id);
  perform private.expire_waiting_ranked_queues();
  if p_match_id is null then
    select match_id into v_id from public.battle_match_players where user_id=p_user_id order by is_current desc,joined_at desc,match_id limit 1;
  else v_id:=p_match_id; end if;
  if v_id is null then return jsonb_build_object('server_now',private.battle_response_clock(),'match',null,'players','[]'::jsonb,'rivalry',null,'rematch',null); end if;
  if not exists(select 1 from public.battle_match_players where match_id=v_id and user_id=p_user_id) then
    raise exception 'Match access denied' using errcode='42501';
  end if;
  select * into strict m from public.battle_matches where id=v_id for update;
  if m.status='countdown' and clock_timestamp()>=m.started_at then
    update public.battle_matches set status='active',revision=revision+1 where id=v_id returning * into m;
  end if;
  select user_id into peer from public.battle_match_players where match_id=v_id and user_id<>p_user_id;
  -- Lazy expiry has no presence dependency and never creates or changes a Battle.
  update public.battle_rematch_requests set status='expired' where source_match_id=v_id and status='requested' and expires_at<=clock_timestamp();
  select * into r from public.battle_rematch_requests where source_match_id=v_id;
  return jsonb_build_object('server_now',private.battle_response_clock(),'match',to_jsonb(m),
    'players',(select jsonb_agg(to_jsonb(p) order by player_slot) from public.battle_match_players p where match_id=v_id),
    'answer_available_at',private.battle_answer_available_at(v_id,p_user_id),
    'feedback',(select jsonb_build_object('id',a.question_id,'correct',a.is_correct,'at',a.submitted_at) from private.battle_answers a where a.match_id=v_id and a.user_id=p_user_id order by array_position(m.question_ids,a.question_id) desc limit 1),
    'rivalry',case when peer is not null then private.battle_rivalry(p_user_id,peer) else null end,
    'rematch',case when r.source_match_id is not null then to_jsonb(r) else null end);
end;
$$;
commit;
