-- Minimal verified-Google exception. Empty by default; owner configures exact addresses.
-- Original school accounts, session checks, roles, RLS and game mechanics are unchanged.
begin;
alter table private.school_settings add column approved_email_exceptions text[] not null default '{}';
revoke all on private.school_settings from public,anon,authenticated,service_role;
create or replace function private.is_school_identity(p_user_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
    join auth.identities i on i.user_id = u.id and i.provider = 'google'
    cross join private.school_settings s
    where u.id = p_user_id
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
      and u.deleted_at is null
      and u.raw_app_meta_data ->> 'provider' = 'google'
      and jsonb_typeof(i.identity_data -> 'email') = 'string'
      and i.identity_data -> 'email_verified' = 'true'::jsonb
      and lower(i.identity_data ->> 'email') = lower(u.email)
      and lower(u.email) ~ '^[^@[:space:]]+@[^@[:space:]]+$'
      and (split_part(lower(u.email), '@', 2) = s.email_domain
        or lower(u.email) = any(s.approved_email_exceptions))
  );
$$;
revoke all on function private.is_school_identity(uuid) from public,anon,authenticated,service_role;
commit;
