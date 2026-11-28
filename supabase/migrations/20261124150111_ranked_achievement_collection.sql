-- Achievement progression is independent of RP, XP and gameplay.
begin;
set local lock_timeout='5s';
select pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season',0));

create table private.achievement_catalog (
 id text primary key, metric text, target integer not null check(target>=0), title text
);
insert into private.achievement_catalog(id,metric,target,title) values
 ('first_blood','wins',1,'Arena Rookie'),
 ('contender','wins',5,null),
 ('rising_star','wins',10,null),
 ('veteran','wins',25,'Arena Veteran'),
 ('elite_competitor','wins',50,null),
 ('centurion','wins',100,'Centurion'),
 ('experienced_solver','unique_correct',100,null),
 ('walking_calculator','unique_correct',500,'Walking Calculator'),
 ('perfect_run','perfect_attempts',5,'Perfect Solver'),
 ('precision_solver','perfect_attempts',8,null),
 ('flawless_victory','perfect_win_attempts',8,'Flawless Victor'),
 ('the_perfectionist','perfect_win_attempts',10,'The Perfectionist'),
 ('sharp_mind','hard_correct',25,null),
 ('brilliant_mind','hard_correct',100,'Brilliant Mind'),
 ('unstoppable','answer_streak',10,null),
 ('beyond_limits','answer_streak',15,'Beyond Limits'),
 ('hot_streak','win_streak',3,'On Fire'),
 ('dominant','win_streak',5,'Dominant'),
 ('giant_slayer','upset_rp',1000,'Giant Slayer'),
 ('against_the_odds','upset_rp',2000,'Against the Odds'),
 ('golden_solver','tier_rp',10000,null),
 ('platinum_mind','tier_rp',10500,null),
 ('diamond_solver','tier_rp',11000,'Diamond Solver'),
 ('master_of_the_arena','tier_rp',11500,'Master of the Arena'),
 ('limit_breaker','unit_1',20,'Limit Breaker'),
 ('differentiation_expert','unit_2',20,null),
 ('chain_reaction','unit_3',20,null),
 ('applied_genius','unit_4',20,null),
 ('curve_whisperer','unit_5',20,'Curve Whisperer'),
 ('calculus_master','mastery_count',5,'Calculus Master'),
 ('guardian','shield_blocks',10,null),
 ('untouchable','shield_blocks',50,'Untouchable'),
 ('lights_out','blackouts',25,null),
 ('chaos_theory','shuffles',25,null),
 ('double_trouble','doubled_correct',50,'Double Trouble'),
 ('tactician','manual_types_win',4,'Tactician'),
 ('season_finisher',null,1,null),
 ('season_podium',null,1,'Podium Solver'),
 ('season_champion',null,1,'Season Champion'),
 ('hall_of_fame',null,3,'Hall of Famer'),
 ('rival',null,0,'Rivalry Veteran'),
 ('speed_demon',null,0,'Speed Solver');

alter table public.user_achievements drop constraint user_achievements_achievement_id_check,
 add constraint user_achievements_catalog_fk foreign key(achievement_id) references private.achievement_catalog(id);

create table private.achievement_matches (
 match_id uuid not null references private.ranked_results(match_id) on delete cascade,
 user_id uuid not null references public.profiles(id) on delete cascade,
 season_id date not null references public.ranked_seasons(id),
 settled_at timestamptz not null,
 won boolean not null,
 win_streak integer not null,
 tier_rp integer,
 perfect_attempts integer not null,
 answer_streak integer not null,
 upset_rp integer not null,
 shield_blocks integer not null,
 blackouts integer not null,
 shuffles integer not null,
 doubled_correct integer not null,
 manual_types_win integer not null,
 primary key(match_id,user_id)
);
create index achievement_user_history on private.achievement_matches(user_id,settled_at desc,match_id desc);
create index achievement_user_placement on private.achievement_matches(user_id,season_id);

create table private.achievement_questions (
 user_id uuid not null references public.profiles(id) on delete cascade,
 question_id text not null,
 unit integer not null,
 first_at timestamptz not null,
 first_instance uuid not null,
 first_correct boolean not null,
 ever_correct boolean not null,
 hard_correct boolean not null,
 primary key(user_id,question_id)
);

alter table private.achievement_catalog enable row level security;
alter table private.achievement_matches enable row level security;
alter table private.achievement_questions enable row level security;
revoke all on private.achievement_catalog,private.achievement_matches,private.achievement_questions
 from public,anon,authenticated,service_role;

-- Private evidence from an already-counted result. The live caller serializes
-- by match and profile. Replay uses the same path and a unique per-player key.
create function private.capture_achievement_match(p_match uuid,p_user uuid,p_winner uuid,p_reason text)
returns boolean language plpgsql set search_path='' as $$
declare
 r private.ranked_results%rowtype;
 own public.arena_time_players%rowtype;
 deck jsonb;
 peer uuid;
 won_match boolean:=coalesce(p_user=p_winner,false);
 eligible boolean:=false;
 streak integer;
 own_after integer;
 rating_gap integer:=0;
 longest integer:=0;
 perfect integer:=0;
 blocks integer:=0;
 blackouts integer:=0;
 shuffles integer:=0;
 doubled integer:=0;
 manual_types integer:=0;
begin
 select * into r from private.ranked_results
 where match_id=p_match and counted and reset_excluded_at is null and p_user in(player_a,player_b);
 if not found or exists(select 1 from private.achievement_matches where match_id=p_match and user_id=p_user)
 then return false;end if;
 peer:=case when r.player_a=p_user then r.player_b else r.player_a end;

 if r.arena_match_id is not null and p_reason='time_limit' then
  select * into strict own from public.arena_time_players where match_id=p_match and user_id=p_user;
  select rules into strict deck from private.arena_time_decks where match_id=p_match;
  eligible:=own.attempted>=coalesce((deck->>'xp_minimum_attempts')::integer,5);
 end if;

 select coalesce((
   select win_streak from private.achievement_matches
   where user_id=p_user order by settled_at desc,match_id desc limit 1
 ),0) into streak;
 streak:=case when not won_match then 0 when eligible then streak+1 else streak end;

 -- Use the private pre/post Elo ledger, with five earlier counted matches
 -- required for both sides of an upset. Never use visible/provisional RP.
 if (select count(*) from private.achievement_matches where user_id=p_user and season_id=r.season_id)>=4 then
  own_after:=(r.payload->'players'->p_user::text->>'after')::integer*10;
 end if;
 if eligible and won_match and (
  select count(*) from private.achievement_matches
  where user_id=p_user and season_id=r.season_id
 )>=5 and (
  select count(*) from private.achievement_matches
  where user_id=peer and season_id=r.season_id and match_id<>p_match
 )>=5 then
  rating_gap:=greatest(0,10*((r.payload->'players'->peer::text->>'before')::integer
    -(r.payload->'players'->p_user::text->>'before')::integer));
 end if;

 if eligible then
  if own.correct=own.attempted then perfect:=own.attempted;end if;
  with answers as (
   select was_correct, sum(case when was_correct then 0 else 1 end) over(order by ordinal) as run
   from private.arena_time_instances where match_id=p_match and user_id=p_user and submitted_at is not null
  ), runs as (
   select count(*) filter(where was_correct)::integer as length from answers group by run
  ) select coalesce(max(length),0) into longest from runs;

  insert into private.achievement_questions as existing
   (user_id,question_id,unit,first_at,first_instance,first_correct,ever_correct,hard_correct)
  with attempts as (
   select distinct on (i.question_id) i.question_id,q.unit,i.submitted_at,i.id,i.was_correct,
    bool_or(i.was_correct) over(partition by i.question_id) as ever_correct
   from private.arena_time_instances i join private.arena_time_questions q on q.id=i.question_id
   where i.match_id=p_match and i.user_id=p_user and i.submitted_at is not null
   order by i.question_id,i.submitted_at,i.ordinal
  ) select p_user,question_id,unit,submitted_at,id,was_correct,ever_correct,
     ever_correct and coalesce((deck->'question_points'->>question_id)::integer>=250,false)
    from attempts
  on conflict (user_id,question_id) do update set
   first_at=least(existing.first_at,excluded.first_at),
   first_instance=case when (excluded.first_at,excluded.first_instance)<(existing.first_at,existing.first_instance)
     then excluded.first_instance else existing.first_instance end,
   first_correct=case when (excluded.first_at,excluded.first_instance)<(existing.first_at,existing.first_instance)
     then excluded.first_correct else existing.first_correct end,
   ever_correct=existing.ever_correct or excluded.ever_correct,
   hard_correct=existing.hard_correct or excluded.hard_correct;

  -- Match event IDs to the item instance, its owner, and its consumption.
  -- A consumed attack can still be blocked or reflected and earns no attack credit.
  with used as (
   select distinct i.id,i.kind,i.user_id,e.target
   from private.arena_time_events e join private.arena_time_items i
    on i.id=e.item_id and i.match_id=e.match_id and i.kind=e.item_kind
     and i.user_id=e.actor and i.consumed_at=e.at
   where e.match_id=p_match and e.kind='item_used'
  ), successful as (
   select u.* from used u where u.user_id=p_user
    and ((u.kind in('blackout','shuffle') and u.target=peer) or
         (u.kind in('double_points','fifty_fifty') and u.target=p_user))
    and not exists(select 1 from private.arena_time_events e where e.match_id=p_match and e.item_id=u.id
      and e.kind in('shield_blocked','attack_reflected','attack_absorbed'))
  )
  select count(*) filter(where kind='blackout'),count(*) filter(where kind='shuffle'),count(distinct kind)
   into blackouts,shuffles,manual_types from successful;

  select count(distinct e.item_id) into blocks
  from private.arena_time_events e join private.arena_time_items i
   on i.id=e.item_id and i.match_id=e.match_id and i.kind=e.item_kind
    and i.user_id=e.actor and i.consumed_at=e.at
  where e.match_id=p_match and e.kind='shield_blocked' and e.target=p_user and e.actor=peer
    and e.item_kind in('blackout','shuffle','freeze')
    and exists(select 1 from private.arena_time_events used where used.match_id=p_match
      and used.item_id=e.item_id and used.kind='item_used' and used.actor=peer);

  select count(*) into doubled from private.arena_time_instances
   where match_id=p_match and user_id=p_user and submitted_at is not null and was_correct
    and points_multiplier=2 and awarded_points is not null;
 end if;

 insert into private.achievement_matches(
  match_id,user_id,season_id,settled_at,won,win_streak,tier_rp,perfect_attempts,answer_streak,upset_rp,
  shield_blocks,blackouts,shuffles,doubled_correct,manual_types_win
 ) values(
  p_match,p_user,r.season_id,r.completed_at,won_match,streak,own_after,perfect,longest,rating_gap,
  blocks,blackouts,shuffles,doubled,case when won_match then manual_types else 0 end
 );
 return true;
end;$$;

create function private.achievement_progress(p_user uuid)
returns table(id text,value integer,accuracy numeric,eligible boolean)
language sql stable set search_path='' as $$
 with match_metrics as (
  select jsonb_build_object(
   'wins',count(*) filter(where m.won), 'win_streak',coalesce((
    select last.win_streak from private.achievement_matches last where last.user_id=p_user
    order by last.settled_at desc,last.match_id desc limit 1),0),
   'tier_rp',coalesce(max(m.tier_rp),0), 'perfect_attempts',coalesce(max(m.perfect_attempts),0),
   'perfect_win_attempts',coalesce(max(m.perfect_attempts) filter(where m.won),0),
   'answer_streak',coalesce(max(m.answer_streak),0), 'upset_rp',coalesce(max(m.upset_rp),0),
   'shield_blocks',coalesce(sum(m.shield_blocks),0), 'blackouts',coalesce(sum(m.blackouts),0),
   'shuffles',coalesce(sum(m.shuffles),0), 'doubled_correct',coalesce(sum(m.doubled_correct),0),
   'manual_types_win',coalesce(max(m.manual_types_win),0)) as metrics
  from private.achievement_matches m where m.user_id=p_user
 ), question_metrics as (
  select jsonb_build_object('unique_correct',count(*) filter(where q.ever_correct),
   'hard_correct',count(*) filter(where q.hard_correct)) as metrics
  from private.achievement_questions q where q.user_id=p_user
 ), units as (
  select 'unit_'||q.unit as metric,count(*)::integer as attempts,
    100.0*count(*) filter(where q.first_correct)/count(*) as accuracy
  from private.achievement_questions q where q.user_id=p_user and q.unit between 1 and 5
  group by q.unit
 ), mastery as (
  select count(*)::integer as total from private.achievement_catalog c
  left join units u on u.metric=c.metric
  where c.metric in('unit_1','unit_2','unit_3','unit_4','unit_5')
   and ((u.attempts>=c.target and u.accuracy>=85) or exists(
    select 1 from public.user_achievements a where a.user_id=p_user and a.achievement_id=c.id))
 ), levels as (
  select c.id,c.target,c.metric,
   coalesce(case when c.metric='mastery_count' then mastery.total end,u.attempts,
    ((m.metrics||q.metrics)->>c.metric)::integer,0) as value,
   case when c.metric in('unit_1','unit_2','unit_3','unit_4','unit_5') then coalesce(u.accuracy,0) end as accuracy
  from private.achievement_catalog c cross join match_metrics m cross join question_metrics q cross join mastery
  left join units u on u.metric=c.metric where c.metric is not null
 )
 select id,value,accuracy,value>=target and (accuracy is null or accuracy>=85) from levels;
$$;

create function private.award_ranked_achievement_collection(p_match uuid,p_user uuid,p_winner uuid,p_reason text)
returns jsonb language plpgsql set search_path='' as $$
declare newly jsonb;
begin
 if not private.capture_achievement_match(p_match,p_user,p_winner,p_reason) then return '[]'::jsonb;end if;
 with inserted as (
  insert into public.user_achievements(user_id,achievement_id,unlocked_at)
  select p_user,progress.id,m.settled_at
  from private.achievement_progress(p_user) progress
  join private.achievement_matches m on m.match_id=p_match and m.user_id=p_user
  where progress.eligible and not exists(
   select 1 from public.user_achievements a where a.user_id=p_user and a.achievement_id=progress.id
  )
  on conflict do nothing returning achievement_id
 )
 select coalesce(jsonb_agg(achievement_id order by achievement_id),'[]'::jsonb) into newly from inserted;
 return newly;
end;$$;

revoke all on function private.capture_achievement_match(uuid,uuid,uuid,text),private.achievement_progress(uuid),
 private.award_ranked_achievement_collection(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

-- Add the hook to the current finalizer. Existing XP/state/season settlement
-- remains in the same transaction and uses the same eligibility gate.
do $$
declare d text; a text;
begin
 d:=pg_get_functiondef('private.arena_time_finish(uuid,text,uuid)'::regprocedure);
 a:=$old$   newly:=private.award_arena_achievements(p_match,p.user_id,p_winner);
  end if;
  result_players:=$old$;
 if strpos(d,a)=0 then raise exception 'Unexpected achievement settlement definition';end if;
 execute replace(d,a,$new$  end if;
  if (ranked->>'counted')::boolean then
   newly:=private.award_ranked_achievement_collection(p_match,p.user_id,p_winner,p_reason);
  end if;
  result_players:=$new$);

 d:=pg_get_functiondef('public.ranked_board(date)'::regprocedure);
 a:=$old$'has_photo',p.profile_image_path is not null$old$;
 if strpos(d,a)=0 then raise exception 'Unexpected leaderboard identity projection';end if;
 execute replace(d,a,a||$new$,'equipped_title_id',p.equipped_title_id$new$);
end;$$;

create or replace function public.get_player_progression(p_id uuid) returns jsonb
language sql stable security definer set search_path='' as $$
 select jsonb_build_object('total_xp',p.total_xp,'equipped_title_id',p.equipped_title_id,
  'achievements',coalesce((select jsonb_agg(jsonb_build_object('achievement_id',a.achievement_id,'unlocked_at',a.unlocked_at)
   order by a.unlocked_at,a.achievement_id) from public.user_achievements a where a.user_id=p.id),'[]'::jsonb),
  'progress',case when p.id=auth.uid() then coalesce((
   select jsonb_object_agg(a.id,jsonb_strip_nulls(jsonb_build_object('value',a.value,'accuracy',a.accuracy)))
   from private.achievement_progress(p.id) a
  ),'{}'::jsonb) else '{}'::jsonb end)
 from public.profiles p where p.id=p_id and p.onboarding_completed and private.is_school_identity(p.id)
  and public.is_approved_student()
  and exists(select 1 from public.profiles me where me.id=auth.uid() and me.onboarding_completed);
$$;

create or replace function public.equip_profile_title(p_title_id text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not public.is_approved_student() then raise exception 'School access required' using errcode='42501';end if;
 perform id from public.profiles where id=auth.uid() and onboarding_completed for update;
 if not found then raise exception 'Profile unavailable' using errcode='42501';end if;
 if p_title_id is not null and not exists(
  select 1 from public.user_achievements a join private.achievement_catalog c on c.id=a.achievement_id
   where a.user_id=auth.uid() and a.achievement_id=p_title_id and c.title is not null
 ) then raise exception 'Title is locked or unavailable' using errcode='42501';end if;
 update public.profiles set equipped_title_id=p_title_id where id=auth.uid();
end;$$;

-- Replay only verifiable counted history in original settlement order. This
-- does not rewrite old result payloads, profiles, or previous unlock dates.
-- No Classic performance/item facts are guessed from its different engine.
do $$
declare r record;
begin
 for r in
  select ledger.match_id,ledger.player_a,ledger.player_b,
   case when arena.id is not null then (arena.result->>'winner')::uuid else classic.winner_user_id end as winner,
   case when arena.id is not null then arena.result->>'reason' else 'classic' end as reason
  from private.ranked_results ledger
  left join public.arena_time_matches arena on arena.id=ledger.arena_match_id
  left join public.battle_matches classic on classic.id=ledger.classic_match_id
  where ledger.counted and ledger.reset_excluded_at is null
   and (arena.status='completed' and arena.finalized_at is not null and arena.result ? 'winner'
        or classic.status='completed' and classic.result_finalized)
  order by ledger.completed_at,ledger.match_id
 loop
  perform private.award_ranked_achievement_collection(r.match_id,r.player_a,r.winner,r.reason);
  perform private.award_ranked_achievement_collection(r.match_id,r.player_b,r.winner,r.reason);
 end loop;
end;$$;

commit;
