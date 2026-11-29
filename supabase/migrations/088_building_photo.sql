-- A building's own photo, shown on its join page (the mini-site a visitor sees
-- before signing in). The photo lives in a public storage bucket: anyone with
-- the link can see a building photo, and only the building's committee members
-- (and admins) can upload, replace or remove it.
alter table public.buildings add column if not exists photo_path text;

insert into storage.buckets (id, name, public, file_size_limit)
values ('building-photos', 'building-photos', true, 5242880)
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit;

drop policy if exists building_photos_insert on storage.objects;
drop policy if exists building_photos_update on storage.objects;
drop policy if exists building_photos_delete on storage.objects;

create policy building_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'building-photos'
    and public.can_act_for_building(((storage.foldername(name))[1])::uuid));
create policy building_photos_update on storage.objects for update to authenticated
  using (bucket_id = 'building-photos'
    and public.can_act_for_building(((storage.foldername(name))[1])::uuid));
create policy building_photos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'building-photos'
    and public.can_act_for_building(((storage.foldername(name))[1])::uuid));

-- The join page now also names the street and number (not the apartments or
-- residents), and the photo path. The return type changes, so drop first.
drop function if exists public.join_link_preview(text);
create function public.join_link_preview(p_code text)
returns table (name text, city text, street text, house_number text, photo_path text)
language sql security definer set search_path to 'public' stable as $fn$
  select b.name, b.city, b.street, b.house_number, b.photo_path
    from public.building_join_links l join public.buildings b on b.id = l.building_id
   where l.code = lower(trim(p_code))
$fn$;
revoke all on function public.join_link_preview(text) from public;
grant execute on function public.join_link_preview(text) to anon, authenticated;
