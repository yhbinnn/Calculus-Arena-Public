begin;

-- The only persisted format is a decoded/re-encoded WEBP (never original upload bytes).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('profile-photos', 'profile-photos', false, 2097152, array['image/webp'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/webp'];

-- All reads and writes pass through authenticated, authorized Next.js endpoints.
-- Restrictive policies also prevent any existing broad permissive policy from opening this bucket.
-- Supabase's server-only secret/service_role bypasses RLS; it is used ONLY by storage.ts.
create policy profile_photos_no_direct_select on storage.objects as restrictive
for select to anon, authenticated using (bucket_id <> 'profile-photos');
create policy profile_photos_no_direct_insert on storage.objects as restrictive
for insert to anon, authenticated with check (bucket_id <> 'profile-photos');
create policy profile_photos_no_direct_update on storage.objects as restrictive
for update to anon, authenticated using (bucket_id <> 'profile-photos') with check (bucket_id <> 'profile-photos');
create policy profile_photos_no_direct_delete on storage.objects as restrictive
for delete to anon, authenticated using (bucket_id <> 'profile-photos');

commit;
