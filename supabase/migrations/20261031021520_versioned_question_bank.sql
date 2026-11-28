-- Additive question-bank v1. Existing match, RP, profile and test-account data are untouched.
begin;
-- Transaction-local limits cover all following DDL, backfill and function changes.
-- statement_timeout bounds each statement; it is not a whole-transaction deadline.
set local lock_timeout='5s';
set local statement_timeout='60s';
create function private.question_bank_content(p_text text) returns text language sql immutable set search_path='' as $$
 select md5(regexp_replace(lower(replace(replace(replace(replace(replace(p_text,'\(',''),'\)',''),'\[',''),'\]',''),'$','')),'\s+','','g'));
$$;
-- Asset content distinguishes otherwise identical graphical/tabular prompts.
create function private.question_bank_fingerprint(p_text text,p_assets jsonb) returns text language sql immutable set search_path='' as $$
 select private.question_bank_content(p_text||'|'||coalesce((select jsonb_agg(case when a->>'type'='graph' then jsonb_build_array('graph',a->>'src') else jsonb_build_array('table',a->'headers',a->'rows') end order by ord) from jsonb_array_elements(p_assets) with ordinality t(a,ord)),'[]'::jsonb)::text);
$$;
create function private.question_bank_assets_valid(p_assets jsonb) returns boolean language plpgsql immutable set search_path='' as $$
declare a jsonb; r jsonb; c jsonb; width integer;
begin
 if p_assets is null or jsonb_typeof(p_assets)<>'array' then return false;end if;
 if jsonb_array_length(p_assets)>5 then return false;end if;
 for a in select value from jsonb_array_elements(p_assets) loop
  if jsonb_typeof(a)<>'object' then return false;end if;
  if a->>'type'='graph' then
   if not a ?& array['type','src','alt'] or a-array['type','src','alt']<>'{}'::jsonb then return false;end if;
   if jsonb_typeof(a->'src')<>'string' or jsonb_typeof(a->'alt')<>'string' or length(btrim(a->>'alt')) not between 1 and 500 or length(a->>'src')>500 or a->>'src' !~ '^/question-assets/[A-Za-z0-9/_-]+\.(png|jpg|jpeg|webp)$' then return false;end if;
  elsif a->>'type'='table' then
   if not a ?& array['type','headers','rows','caption'] or a-array['type','headers','rows','caption']<>'{}'::jsonb then return false;end if;
   if jsonb_typeof(a->'headers')<>'array' or jsonb_typeof(a->'rows')<>'array' or jsonb_typeof(a->'caption')<>'string' or length(btrim(a->>'caption')) not between 1 and 500 then return false;end if;
   width:=jsonb_array_length(a->'headers');
   if width not between 1 and 12 or jsonb_array_length(a->'rows') not between 1 and 50 then return false;end if;
   for c in select value from jsonb_array_elements(a->'headers') loop
    if jsonb_typeof(c)<>'string' or length(btrim(c#>>'{}')) not between 1 and 1000 then return false;end if;
   end loop;
   for r in select value from jsonb_array_elements(a->'rows') loop
    if jsonb_typeof(r)<>'array' then return false;end if;
    if jsonb_array_length(r)<>width then return false;end if;
    for c in select value from jsonb_array_elements(r) loop
     if jsonb_typeof(c)<>'string' or length(btrim(c#>>'{}')) not between 1 and 1000 then return false;end if;
    end loop;
   end loop;
  else return false;end if;
 end loop;
 return true;
end;$$;
alter table private.arena_time_questions
 add column subtopic text not null default 'legacy',
 add column question_type text not null default 'multiple_choice' check(question_type='multiple_choice'),
 add column representation_type text not null default 'analytical' check(representation_type in('analytical','verbal','graphical','tabular','mixed')),
 add column tags text[] not null default '{}',
 add column source_type text not null default 'original' check(source_type in('original','ai_generated','licensed','public_domain')),
 add column validation_status text not null default 'unvalidated' check(validation_status in('unvalidated','validated','rejected')),
 add column publication_status text not null default 'draft' check(publication_status in('draft','published','archived')),
 add column schema_version text not null default '1.0' check(schema_version in('legacy','1.0')),
 add column assets jsonb not null default '[]' check(private.question_bank_assets_valid(assets)),
 add column revision integer not null default 1,
 add column content_hash text generated always as (private.question_bank_fingerprint(question,assets)) stored,
 add constraint question_bank_published_valid check(publication_status<>'published' or (validation_status='validated' and review_hold is null)),
 add constraint question_bank_v1_bounds check(schema_version='legacy' or (unit between 1 and 4 and target_seconds between 1 and 300 and length(btrim(question)) between 1 and 12000 and length(btrim(explanation)) between 1 and 12000 and length(btrim(topic)) between 1 and 200 and length(btrim(subtopic)) between 1 and 200 and cardinality(tags)<=30));
-- Grandfather only the existing eligible bank; the existing teacher hold remains ineligible.
update private.arena_time_questions set schema_version='legacy', validation_status=case when review_hold is null then 'validated' else 'rejected' end, publication_status=case when review_hold is null then 'published' else 'draft' end;
create unique index question_bank_content_unique on private.arena_time_questions(content_hash) where schema_version='1.0';
create index question_bank_eligible on private.arena_time_questions(unit,difficulty) where publication_status='published' and validation_status='validated' and review_hold is null;
create table private.question_bank_audit(
 id bigint generated always as identity primary key, actor uuid not null references public.profiles(id), question_id text not null references private.arena_time_questions(id), action text not null, at timestamptz not null default clock_timestamp(), revision integer not null
);
alter table private.question_bank_audit enable row level security;
revoke all on private.question_bank_audit from public,anon,authenticated,service_role;
revoke all on sequence private.question_bank_audit_id_seq from public,anon,authenticated,service_role;

create function private.question_bank_json(q private.arena_time_questions) returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('question_id',q.id,'unit',q.unit,'topic',q.topic,'subtopic',q.subtopic,'difficulty_level',q.difficulty,'question_type',q.question_type,'representation_type',q.representation_type,'prompt_latex',q.question,'answer_options',q.choices,'correct_answer',q.correct_answer,'detailed_explanation_latex',q.explanation,'tags',q.tags,'estimated_time_seconds',q.target_seconds,'source_type',q.source_type,'validation_status',q.validation_status,'publication_status',q.publication_status,'schema_version',q.schema_version,'assets',q.assets,'revision',q.revision);
$$;
create function public.question_bank_list() returns jsonb language plpgsql security definer set search_path='' as $$
begin
 perform private.assert_ranked_admin();
 return coalesce((select jsonb_agg(private.question_bank_json(q) order by q.id) from private.arena_time_questions q),'[]');
end;$$;
create function public.question_bank_import(p_questions jsonb) returns integer language plpgsql security definer set search_path='' as $$
declare q jsonb; k text; amount integer:=0;
begin
 perform private.assert_ranked_admin();
 if p_questions is null or jsonb_typeof(p_questions)<>'array' or jsonb_array_length(p_questions) not between 1 and 500 or octet_length(p_questions::text)>2000000 then raise exception 'Invalid import size' using errcode='22023';end if;
 -- Serialize imports for reliable duplicate checks, including grandfathered content.
 lock table private.arena_time_questions in share row exclusive mode;
 for q in select value from jsonb_array_elements(p_questions) loop
  if jsonb_typeof(q)<>'object' or not q ?& array['question_id','unit','topic','subtopic','difficulty_level','question_type','representation_type','prompt_latex','answer_options','correct_answer','detailed_explanation_latex','tags','estimated_time_seconds','source_type','validation_status','publication_status','schema_version']
   or q->>'schema_version'<>'1.0' or q->>'question_id' !~ '^[A-Z0-9][A-Z0-9-]{0,79}$'
   or jsonb_typeof(q->'answer_options')<>'object' or (q->'answer_options')-array['A','B','C','D']<>'{}'::jsonb or not (q->'answer_options') ?& array['A','B','C','D']
   or jsonb_typeof(q->'tags')<>'array' or jsonb_typeof(q->'unit')<>'number' or jsonb_typeof(q->'difficulty_level')<>'number' or jsonb_typeof(q->'estimated_time_seconds')<>'number'
   or q->>'question_type'<>'multiple_choice' or q->>'correct_answer' not in('A','B','C','D')
   or q->>'validation_status' not in('unvalidated','validated','rejected') or q->>'publication_status' not in('draft','published','archived')
  then raise exception 'Invalid question record' using errcode='22023';end if;
  foreach k in array array['question_id','topic','subtopic','prompt_latex','detailed_explanation_latex','question_type','representation_type','correct_answer','source_type','validation_status','publication_status','schema_version'] loop
   if jsonb_typeof(q->k)<>'string' or length(btrim(q->>k))=0 then raise exception 'Text required' using errcode='22023';end if;
  end loop;
  foreach k in array array['A','B','C','D'] loop
   if jsonb_typeof(q->'answer_options'->k)<>'string' or length(btrim(q->'answer_options'->>k)) not between 1 and 4000 then raise exception 'Invalid option' using errcode='22023';end if;
  end loop;
  if (select count(distinct private.question_bank_content(value)) from jsonb_each_text(q->'answer_options'))<>4 then raise exception 'Duplicate options' using errcode='22023';end if;
  if exists(select 1 from jsonb_array_elements(q->'tags') t where jsonb_typeof(t)<>'string' or length(btrim(t#>>'{}')) not between 1 and 80) then raise exception 'Invalid tags' using errcode='22023';end if;
  if exists(select 1 from private.arena_time_questions where id=q->>'question_id' or content_hash=private.question_bank_fingerprint(q->>'prompt_latex',coalesce(q->'assets','[]'))) then raise exception 'Duplicate question ID or content' using errcode='23505';end if;
  insert into private.arena_time_questions(id,unit,topic,subtopic,difficulty,target_seconds,question,choices,correct_answer,explanation,question_type,representation_type,tags,source_type,schema_version,assets)
   values(q->>'question_id',(q->>'unit')::integer,q->>'topic',q->>'subtopic',(q->>'difficulty_level')::integer,(q->>'estimated_time_seconds')::integer,q->>'prompt_latex',q->'answer_options',q->>'correct_answer',q->>'detailed_explanation_latex',q->>'question_type',q->>'representation_type',array(select jsonb_array_elements_text(q->'tags')),q->>'source_type','1.0',coalesce(q->'assets','[]'));
  insert into private.question_bank_audit(actor,question_id,action,revision) values(auth.uid(),q->>'question_id','import',1);
  amount:=amount+1;
 end loop;
 return amount;
end;$$;
create function public.question_bank_transition(p_id text,p_action text,p_revision integer) returns void language plpgsql security definer set search_path='' as $$
declare q private.arena_time_questions%rowtype;
begin
 perform private.assert_ranked_admin();
 select * into strict q from private.arena_time_questions where id=p_id for update;
 if p_revision is null or q.revision<>p_revision then raise exception 'Stale revision' using errcode='P0001';end if;
 if p_action='validate' and q.schema_version='1.0' and q.publication_status='draft' and q.validation_status='unvalidated' and q.review_hold is null then
  update private.arena_time_questions set validation_status='validated',revision=revision+1 where id=p_id;
 elsif p_action='publish' and q.schema_version='1.0' and q.publication_status='draft' and q.validation_status='validated' and q.review_hold is null then
  update private.arena_time_questions set publication_status='published',revision=revision+1 where id=p_id;
 elsif p_action='archive' then
  update private.arena_time_questions set publication_status='archived',revision=revision+1 where id=p_id;
 elsif p_action='reject' and q.publication_status='draft' then
  update private.arena_time_questions set validation_status='rejected',revision=revision+1 where id=p_id;
 else raise exception 'Invalid lifecycle transition' using errcode='22023';end if;
 insert into private.question_bank_audit(actor,question_id,action,revision) values(auth.uid(),p_id,p_action,q.revision+1);
end;$$;
revoke all on function private.question_bank_fingerprint(text,jsonb),private.question_bank_assets_valid(jsonb),private.question_bank_content(text),private.question_bank_json(private.arena_time_questions) from public,anon,authenticated,service_role;
revoke all on function public.question_bank_list(),public.question_bank_import(jsonb),public.question_bank_transition(text,text,integer) from public,anon,authenticated,service_role;
grant execute on function public.question_bank_list(),public.question_bank_import(jsonb),public.question_bank_transition(text,text,integer) to authenticated;

-- Change only selection predicates and public presentation. Preserve installed mechanics,
-- ranking, opaque choice tokens and membership checks, including historical deployments.
do $$
declare signature text; definition text;
begin
 foreach signature in array array['public.arena_time_request(uuid,text,jsonb)','private.arena_time_rematch(uuid,uuid,text)'] loop
  if to_regprocedure(signature) is not null then
   definition:=pg_get_functiondef(to_regprocedure(signature));
   if position('from private.arena_time_questions where review_hold is null' in definition)=0 then raise exception 'Question selection definition changed: %',signature;end if;
   definition:=replace(definition,'from private.arena_time_questions where review_hold is null','from private.arena_time_questions where review_hold is null and publication_status=''published'' and validation_status=''validated''');
   execute definition;
  end if;
 end loop;
 definition:=pg_get_functiondef('private.arena_time_project(uuid,uuid)'::regprocedure);
 if position('''text'',q.question,' in definition)=0 then raise exception 'Question projection definition changed';end if;
 definition:=replace(definition,'''text'',q.question,','''text'',q.question,''assets'',q.assets,');
 execute definition;
end;$$;
-- Recheck eligibility when issuing a new instance from a preexisting deck.
create or replace function private.arena_time_question(p_match uuid,p_user uuid) returns void language plpgsql set search_path='' as $$
declare ids text[]; position integer; bank_id text; stamp timestamptz;
begin
 if exists(select 1 from private.arena_time_instances where match_id=p_match and user_id=p_user and submitted_at is null) then return;end if;
 select array_agg(t.id order by t.ord) into ids from private.arena_time_decks d cross join lateral unnest(d.question_ids) with ordinality t(id,ord) join private.arena_time_questions q on q.id=t.id where d.match_id=p_match and q.review_hold is null and q.publication_status='published' and q.validation_status='validated';
 -- A withdrawal must not roll back grading an already-issued question.
 if coalesce(cardinality(ids),0)=0 then return;end if;
 select cursor into position from private.arena_time_state where match_id=p_match and user_id=p_user;
 bank_id:=ids[(position%array_length(ids,1))+1];stamp:=private.arena_time_now();
 insert into private.arena_time_instances(match_id,user_id,ordinal,question_id,issued_at,choice_ids,choice_order)
 values(p_match,p_user,position,bank_id,stamp,jsonb_build_object('A',gen_random_uuid(),'B',gen_random_uuid(),'C',gen_random_uuid(),'D',gen_random_uuid()),
  (select array_agg(key order by random()) from unnest(array['A','B','C','D'])key));
 update public.arena_time_matches set revision=revision+1 where id=p_match;
end;$$;
commit;
