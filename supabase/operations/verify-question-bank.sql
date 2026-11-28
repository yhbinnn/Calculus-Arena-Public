-- READ-ONLY verification immediately after the approved migration, BEFORE imports.
-- Never calls gameplay/admin mutation RPCs and never prints questions or user data.
-- Run as the authorized database owner. Compare checksums to a fresh preflight baseline.
begin read only;
set local lock_timeout='5s';
set local statement_timeout='15s';
select jsonb_build_object(
 'transaction_read_only',current_setting('transaction_read_only')='on',
 'total_questions',count(*),
 'legacy_questions',count(*) filter(where schema_version='legacy'),
 'eligible_published_validated',count(*) filter(where review_hold is null and publication_status='published' and validation_status='validated'),
 'held_rejected_draft',count(*) filter(where id='SYNTH-U3-008' and review_hold is not null and publication_status='draft' and validation_status='rejected'),
 'unexpected_v1_records',count(*) filter(where schema_version='1.0')
) as bank_verification from private.arena_time_questions;

-- Same eleven-column projection as the old table, excluding all added metadata.
select md5(jsonb_agg(to_jsonb(q) order by id)::text) as original_questions_checksum
from (select id,unit,topic,difficulty,target_seconds,question,choices,correct_answer,explanation,hint,review_hold from private.arena_time_questions) q;
select jsonb_build_object(
 'profiles',(select md5(coalesce(jsonb_agg(to_jsonb(p) order by id)::text,'[]')) from public.profiles p),
 'time_matches',(select md5(coalesce(jsonb_agg(to_jsonb(m) order by id)::text,'[]')) from public.arena_time_matches m),
 'classic_matches',(select md5(coalesce(jsonb_agg(to_jsonb(m) order by id)::text,'[]')) from public.battle_matches m),
 'seasons',(select md5(coalesce(jsonb_agg(to_jsonb(s) order by id)::text,'[]')) from public.ranked_seasons s),
 'ranked_players',(select md5(coalesce(jsonb_agg(to_jsonb(p) order by season_id,user_id)::text,'[]')) from private.ranked_players p),
 'submitted_instances',(select md5(coalesce(jsonb_agg(to_jsonb(i) order by id)::text,'[]')) from private.arena_time_instances i where submitted_at is not null),
 'legacy_answers',(select md5(coalesce(jsonb_agg(to_jsonb(a) order by match_id,user_id,question_id)::text,'[]')) from private.battle_answers a)
) as preserved_data_checksums;
select count(*) as active_or_queued_matches from public.arena_time_matches where status in('waiting','ready','countdown','active') and finalized_at is null;
select count(*) as initial_audit_rows from private.question_bank_audit;
select jsonb_build_object(
 'missing_instance_questions',(select count(*) from private.arena_time_instances i left join private.arena_time_questions q on q.id=i.question_id where q.id is null),
 'missing_deck_questions',(select count(*) from private.arena_time_decks d cross join lateral unnest(d.question_ids) t(id) left join private.arena_time_questions q on q.id=t.id where q.id is null)
) as historical_reference_checks;

select r.role_name,f.signature,has_function_privilege(r.role_name,f.signature,'execute') as can_execute
from (values('anon'),('authenticated'),('service_role')) r(role_name)
cross join (values('public.question_bank_list()'),('public.question_bank_import(jsonb)'),('public.question_bank_transition(text,text,integer)')) f(signature)
order by r.role_name,f.signature;
select r.role_name,t.table_name,has_table_privilege(r.role_name,t.table_name,'select') as can_read,has_table_privilege(r.role_name,t.table_name,'insert') as can_insert,has_table_privilege(r.role_name,t.table_name,'update') as can_update,has_table_privilege(r.role_name,t.table_name,'delete') as can_delete
from (values('anon'),('authenticated'),('service_role')) r(role_name)
cross join (values('private.arena_time_questions'),('private.question_bank_audit')) t(table_name)
order by r.role_name,t.table_name;
select oid::regclass::text as table_name,relrowsecurity as rls_enabled from pg_class where oid in('private.arena_time_questions'::regclass,'private.question_bank_audit'::regclass);
select p.oid::regprocedure::text as signature,p.prosecdef as security_definer,p.proconfig as settings,strpos(p.prosrc,'perform private.assert_ranked_admin();')>0 as has_admin_guard from pg_proc p where p.oid in('public.question_bank_list()'::regprocedure,'public.question_bank_import(jsonb)'::regprocedure,'public.question_bank_transition(text,text,integer)'::regprocedure);
select strpos(p.prosrc,'p_revision is null or q.revision<>p_revision')>0 as rejects_null_and_stale_revisions from pg_proc p where p.oid='public.question_bank_transition(text,text,integer)'::regprocedure;
select r.role_name,has_function_privilege(r.role_name,'public.arena_time_request(uuid,text,jsonb)','execute') as can_execute_battle_rpc from (values('anon'),('authenticated'),('service_role')) r(role_name);
commit;
