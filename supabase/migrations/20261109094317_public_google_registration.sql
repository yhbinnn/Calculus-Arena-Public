-- Public self-service Google registration. Keep the existing session/RLS/RPC
-- infrastructure and all administrator checks; only remove email eligibility.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';
create or replace function private.is_school_identity(p_user_id uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists (
  select 1 from auth.users u
  join auth.identities i on i.user_id=u.id and i.provider='google'
  where u.id=p_user_id
   and u.email_confirmed_at is not null
   and (u.banned_until is null or u.banned_until<=now())
   and u.deleted_at is null
   and u.raw_app_meta_data->>'provider'='google'
   and jsonb_typeof(i.identity_data->'email')='string'
   and i.identity_data->'email_verified'='true'::jsonb
   and lower(i.identity_data->>'email')=lower(u.email)
   and lower(u.email) ~ '^[^@[:space:]]+@[^@[:space:]]+$'
 );
$$;
-- Compatibility name used by existing RLS and membership-checked RPCs.
-- No new grants, policies, administrator memberships, or user records.
revoke all on function private.is_school_identity(uuid) from public,anon,authenticated,service_role;
commit;
