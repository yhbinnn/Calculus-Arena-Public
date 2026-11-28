begin;

create schema if not exists private;
revoke all on schema private from public, anon, authenticated;

create table private.school_settings (
  singleton boolean primary key default true check (singleton),
  email_domain text not null check (
    email_domain = lower(email_domain)
    and email_domain ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'
  )
);
insert into private.school_settings (email_domain) values ('school.example');
alter table private.school_settings enable row level security;
revoke all on private.school_settings from public, anon, authenticated;

-- Only Auth-controlled records are authorization inputs. raw_user_meta_data is never trusted.
create function private.is_school_identity(p_user_id uuid) returns boolean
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
      and split_part(lower(u.email), '@', 2) = s.email_domain
  );
$$;
revoke all on function private.is_school_identity(uuid) from public, anon, authenticated;

create function public.is_approved_student() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(
    auth.uid() is not null
    and auth.jwt() -> 'amr' @> '[{"method":"oauth"}]'::jsonb
    and exists (
      select 1 from auth.sessions s
      where s.user_id = auth.uid() and s.id::text = auth.jwt() ->> 'session_id'
    )
    and private.is_school_identity(auth.uid()), false
  );
$$;
revoke all on function public.is_approved_student() from public, anon;
grant execute on function public.is_approved_student() to authenticated;

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  real_name text check (real_name is null or (char_length(real_name) between 2 and 80 and real_name = btrim(real_name) and real_name !~ '[[:cntrl:]]')),
  nickname text check (nickname is null or nickname ~ '^[A-Za-z0-9_가-힣]{3,24}$'),
  profile_image_path text check (profile_image_path is null or profile_image_path = id::text || '/avatar.webp'),
  role text not null default 'student' check (role in ('student', 'admin')),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  rating integer not null default 1000 check (rating >= 0),
  current_streak integer not null default 0 check (current_streak >= 0),
  best_streak integer not null default 0 check (best_streak >= current_streak),
  onboarding_completed boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint completed_profile_has_names check (not onboarding_completed or (real_name is not null and nickname is not null))
);

create function private.touch_profile() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := clock_timestamp();
  return new;
end;
$$;
revoke all on function private.touch_profile() from public, anon, authenticated;
create trigger profiles_updated_at before update on public.profiles
for each row execute function private.touch_profile();

alter table public.profiles enable row level security;
revoke all on public.profiles from public, anon, authenticated;
grant select on public.profiles to authenticated;
create policy profiles_read_own on public.profiles for select to authenticated
using (id = (select auth.uid()) and (select public.is_approved_student()));
-- No INSERT/UPDATE/DELETE policies or grants. RPCs below expose only specific mutations.

create function public.ensure_profile() returns setof public.profiles
language plpgsql security definer set search_path = '' as $$
declare
  result public.profiles;
  identity_email text;
  suggested_name text;
begin
  if not public.is_approved_student() then
    raise exception 'School access required' using errcode = '42501';
  end if;
  select lower(u.email), case
    when jsonb_typeof(i.identity_data -> 'full_name') = 'string' then btrim(i.identity_data ->> 'full_name')
    when jsonb_typeof(i.identity_data -> 'name') = 'string' then btrim(i.identity_data ->> 'name')
    else null end
  into identity_email, suggested_name
  from auth.users u join auth.identities i on i.user_id = u.id and i.provider = 'google'
  where u.id = auth.uid();
  if suggested_name is null or char_length(suggested_name) not between 2 and 80 or suggested_name ~ '[[:cntrl:]]' then
    suggested_name := null;
  end if;
  insert into public.profiles (id, email, real_name)
    values (auth.uid(), identity_email, suggested_name)
    on conflict (id) do update set email = excluded.email
      where public.profiles.email is distinct from excluded.email;
  select * into strict result from public.profiles where id = auth.uid();
  return next result;
  return;
end;
$$;

create function public.complete_onboarding(p_real_name text, p_nickname text) returns setof public.profiles
language plpgsql security definer set search_path = '' as $$
declare result public.profiles;
begin
  if not public.is_approved_student() then
    raise exception 'School access required' using errcode = '42501';
  end if;
  if p_real_name is null or char_length(btrim(p_real_name)) not between 2 and 80 or p_real_name ~ '[[:cntrl:]]'
     or p_nickname is null or btrim(p_nickname) !~ '^[A-Za-z0-9_가-힣]{3,24}$' then
    raise exception 'Invalid profile fields' using errcode = '22023';
  end if;
  update public.profiles set real_name = btrim(p_real_name), nickname = btrim(p_nickname), onboarding_completed = true
  where id = auth.uid() and not onboarding_completed returning * into result;
  if result.id is null then raise exception 'Onboarding unavailable' using errcode = '22023'; end if;
  return next result;
  return;
end;
$$;

create function public.update_nickname(p_nickname text) returns setof public.profiles
language plpgsql security definer set search_path = '' as $$
declare result public.profiles;
begin
  if not public.is_approved_student() then
    raise exception 'School access required' using errcode = '42501';
  end if;
  if p_nickname is null or btrim(p_nickname) !~ '^[A-Za-z0-9_가-힣]{3,24}$' then
    raise exception 'Invalid nickname' using errcode = '22023';
  end if;
  update public.profiles set nickname = btrim(p_nickname)
  where id = auth.uid() and onboarding_completed returning * into result;
  if result.id is null then raise exception 'Profile unavailable' using errcode = '22023'; end if;
  return next result;
  return;
end;
$$;

-- No arbitrary path input. Only the server upload endpoint can create this object.
create function public.attach_profile_photo() returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_approved_student() then
    raise exception 'School access required' using errcode = '42501';
  end if;
  if not exists (select 1 from storage.objects where bucket_id = 'profile-photos' and name = auth.uid()::text || '/avatar.webp') then
    raise exception 'Photo unavailable' using errcode = '22023';
  end if;
  update public.profiles set profile_image_path = auth.uid()::text || '/avatar.webp' where id = auth.uid();
  if not found then raise exception 'Profile unavailable' using errcode = '22023'; end if;
end;
$$;

-- A narrow projection: emails, roles and auth metadata never leave this function.
create function public.get_school_profile(p_id uuid)
returns table (id uuid, real_name text, nickname text, profile_image_path text, wins integer, losses integer, rating integer, current_streak integer, best_streak integer)
language sql stable security definer set search_path = '' as $$
  select p.id, p.real_name, p.nickname, p.profile_image_path, p.wins, p.losses, p.rating, p.current_streak, p.best_streak
  from public.profiles p
  where public.is_approved_student()
    and exists (select 1 from public.profiles me where me.id = auth.uid() and me.onboarding_completed)
    and p.id = p_id and p.onboarding_completed and private.is_school_identity(p.id);
$$;

revoke all on function public.ensure_profile() from public, anon;
revoke all on function public.complete_onboarding(text,text) from public, anon;
revoke all on function public.update_nickname(text) from public, anon;
revoke all on function public.attach_profile_photo() from public, anon;
revoke all on function public.get_school_profile(uuid) from public, anon;
grant execute on function public.ensure_profile(), public.complete_onboarding(text,text), public.update_nickname(text), public.attach_profile_photo(), public.get_school_profile(uuid) to authenticated;

-- Shared, atomic per-account throttle before expensive image decoding/storage writes.
create table private.photo_upload_limits (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  next_allowed_at timestamptz not null
);
alter table private.photo_upload_limits enable row level security;
revoke all on private.photo_upload_limits from public, anon, authenticated;

create function public.claim_photo_upload() returns boolean
language plpgsql security definer set search_path = '' as $$
declare claimed integer;
begin
  if not public.is_approved_student() then
    raise exception 'School access required' using errcode = '42501';
  end if;
  insert into private.photo_upload_limits(user_id, next_allowed_at)
  values (auth.uid(), clock_timestamp() + interval '10 seconds')
  on conflict (user_id) do update set next_allowed_at = excluded.next_allowed_at
  where private.photo_upload_limits.next_allowed_at <= clock_timestamp();
  get diagnostics claimed = row_count;
  return claimed = 1;
end;
$$;
revoke all on function public.claim_photo_upload() from public, anon;
grant execute on function public.claim_photo_upload() to authenticated;

commit;
