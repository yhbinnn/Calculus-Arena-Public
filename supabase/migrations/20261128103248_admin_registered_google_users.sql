begin;

create function private.admin_registered_google_users() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  stamp constant timestamptz := private.ranked_clock();
  users jsonb;
begin
  perform private.assert_ranked_admin();

  -- Select the same season as the ranked dashboard without running rollover.
  with current_season as (
    select s.id, coalesce((s.ranking_rules->>'placement_matches')::integer, 1) as placements
    from public.ranked_seasons s
    where s.custom_schedule or s.id = private.ranked_month(stamp)
    order by s.custom_schedule desc,
      case when s.starts_at <= stamp and stamp < s.ends_at then 0
           when s.starts_at > stamp then 1 else 2 end,
      case when s.starts_at > stamp then s.starts_at end,
      s.starts_at desc
    limit 1
  ), match_counts as (
    select r.user_id, sum(r.matches) as matches
    from private.ranked_players r group by r.user_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', u.id,
    'real_name', coalesce(nullif(p.real_name, ''),
      case when char_length(g.real_name) between 2 and 80 and g.real_name !~ '[[:cntrl:]]'
           then g.real_name end),
    'nickname', p.nickname,
    'verified_school_email', case when g.verified_school_email and private.is_school_identity(u.id)
                                 then lower(u.email) end,
    'registered_at', u.created_at,
    'last_sign_in_at', u.last_sign_in_at,
    'onboarding_completed', coalesce(p.onboarding_completed, false),
    'ranked_matches', coalesce(counts.matches, 0),
    'elo', case when r.matches > 0 then r.rp end,
    'placed', coalesce(r.matches >= s.placements, false)
  ) order by u.last_sign_in_at desc nulls last, u.id), '[]'::jsonb) into users
  from auth.users u
  join lateral (
    select case
      when jsonb_typeof(i.identity_data->'full_name') = 'string' then btrim(i.identity_data->>'full_name')
      when jsonb_typeof(i.identity_data->'name') = 'string' then btrim(i.identity_data->>'name')
    end as real_name,
    i.identity_data->'email_verified' = 'true'::jsonb
      and lower(i.identity_data->>'email') = lower(u.email)
      and private.is_exact_school_email(u.email) as verified_school_email
    from auth.identities i
    where i.user_id = u.id and i.provider = 'google'
    order by verified_school_email desc nulls last, i.id
    limit 1
  ) g on true
  left join public.profiles p on p.id = u.id
  left join match_counts counts on counts.user_id = u.id
  left join current_season s on true
  left join private.ranked_players r on r.user_id = u.id and r.season_id = s.id
  where u.deleted_at is null;
  return users;
end;
$$;

-- The exposed RPC runs with the caller's privileges. Only the private helper
-- can read Auth data, and it checks the current administrator before reading.
create function public.admin_registered_google_users() returns jsonb
language sql stable security invoker set search_path = ''
begin atomic
  select private.admin_registered_google_users();
end;

revoke all on function private.admin_registered_google_users() from public, anon, authenticated, service_role;
revoke all on function public.admin_registered_google_users() from public, anon, authenticated, service_role;
grant execute on function private.admin_registered_google_users() to authenticated;
grant execute on function public.admin_registered_google_users() to authenticated;

commit;
