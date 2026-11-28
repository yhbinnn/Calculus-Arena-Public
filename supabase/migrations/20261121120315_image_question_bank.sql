begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

alter table private.arena_time_questions
 add column image_sha256 text,
 add column image_width integer,
 add column image_height integer,
 drop constraint arena_time_questions_choices_check,
 drop constraint arena_time_questions_correct_answer_check,
 drop constraint arena_time_questions_source_type_check,
 drop constraint arena_time_questions_schema_version_check,
 drop constraint question_bank_v1_bounds,
 add constraint arena_time_questions_schema_version_check check (schema_version in ('legacy','1.0','2.0')),
 add constraint arena_time_questions_source_type_check check (
  case when schema_version = '2.0' then source_type = 'external'
       else source_type in ('original','ai_generated','licensed','public_domain') end
 ),
 add constraint arena_time_questions_choices_check check (
  jsonb_typeof(choices) = 'object' and choices ?& array['A','B','C','D']
  and choices - array['A','B','C','D','E'] = '{}'::jsonb
  and (schema_version = '2.0' or not choices ? 'E')
 ),
 add constraint arena_time_questions_correct_answer_check check (choices ? correct_answer),
 add constraint question_bank_v1_bounds check (
  schema_version <> '1.0' or (
   unit between 1 and 4 and target_seconds between 1 and 300
   and length(btrim(question)) between 1 and 12000 and length(btrim(explanation)) between 1 and 12000
   and length(btrim(topic)) between 1 and 200 and length(btrim(subtopic)) between 1 and 200
   and cardinality(tags) <= 30
  )
 ),
 add constraint question_bank_image_bounds check (
  case when schema_version = '2.0' then
   id ~ '^CA-[a-f0-9]{16}-Q[0-9]{4}$'
   and unit between 1 and 10 and length(btrim(topic)) between 1 and 200
   and image_sha256 is not null and image_sha256 ~ '^[a-f0-9]{64}$'
   and image_width is not null and image_width between 1 and 8192
   and image_height is not null and image_height between 1 and 8192
   and question = '' and explanation = '' and assets = '[]'::jsonb
   and choices in ('{"A":null,"B":null,"C":null,"D":null}', '{"A":null,"B":null,"C":null,"D":null,"E":null}')
  else image_sha256 is null and image_width is null and image_height is null end
 );
create unique index question_bank_image_unique on private.arena_time_questions(image_sha256)
 where image_sha256 is not null;

alter table public.arena_time_matches
 drop constraint arena_time_matches_unit_scope_check,
 add constraint arena_time_matches_unit_scope_check check (unit_scope between 1 and 10);

-- Only label keys are stored in choices for image questions. The PNG holds the full content.
create function private.question_bank_insert_image(q jsonb) returns void language plpgsql set search_path='' as $$
declare
 fields text[] := array['schema_version','question_id','unit','topic','difficulty','image_path','image_sha256',
  'image_width','image_height','option_count','choice_labels','correct_answer','validation_status','publication_status'];
 labels jsonb;
 k text;
begin
 if not q ?& fields or q - fields <> '{}'::jsonb then
  raise exception 'Invalid image-question fields' using errcode='22023';
 end if;
 foreach k in array array['question_id','topic','image_path','image_sha256','correct_answer','validation_status','publication_status'] loop
  if jsonb_typeof(q->k) <> 'string' then raise exception 'Invalid image-question text field' using errcode='22023'; end if;
 end loop;
 foreach k in array array['unit','difficulty','image_width','image_height','option_count'] loop
  if jsonb_typeof(q->k) <> 'number' or q->>k !~ '^[0-9]+$' then
   raise exception 'Expected an integer in image question' using errcode='22023';
  end if;
 end loop;
 labels := case q->>'option_count' when '4' then '["A","B","C","D"]'::jsonb when '5' then '["A","B","C","D","E"]'::jsonb end;
 if labels is null or q->'choice_labels' <> labels or not labels ? (q->>'correct_answer')
  or q->>'image_path' <> 'images/' || (q->>'question_id') || '.png'
  or q->>'validation_status' not in ('validated','unvalidated','rejected')
  or q->>'publication_status' not in ('draft','published','archived')
  or (q->>'publication_status' = 'published' and q->>'validation_status' <> 'validated') then
  raise exception 'Invalid image-question record' using errcode='22023';
 end if;
 -- Share the existing import lock and audit, and always use the draft defaults.
 insert into private.arena_time_questions(
  id,unit,topic,difficulty,target_seconds,question,choices,correct_answer,explanation,source_type,schema_version,
  image_sha256,image_width,image_height
 ) values (
  q->>'question_id',(q->>'unit')::integer,q->>'topic',(q->>'difficulty')::integer,30,'',
  (select jsonb_object_agg(label,null::text) from jsonb_array_elements_text(labels) as t(label)),
  q->>'correct_answer','','external','2.0',q->>'image_sha256',(q->>'image_width')::integer,(q->>'image_height')::integer
 );
end;$$;
revoke all on function private.question_bank_insert_image(jsonb) from public,anon,authenticated,service_role;

-- Patch only the integration points in the installed functions and keep their grants.
do $$
declare d text; old_text text; replacement text; signature text;
begin
 d := pg_get_functiondef('public.question_bank_import(jsonb)'::regprocedure);
 old_text := 'jsonb_array_length(p_questions) not between 1 and 500';
 if strpos(d,old_text) = 0 then raise exception 'Unexpected question-bank batch guard'; end if;
 d := replace(d,old_text,'jsonb_array_length(p_questions) not between 1 and 1000');
 old_text := 'for q in select value from jsonb_array_elements(p_questions) loop';
 if strpos(d,old_text) = 0 then raise exception 'Unexpected question-bank import loop'; end if;
 d := replace(d,old_text,old_text || $patch$
  if q->'schema_version' = '"2.0"'::jsonb then
   perform private.question_bank_insert_image(q);
  else
   if jsonb_array_length(p_questions) > 500 then
    raise exception 'Text imports are limited to 500 records' using errcode='22023';
   end if;
$patch$);
 old_text := 'insert into private.question_bank_audit(actor,question_id,action,revision)';
 if strpos(d,old_text) = 0 then raise exception 'Unexpected question-bank import audit'; end if;
 execute replace(d,old_text,'end if;' || chr(10) || '  ' || old_text);

 d := pg_get_functiondef('private.question_bank_json(private.arena_time_questions)'::regprocedure);
 old_text := 'select jsonb_build_object(';
 if strpos(d,old_text) = 0 then raise exception 'Unexpected question-bank admin projection'; end if;
 replacement := $patch$select case when q.schema_version = '2.0' then jsonb_build_object(
  'schema_version',q.schema_version,'question_id',q.id,'unit',q.unit,'topic',q.topic,'difficulty',q.difficulty,
  'image_path','images/' || q.id || '.png','image_sha256',q.image_sha256,'image_width',q.image_width,
  'image_height',q.image_height,'option_count',case when q.choices ? 'E' then 5 else 4 end,
  'choice_labels',(select jsonb_agg(label order by label) from jsonb_object_keys(q.choices) as t(label)),
  'correct_answer',q.correct_answer,'validation_status',q.validation_status,'publication_status',q.publication_status,
  'revision',q.revision
 ) else jsonb_build_object($patch$;
 d := replace(d,old_text,replacement);
 old_text := '''revision'',q.revision);';
 if strpos(d,old_text) = 0 then raise exception 'Unexpected question-bank admin revision'; end if;
 execute replace(d,old_text,'''revision'',q.revision) end;');

 d := pg_get_functiondef('public.question_bank_transition(text,text,integer)'::regprocedure);
 old_text := 'q.schema_version=''1.0''';
 if strpos(d,old_text) = 0 then raise exception 'Unexpected question-bank lifecycle guard'; end if;
 execute replace(d,old_text,'q.schema_version in (''1.0'',''2.0'')');

 foreach signature in array array['public.arena_time_request(uuid,text,jsonb)','private.arena_time_rematch(uuid,uuid,text)'] loop
  d := pg_get_functiondef(signature::regprocedure);
  old_text := 'unit between 1 and 4';
  if strpos(d,old_text) = 0 then raise exception 'Unexpected Unit pool: %', signature; end if;
  d := replace(d,old_text,'unit between 1 and 10');
  if signature like 'public.%' then
   old_text := 'in(''1''::jsonb,''2''::jsonb,''3''::jsonb,''4''::jsonb)';
   if strpos(d,old_text) = 0 then raise exception 'Unexpected Unit request guard'; end if;
   d := replace(d,old_text,'in(''1''::jsonb,''2''::jsonb,''3''::jsonb,''4''::jsonb,''5''::jsonb,''6''::jsonb,''7''::jsonb,''8''::jsonb,''9''::jsonb,''10''::jsonb)');
  end if;
  execute d;
 end loop;

 d := pg_get_functiondef('private.arena_time_use(uuid,uuid,uuid)'::regprocedure);
 old_text := 'unnest(array[''A'',''B'',''C'',''D''])key where key<>q.correct_answer order by random() limit 2';
 if strpos(d,old_text) = 0 then raise exception 'Unexpected 50/50 choice selection'; end if;
 execute replace(d,old_text,'unnest(i.choice_order)key where key<>q.correct_answer order by random() limit (cardinality(i.choice_order)-2)');

 d := pg_get_functiondef('private.arena_time_project(uuid,uuid)'::regprocedure);
 old_text := $old$'choices',(select jsonb_agg(jsonb_build_object('id',i.choice_ids->>key,'text',q.choices->>key) order by ord) from unnest(i.choice_order) with ordinality t(key,ord) where not key=any(i.eliminated)))$old$;
 if strpos(d,old_text) = 0 then raise exception 'Unexpected battle choice projection'; end if;
 replacement := $patch$'choices',(select jsonb_agg(
  case when q.schema_version = '2.0' then jsonb_build_object('id',i.choice_ids->>key,'label',key,'disabled',key=any(i.eliminated))
       else jsonb_build_object('id',i.choice_ids->>key,'text',q.choices->>key) end order by ord)
  from unnest(i.choice_order) with ordinality t(key,ord) where q.schema_version = '2.0' or not key=any(i.eliminated)))
  || case when q.schema_version = '2.0' then jsonb_build_object(
   'image',jsonb_build_object('src','/question-assets/arena-bank/' || q.id || '.png','width',q.image_width,'height',q.image_height)
  ) else '{}'::jsonb end$patch$;
 execute replace(d,old_text,replacement);
end;$$;

create or replace function private.arena_time_question(p_match uuid,p_user uuid) returns void language plpgsql set search_path='' as $$
declare ids text[]; position integer; q private.arena_time_questions%rowtype;
begin
 if exists(select 1 from private.arena_time_instances where match_id=p_match and user_id=p_user and submitted_at is null) then return; end if;
 select array_agg(t.id order by t.ord) into ids from private.arena_time_decks d
 cross join lateral unnest(d.question_ids) with ordinality t(id,ord)
 join private.arena_time_questions bank on bank.id=t.id
 where d.match_id=p_match and bank.review_hold is null and bank.publication_status='published' and bank.validation_status='validated';
 -- A withdrawal must not roll back grading an already-issued question.
 if coalesce(cardinality(ids),0)=0 then return; end if;
 select cursor into position from private.arena_time_state where match_id=p_match and user_id=p_user;
 select * into strict q from private.arena_time_questions where id=ids[(position%cardinality(ids))+1];
 insert into private.arena_time_instances(match_id,user_id,ordinal,question_id,issued_at,choice_ids,choice_order)
 select p_match,p_user,position,q.id,private.arena_time_now(),jsonb_object_agg(key,gen_random_uuid()),
        array_agg(key order by case when q.schema_version='2.0' then key end,random())
 from jsonb_object_keys(q.choices) as t(key);
 update public.arena_time_matches set revision=revision+1 where id=p_match;
end;$$;
commit;
