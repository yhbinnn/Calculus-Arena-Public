begin;
set local lock_timeout = '5s';

create function private.is_exact_school_email(p_email text) returns boolean
language sql stable set search_path = '' as $$
  select coalesce(
    lower(p_email) ~ '^[^@[:space:][:cntrl:]]+@[^@[:space:][:cntrl:]]+$'
    and split_part(lower(p_email), '@', 2) = (select email_domain from private.school_settings where singleton),
    false
  );
$$;
revoke all on function private.is_exact_school_email(text) from public, anon, authenticated, service_role;

alter table private.school_settings
  add column administrator_user_id uuid,
  add column administrator_google_subject text,
  add column administrator_email text,
  add constraint pinned_administrator_complete
    check (num_nonnulls(administrator_user_id, administrator_google_subject, administrator_email) in (0, 3));

-- Convert the existing exact email exception into a single verified account
-- binding. A fresh database can have no exception. An existing external
-- administrator without a matching configuration must be reviewed first.
do $$
declare
  exceptions text[];
  administrator record;
begin
  select approved_email_exceptions into strict exceptions
  from private.school_settings where singleton for update;

  if cardinality(exceptions) = 0 then
    if exists (
      select 1 from public.profiles p join auth.users u on u.id = p.id
      where p.role = 'admin' and not private.is_exact_school_email(u.email)
    ) then
      raise exception 'Configure the existing verified external administrator before applying the school access migration.';
    end if;
    return;
  end if;

  if cardinality(exceptions) <> 1 then
    raise exception 'Exactly one existing administrator email may be configured for the school access exception.';
  end if;

  select u.id, i.provider_id, lower(u.email) as email into strict administrator
  from public.profiles p
  join auth.users u on u.id = p.id
  join auth.identities i on i.user_id = u.id and i.provider = 'google'
  where p.role = 'admin'
    and lower(u.email) = lower(exceptions[1])
    and private.is_school_identity(u.id)
    and nullif(i.provider_id, '') is not null
    and i.identity_data->>'sub' = i.provider_id
    and not exists(select 1 from auth.identities other where other.user_id = u.id and other.provider <> 'google');

  update private.school_settings
  set administrator_user_id = administrator.id,
      administrator_google_subject = administrator.provider_id,
      administrator_email = administrator.email
  where singleton;
exception
  when no_data_found or too_many_rows then
    raise exception 'The configured exception must identify one existing verified Google administrator.';
end;
$$;

-- Supabase Auth calls this before inserting a new auth.users row. Auth builds
-- the Google user_metadata for this event from the verified provider flow.
-- An email/phone signup can supply metadata but cannot set app_metadata.provider.
-- The existing administrator is exempt only at access time, never at signup.
create function public.before_verified_school_google_signup(event jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when
    event #>> '{user,app_metadata,provider}' = 'google'
    and event #> '{user,user_metadata,email_verified}' = 'true'::jsonb
    and jsonb_typeof(event #> '{user,user_metadata,sub}') = 'string'
    and nullif(event #>> '{user,user_metadata,sub}', '') is not null
    and private.is_exact_school_email(event #>> '{user,email}')
    and lower(event #>> '{user,user_metadata,email}') = lower(event #>> '{user,email}')
  then '{}'::jsonb
  else jsonb_build_object('error', jsonb_build_object(
    'http_code', 403,
    'message', 'Use a verified Google account from the configured school domain to access Calculus Arena.'
  )) end;
$$;
revoke all on function public.before_verified_school_google_signup(jsonb)
  from public, anon, authenticated, service_role;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.before_verified_school_google_signup(jsonb) to supabase_auth_admin;

create or replace function private.is_school_identity(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from auth.users u
    join auth.identities i on i.user_id = u.id and i.provider = 'google'
    where u.id = p_user_id
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
      and u.deleted_at is null
      and u.raw_app_meta_data->>'provider' = 'google'
      and jsonb_typeof(i.identity_data->'email') = 'string'
      and i.identity_data->'email_verified' = 'true'::jsonb
      and lower(i.identity_data->>'email') = lower(u.email)
      -- A session's generic OAuth AMR does not distinguish linked providers.
      and not exists(select 1 from auth.identities other where other.user_id = u.id and other.provider <> 'google')
      and (
        private.is_exact_school_email(u.email)
        or exists (
          select 1 from private.school_settings s
          join public.profiles p on p.id = s.administrator_user_id and p.role = 'admin'
          where s.singleton and s.administrator_user_id = u.id
            and s.administrator_google_subject = i.provider_id
            and s.administrator_email = lower(u.email)
        )
      )
  );
$$;
revoke all on function private.is_school_identity(uuid) from public, anon, authenticated, service_role;

commit;
