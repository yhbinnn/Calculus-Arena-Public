begin;

-- Runs as the migration owner; no HTTP endpoint or service key is needed.
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
select cron.schedule(
  'calculus-arena-ranked-close',
  '10 seconds',
  'select private.close_ranked_seasons()'
);

commit;
