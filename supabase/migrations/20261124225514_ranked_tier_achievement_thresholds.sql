-- Align tier achievements with the shared ranked tiers. Existing unlocks,
-- settlement history and season ratings are preserved.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '15s';

select pg_advisory_xact_lock(hashtextextended('calculus-arena:ranked-season', 0));

do $$
declare
  updated integer;
begin
  if (
    select count(*) from private.achievement_catalog
    where metric = 'tier_rp' and (id, target) in (
      ('golden_solver', 10000), ('platinum_mind', 10500),
      ('diamond_solver', 11000), ('master_of_the_arena', 11500)
    )
  ) <> 4 then
    raise exception 'Unexpected tier achievement targets';
  end if;

  update private.achievement_catalog as catalog
  set target = change.new_target
  from (values
    ('platinum_mind', 10500, 10300),
    ('diamond_solver', 11000, 10650),
    ('master_of_the_arena', 11500, 11000)
  ) as change(id, old_target, new_target)
  where catalog.id = change.id and catalog.metric = 'tier_rp'
    and catalog.target = change.old_target;

  get diagnostics updated = row_count;
  if updated <> 3 then
    raise exception 'Expected three tier achievement target updates';
  end if;
end;
$$;

commit;
