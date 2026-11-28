begin;

create or replace function public.get_school_profile_page(p_id uuid)
returns table (id uuid, real_name text, nickname text, profile_image_path text, rating integer)
language sql stable security definer set search_path = '' as $$
  select peer.id,
         case when peer.id = auth.uid() or exists (
           select 1 from public.profiles viewer where viewer.id = auth.uid() and viewer.role = 'admin'
         ) then p.real_name end,
         peer.nickname, peer.profile_image_path, peer.rating
  from public.get_school_profile(p_id) peer
  join public.profiles p on p.id = peer.id;
$$;

revoke all on function public.get_school_profile_page(uuid) from public, anon, authenticated, service_role;
grant execute on function public.get_school_profile_page(uuid) to authenticated;

commit;
