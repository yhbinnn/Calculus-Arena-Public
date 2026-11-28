begin;

do $migration$
declare
  definition text := pg_get_functiondef('public.ranked_admin_board(date)'::regprocedure);
  anchor constant text := 'return board||jsonb_build_object(';
  admin_check constant text := 'perform private.assert_ranked_admin();';
  names_anchor constant text := $names$  'identities',coalesce((
    select jsonb_object_agg(p.id, p.real_name) from public.profiles p
    join private.ranked_players r on r.user_id=p.id and r.season_id=chosen and r.matches>0
    where p.real_name is not null and board->'season'->>'finalized_at' is null
  ),'{}'::jsonb),$names$;
begin
  if strpos(definition, admin_check) = 0
    or strpos(definition, admin_check) >= strpos(definition, anchor)
    or strpos(definition, names_anchor) = 0
    or strpos(definition, '''verified_school_emails''') > 0
  then raise exception 'Unexpected administrator standings definition'; end if;

  definition := replace(definition, names_anchor, $names$
  'identities',coalesce((
    select jsonb_object_agg(person.user_id, person.real_name)
    from (
      select p.id as user_id, p.real_name from public.profiles p
      join private.ranked_players r on r.user_id=p.id and r.season_id=chosen and r.matches>0
      where board->'season'->>'finalized_at' is null
      union all
      select s.user_id, s.real_name from private.ranked_snapshots s
      where s.season_id=chosen and board->'season'->>'finalized_at' is not null
    ) person
    where person.real_name is not null
  ),'{}'::jsonb),$names$);

  execute replace(definition, anchor, anchor || $emails$
  'verified_school_emails',coalesce((
    select jsonb_object_agg(p.id, lower(i.identity_data->>'email'))
    from public.profiles p
    join auth.users u on u.id=p.id
    join auth.identities i on i.user_id=u.id and i.provider='google'
    where p.role='student'
      and p.onboarding_completed
      and i.identity_data->'email_verified'='true'::jsonb
      and lower(i.identity_data->>'email')=lower(u.email)
      and private.is_exact_school_email(i.identity_data->>'email')
      and private.is_school_identity(p.id)
      and (
        (board->'season'->>'finalized_at' is null and exists(
          select 1 from private.ranked_players r
          where r.season_id=chosen and r.user_id=p.id and r.matches>0
        ))
        or (board->'season'->>'finalized_at' is not null and exists(
          select 1 from private.ranked_snapshots s
          where s.season_id=chosen and s.user_id=p.id
        ))
      )
  ),'{}'::jsonb),$emails$);
end;
$migration$;

commit;
