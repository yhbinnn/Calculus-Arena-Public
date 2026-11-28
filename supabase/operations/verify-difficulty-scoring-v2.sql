-- Read-only post-approval verification. No gameplay/admin mutation RPCs.
begin read only;
set local lock_timeout='5s';
set local statement_timeout='15s';
select current_database() as database,current_user as role,
 exists(select 1 from supabase_migrations.schema_migrations where version='20261031122343') as migration_recorded;
select private.arena_time_base_points('{"scoring_version":2,"question_points":{"L1":100,"L2":150,"L3":200,"L4":250,"L5":300}}',level) as base_points
 from unnest(array['L1','L2','L3','L4','L5'])level;
select private.arena_time_base_points('{}','legacy')=100 as legacy_fixed_100;
select jsonb_build_object(
 'questions',(select count(*) from private.arena_time_questions),
 'eligible',(select count(*) from private.arena_time_questions where publication_status='published' and validation_status='validated' and review_hold is null),
 'held',(select count(*) from private.arena_time_questions where review_hold is not null),
 'legacy_decks',(select count(*) from private.arena_time_decks where not rules ? 'scoring_version'),
 'v2_decks',(select count(*) from private.arena_time_decks where rules->'scoring_version'='2'::jsonb),
 'invalid_decks',(select count(*) from private.arena_time_decks where not private.arena_time_scoring_valid(rules,question_ids)),
 'legacy_score_mismatches',(select count(*) from public.arena_time_players p join private.arena_time_decks d on d.match_id=p.match_id where not d.rules ? 'scoring_version' and p.score::bigint<>p.correct::bigint*100),
 'v2_ledger_mismatches',(select count(*) from public.arena_time_players p join private.arena_time_decks d on d.match_id=p.match_id
 left join lateral(select coalesce(sum(i.awarded_points),0) points,count(*) filter(where was_correct) correct,count(*) attempted,
 count(*) filter(where awarded_points is null) missing from private.arena_time_instances i where i.match_id=p.match_id and i.user_id=p.user_id and i.submitted_at is not null)x on true
 where d.rules->'scoring_version'='2'::jsonb and (p.score<>x.points or p.correct<>x.correct or p.attempted<>x.attempted or x.missing<>0)),
 'missing_question_references',(select count(*) from private.arena_time_instances i left join private.arena_time_questions q on q.id=i.question_id where q.id is null),
 'active_or_waiting',(select count(*) from public.arena_time_matches where status in('waiting','ready','countdown','active'))
) as integrity;
select conname,convalidated,pg_get_constraintdef(oid) as definition from pg_constraint
 where conrelid in('public.arena_time_players'::regclass,'private.arena_time_decks'::regclass,'private.arena_time_instances'::regclass)
 and conname in('arena_time_score_bounds','arena_time_frozen_scoring_valid','arena_time_instances_awarded_points_check');
select tgname,tgenabled from pg_trigger where tgname in('arena_time_scoring_frozen','arena_time_points_guard','arena_time_score_guard','arena_time_blackout_answer_guard');
select r.role_name,
 has_function_privilege(r.role_name,'public.arena_time_request(uuid,text,jsonb)','execute') as gameplay_rpc,
 has_function_privilege(r.role_name,'private.arena_time_base_points(jsonb,text)','execute') as private_scoring_helper,
 has_table_privilege(r.role_name,'private.arena_time_decks','update') as direct_deck_update,
 has_table_privilege(r.role_name,'private.arena_time_instances','update') as direct_answer_update
 from(values('anon'),('authenticated'),('service_role'))r(role_name);
-- Compare to the fresh pre-approval baseline: these definitions must be unchanged.
select oid::regprocedure::text as signature,md5(pg_get_functiondef(oid)) as definition_hash from pg_proc
 where oid in('private.record_arena_ranked(uuid,text,uuid)'::regprocedure,'private.ranked_elo_delta(integer,integer,numeric,integer)'::regprocedure,
 'private.arena_time_finish(uuid,text,uuid)'::regprocedure,'private.arena_time_use(uuid,uuid,uuid)'::regprocedure,
 'private.arena_time_question(uuid,uuid)'::regprocedure,'private.arena_time_answer_available_at(uuid,uuid)'::regprocedure);
commit;
