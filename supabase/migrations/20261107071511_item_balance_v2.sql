-- Existing item engine, match locks and accepted-answer ledger remain authoritative.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
alter table private.arena_time_state add column shield_until timestamptz,
 add column freeze_until timestamptz, add column blackout_until timestamptz,
 add column double_points boolean not null default false;
alter table private.arena_time_instances add column points_multiplier integer not null default 1 check(points_multiplier in(1,2));
update private.arena_time_items set retired_at=private.arena_time_now() where kind='reflect' and consumed_at is null and retired_at is null;
update private.arena_time_state set reflect=false,shield=false,
 blackout_until=case when effect->>'kind'='blackout' then (effect->>'until')::timestamptz end;
alter table private.arena_time_items drop constraint arena_time_items_kind_check;
alter table private.arena_time_items add constraint arena_time_items_kind_check check
 (kind in('blackout','freeze','shuffle','shield','fifty_fifty','double_points') or
 (kind in('reflect','hint') and (consumed_at is not null or retired_at is not null)));
update private.arena_time_config set rules=rules||'{"inventory_capacity":3,"item_balance_version":2,"weights":{"blackout":15,"freeze":15,"shield":25,"shuffle":15,"fifty_fifty":15,"double_points":15}}'::jsonb;
update private.arena_time_decks set rules=rules||'{"inventory_capacity":3,"item_balance_version":2,"weights":{"blackout":15,"freeze":15,"shield":25,"shuffle":15,"fifty_fifty":15,"double_points":15}}'::jsonb where exists(select 1 from public.arena_time_matches m where m.id=match_id and m.finalized_at is null);
-- Retire overflow/third copies in unfinished legacy inventories only.
with ranked as (select id,row_number() over(partition by match_id,user_id order by awarded_at,id) slot,
 row_number() over(partition by match_id,user_id,kind order by awarded_at,id) copy
 from private.arena_time_items where consumed_at is null and retired_at is null)
update private.arena_time_items set retired_at=private.arena_time_now() where id in(select id from ranked where slot>3 or copy>2);
-- Extend bounded awards only for the explicit Double Points multiplier.
do $$declare name text;begin
 select conname into strict name from pg_constraint where conrelid='private.arena_time_instances'::regclass and contype='c' and pg_get_constraintdef(oid) like '%awarded_points%';
 execute format('alter table private.arena_time_instances drop constraint %I',name);
end;$$;
alter table private.arena_time_instances add constraint arena_time_instances_awarded_points_check check
 (awarded_points is null or (submitted_at is not null and ((was_correct and awarded_points in(100,150,200,250,300,400,500,600)) or (not was_correct and awarded_points=0))));
alter table public.arena_time_players drop constraint arena_time_score_bounds;
alter table public.arena_time_players add constraint arena_time_score_bounds check(score>=correct::bigint*100 and score<=correct::bigint*600 and score%50=0);
create or replace function private.arena_time_pick(p_rules jsonb) returns text language plpgsql volatile set search_path='' as $$
declare choice text; total numeric; draw numeric;
begin
 select sum(value::numeric) into total from jsonb_each_text(p_rules->'weights');
 if total is null or total<=0 then raise exception 'Invalid item distribution';end if;
 draw:=random()*total;
 for choice in select key from jsonb_each_text(p_rules->'weights') order by key loop
  draw:=draw-(p_rules->'weights'->>choice)::numeric;if draw<0 then return choice;end if;
 end loop;
 raise exception 'Invalid item distribution';
end;$$;
create or replace function private.arena_time_award(p_match uuid,p_user uuid) returns void language plpgsql set search_path='' as $$
declare weights jsonb; chosen text; awarded uuid;
begin
 perform id from public.arena_time_matches where id=p_match for update;
 if (select count(*) from private.arena_time_items where match_id=p_match and user_id=p_user and consumed_at is null and retired_at is null)>=3 then return;end if;
 select jsonb_object_agg(key,value) into weights from jsonb_each((select rules->'weights' from private.arena_time_decks where match_id=p_match)) w
 where (select count(*) from private.arena_time_items where match_id=p_match and user_id=p_user and kind=w.key and consumed_at is null and retired_at is null)<2;
 chosen:=private.arena_time_pick(jsonb_build_object('weights',weights));
 insert into private.arena_time_items(match_id,user_id,kind,awarded_at) values(p_match,p_user,chosen,private.arena_time_now()) returning id into awarded;
 insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id) values(p_match,p_user,p_user,'item_acquired',private.arena_time_now(),chosen,awarded);
end;$$;
create or replace function private.arena_time_use(p_match uuid,p_user uuid,p_item uuid) returns void language plpgsql set search_path='' as $$
declare it private.arena_time_items%rowtype; m public.arena_time_matches%rowtype;
 target_state private.arena_time_state%rowtype; i private.arena_time_instances%rowtype; q private.arena_time_questions%rowtype;
 peer uuid; target uuid; rules jsonb; stamp timestamptz; until_at timestamptz; reflected boolean:=false; blocked boolean:=false;
begin
 select * into strict m from public.arena_time_matches where id=p_match for update;
 if m.mode<>'items' or m.status<>'active' or private.arena_time_now()>=m.ends_at then raise exception 'Item Battle must be active' using errcode='P0001';end if;
 select * into it from private.arena_time_items where id=p_item and match_id=p_match and user_id=p_user;
 if it.id is null then raise exception 'Item access denied' using errcode='42501';end if;
 if it.consumed_at is not null or it.retired_at is not null then raise exception 'Item already consumed' using errcode='P0001';end if;
 stamp:=private.arena_time_now();select d.rules into rules from private.arena_time_decks d where match_id=p_match;
 select user_id into strict peer from public.arena_time_players where match_id=p_match and user_id<>p_user;
 target:=case when it.kind in('blackout','freeze','shuffle') then peer else p_user end;
 select * into strict target_state from private.arena_time_state where match_id=p_match and user_id=target;
 if it.kind in('blackout','freeze','shuffle') then
  if it.kind in('blackout','freeze') and target_state.protected_until>stamp then raise exception 'Opponent is protected; item not consumed' using errcode='P0001';end if;
  if target_state.shield and target_state.shield_until>stamp then
   blocked:=true;
   update private.arena_time_state set shield=false,shield_until=null where match_id=p_match and user_id=target;
   insert into private.arena_time_events(match_id,actor,target,kind,at,item_kind,item_id) values(p_match,p_user,target,'shield_blocked',stamp,it.kind,it.id);
  else
   perform private.arena_time_question(p_match,target);
   select * into strict i from private.arena_time_instances where match_id=p_match and user_id=target and submitted_at is null;
   until_at:=least(m.ends_at,stamp+case it.kind when 'blackout' then interval '3 seconds' when 'freeze' then interval '2 seconds' else interval '0.75 seconds' end);
   if it.kind='blackout' then
    update private.arena_time_state set blackout_until=until_at,protected_until=until_at+interval '8 seconds' where match_id=p_match and user_id=target;
   elsif it.kind='freeze' then
    update private.arena_time_state set freeze_until=until_at,protected_until=until_at+interval '8 seconds' where match_id=p_match and user_id=target;
   else
    update private.arena_time_state set effect=jsonb_build_object('id',it.id,'kind','shuffle','question_instance_id',i.id,'until',until_at) where match_id=p_match and user_id=target;
    update private.arena_time_instances set choice_order=(select array_agg(key order by random()) from unnest(choice_order)key) where id=i.id;
    if (select choice_order=i.choice_order from private.arena_time_instances where id=i.id) then update private.arena_time_instances set choice_order=i.choice_order[2:4]||i.choice_order[1] where id=i.id;end if;
   end if;
  end if;
 elsif it.kind='shield' then
  if target_state.shield and target_state.shield_until>stamp then raise exception 'Only one shield can be active' using errcode='P0001';end if;
  update private.arena_time_state set shield=true,shield_until=least(m.ends_at,stamp+interval '20 seconds') where match_id=p_match and user_id=p_user;
 elsif it.kind='double_points' then
  if target_state.double_points then raise exception 'Double Points already active' using errcode='P0001';end if;
  update private.arena_time_state set double_points=true where match_id=p_match and user_id=p_user;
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

 update public.arena_time_matches set revision=revision+1 where id=p_match;
end;$$;

do $$
declare d text; a text; b text;
begin
 d:=pg_get_functiondef('public.arena_time_request(uuid,text,jsonb)'::regprocedure);
 a:='if m.mode=''items'' then perform private.arena_time_award(match,p_user_id);end if;';b:='if m.mode=''items'' and is_right then perform private.arena_time_award(match,p_user_id);end if;';
 if strpos(d,a)=0 then raise exception 'Unexpected item engine anchor: public.arena_time_request(uuid,text,jsonb)';end if;
 execute replace(d,a,b);
 d:=pg_get_functiondef('public.arena_time_request(uuid,text,jsonb)'::regprocedure);
 a:='private.arena_time_base_points(rules,i.question_id)';b:='private.arena_time_base_points(rules,i.question_id)*(case when (select double_points from private.arena_time_state where match_id=match and user_id=p_user_id) then 2 else 1 end)';
 if strpos(d,a)=0 then raise exception 'Unexpected item engine anchor: public.arena_time_request(uuid,text,jsonb)';end if;
 execute replace(d,a,b);
 d:=pg_get_functiondef('public.arena_time_request(uuid,text,jsonb)'::regprocedure);
 a:='set cursor=cursor+1,charge=';b:='set cursor=cursor+1,double_points=false,charge=';
 if strpos(d,a)=0 then raise exception 'Unexpected item engine anchor: public.arena_time_request(uuid,text,jsonb)';end if;
 execute replace(d,a,b);
 d:=pg_get_functiondef('private.arena_time_points_guard()'::regprocedure);
 a:='expected:=case when new.was_correct then private.arena_time_base_points(rules,new.question_id) else 0 end;';b:='new.points_multiplier:=case when (select double_points from private.arena_time_state where match_id=new.match_id and user_id=new.user_id) then 2 else 1 end;
  expected:=case when new.was_correct then private.arena_time_base_points(rules,new.question_id)*new.points_multiplier else 0 end;';
 if strpos(d,a)=0 then raise exception 'Unexpected item engine anchor: private.arena_time_points_guard()';end if;
 execute replace(d,a,b);
 d:=pg_get_functiondef('private.arena_time_points_guard()'::regprocedure);
 a:='if old.submitted_at is not null and (';b:='if old.submitted_at is not null and (new.points_multiplier is distinct from old.points_multiplier or ';
 if strpos(d,a)=0 then raise exception 'Unexpected item engine anchor: private.arena_time_points_guard()';end if;
 execute replace(d,a,b);
 d:=pg_get_functiondef('private.arena_time_submission_guard()'::regprocedure);
 a:='and s.effect->>''kind''=''blackout'' and (s.effect->>''until'')::timestamptz>private.arena_time_now()';b:='and (s.blackout_until>private.arena_time_now() or s.freeze_until>private.arena_time_now())';
 if strpos(d,a)=0 then raise exception 'Unexpected item engine anchor: private.arena_time_submission_guard()';end if;
 execute replace(d,a,b);
 d:=pg_get_functiondef('private.arena_time_project(uuid,uuid)'::regprocedure);
 a:='''shield'',s.shield,''reflect'',s.reflect,';b:='''shield'',coalesce(s.shield and s.shield_until>private.arena_time_now(),false),''reflect'',false,''shield_until'',s.shield_until,''freeze_until'',s.freeze_until,''blackout_until'',s.blackout_until,''double_points'',s.double_points,';
 if strpos(d,a)=0 then raise exception 'Unexpected item engine anchor: private.arena_time_project(uuid,uuid)';end if;
 execute replace(d,a,b);
 d:=pg_get_functiondef('private.arena_time_project(uuid,uuid)'::regprocedure);
 a:='''shield'',shield,''reflect'',reflect,';b:='''shield'',coalesce(shield and shield_until>private.arena_time_now(),false),''reflect'',false,''shield_until'',shield_until,''freeze_until'',freeze_until,''blackout_until'',blackout_until,';
 if strpos(d,a)=0 then raise exception 'Unexpected item engine anchor: private.arena_time_project(uuid,uuid)';end if;
 execute replace(d,a,b);
 d:=pg_get_functiondef('private.arena_time_finish(uuid,text,uuid)'::regprocedure);
 a:='set effect=null,shield=false,reflect=false,';b:='set effect=null,shield=false,reflect=false,shield_until=null,freeze_until=null,blackout_until=null,double_points=false,';
 if strpos(d,a)=0 then raise exception 'Unexpected item engine anchor: private.arena_time_finish(uuid,text,uuid)';end if;
 execute replace(d,a,b);
end;$$;
drop trigger arena_time_points_guard on private.arena_time_instances;
create trigger arena_time_points_guard before update of submitted_at,was_correct,awarded_points,question_id,submitted_choice,points_multiplier
 on private.arena_time_instances for each row execute function private.arena_time_points_guard();
commit;
