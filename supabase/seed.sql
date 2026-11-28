-- Original synthetic practice data for local resets and database tests.
-- It uses a separate ID namespace and never overwrites an existing question.
with inputs as (
  select unit, n, mod(n, 3) + 1 as difficulty,
         case unit when 1 then 8*n when 2 then 7*n else 3*n*n-4*n end as answer
  from generate_series(1,3) unit cross join generate_series(1,25) n
), questions as (
  select format('SYNTH-U%s-%s', unit, lpad(n::text,3,'0')) as id, * ,
         case unit
           when 1 then format('As x → %s, find the limit of [(x−%s)(7x+%s)]/(x−%s).',n,n,n,n)
           when 2 then format('Let f(x) = 3x² + %sx − 7. Evaluate f′(%s).',n,n)
           else format('Let g(x) = x³ − %sx + 11. Find the tangent slope at x = %s.',4*n,n)
         end as prompt,
         case unit
           when 1 then 'Cancel the shared factor away from the limit point, then substitute.'
           when 2 then 'Differentiate term by term and evaluate the resulting linear expression.'
           else 'Differentiate the cubic and linear terms, then substitute the given x value.'
         end as rationale,
         case when unit=3 and n=8 then 1 else mod(unit+n,4) end as correct_position
  from inputs
)
insert into private.arena_time_questions
  (id,unit,topic,difficulty,target_seconds,question,choices,correct_answer,explanation,hint,review_hold)
select q.id,q.unit,
       (array['Limits','Derivative rules','Tangent slopes'])[q.unit],q.difficulty,
       (array[8,12,15])[q.difficulty],q.prompt,
       (select jsonb_object_agg(substr('ABCD', i+1, 1),
          (q.answer+mod(i-q.correct_position+4,4))::text) from generate_series(0,3) i),
       substr('ABCD',q.correct_position+1,1),q.rationale,q.rationale,
       case when q.id='SYNTH-U3-008' then 'Synthetic fixture reserved for review-hold tests.' end
from questions q
on conflict (id) do nothing;

-- Tests also load these fixtures into the historical schema before this lifecycle exists.
do $$
begin
  if exists (select 1 from information_schema.columns
    where table_schema='private' and table_name='arena_time_questions'
      and column_name='publication_status') then
    update private.arena_time_questions
    set validation_status=case when review_hold is null then 'validated' else 'rejected' end,
        publication_status=case when review_hold is null then 'published' else 'draft' end
    where id ~ '^SYNTH-U[1-3]-0[0-2][0-9]$' and validation_status='unvalidated';
  end if;
end;
$$;
