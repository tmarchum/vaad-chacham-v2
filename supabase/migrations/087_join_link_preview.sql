-- Before signing in, a visitor with a building's link sees the building's name
-- and city on the sign-in page. Only those two fields: no street or number, no
-- apartments, no residents. Everything else still waits behind the sign-in and
-- the committee's approval (migrations 060 and 086).
create or replace function public.join_link_preview(p_code text)
returns table (name text, city text)
language sql security definer set search_path to 'public' stable as $fn$
  select b.name, b.city
    from public.building_join_links l join public.buildings b on b.id = l.building_id
   where l.code = lower(trim(p_code))
$fn$;
revoke all on function public.join_link_preview(text) from public;
grant execute on function public.join_link_preview(text) to anon, authenticated;
