-- Every building has a link of its own. Whoever holds it lands in that
-- building's apartment list; without it there is nothing to choose from.
-- Before this, any signed-in Google account was shown every building in the
-- system and the family names registered in each apartment.
--
-- The link only says WHICH building. Who a person is there (resident,
-- committee) still comes from the registry, and a self-chosen apartment still
-- waits for the committee (migration 060).

-- 1. The codes live in their own table with no policies: nothing reads them
--    except the functions below.
create table if not exists public.building_join_links (
  building_id uuid primary key references public.buildings(id) on delete cascade,
  code        text not null unique,
  created_at  timestamptz not null default now()
);
alter table public.building_join_links enable row level security;
revoke all on public.building_join_links from anon, authenticated;

create or replace function public.new_join_code()
returns text language sql volatile set search_path to 'public' as $fn$
  select left(md5(gen_random_uuid()::text || gen_random_uuid()::text), 10)
$fn$;
revoke all on function public.new_join_code() from public, anon, authenticated;

insert into public.building_join_links (building_id, code)
select b.id, public.new_join_code() from public.buildings b
on conflict (building_id) do nothing;

-- 2. The committee reads its building's code, and can replace it if it leaked.
create or replace function public.building_join_code(p_building uuid, p_rotate boolean default false)
returns text language plpgsql security definer set search_path to 'public' as $fn$
declare v_code text;
begin
  if not public.can_act_for_building(p_building) then raise exception 'forbidden'; end if;
  if p_rotate then
    update public.building_join_links set code = public.new_join_code(), created_at = now()
     where building_id = p_building returning code into v_code;
  else
    select code into v_code from public.building_join_links where building_id = p_building;
  end if;
  if v_code is null then
    insert into public.building_join_links (building_id, code) values (p_building, public.new_join_code())
    on conflict (building_id) do update set code = public.building_join_links.code
    returning code into v_code;
  end if;
  return v_code;
end $fn$;
revoke all on function public.building_join_code(uuid, boolean) from public, anon;
grant execute on function public.building_join_code(uuid, boolean) to authenticated;

-- 3. What a link holder sees: the building, and its apartments.
create or replace function public.join_link_building(p_code text)
returns table (id uuid, name text, street text, house_number text, city text, total_units integer)
language sql security definer set search_path to 'public' stable as $fn$
  select b.id, b.name, b.street, b.house_number, b.city, b.total_units
    from public.building_join_links l join public.buildings b on b.id = l.building_id
   where l.code = lower(trim(p_code))
$fn$;
revoke all on function public.join_link_building(text) from public, anon;
grant execute on function public.join_link_building(text) to authenticated;

create or replace function public.join_link_units(p_code text)
returns table (id uuid, number text, floor integer, owner_name text)
language sql security definer set search_path to 'public' stable as $fn$
  select u.id, u.number::text, u.floor::integer,
         (select nullif(trim(r.last_name), '') from public.unit_residents r
           where r.unit_id = u.id and r.archived = false order by r.is_primary desc limit 1)
    from public.building_join_links l join public.units u on u.building_id = l.building_id
   where l.code = lower(trim(p_code))
   order by u.number
$fn$;
revoke all on function public.join_link_units(text) from public, anon;
grant execute on function public.join_link_units(text) to authenticated;

-- 4. Choosing an apartment: only inside the building the link belongs to.
--    The request then waits for the committee, as before.
create or replace function public.join_with_link(p_code text, p_unit uuid)
returns void language plpgsql security definer set search_path to 'public' as $fn$
declare v_building uuid;
begin
  if auth.uid() is null then raise exception 'forbidden'; end if;
  select u.building_id into v_building
    from public.building_join_links l join public.units u on u.building_id = l.building_id
   where l.code = lower(trim(p_code)) and u.id = p_unit;
  if v_building is null then raise exception 'not_found'; end if;
  update public.profiles
     set unit_id = p_unit, building_id = v_building, is_verified = false, updated_at = now()
   where id = auth.uid() and unit_id is null and role = 'resident';
  if not found then raise exception 'already_linked'; end if;
end $fn$;
revoke all on function public.join_with_link(text, uuid) from public, anon;
grant execute on function public.join_with_link(text, uuid) to authenticated;

-- 5. The open lists are closed. An apartment can no longer be picked by
--    writing to the profile directly either: only through the link.
revoke execute on function public.onboarding_buildings() from authenticated;
revoke execute on function public.onboarding_units(uuid) from authenticated;

create or replace function public.guard_profile()
returns trigger language plpgsql security invoker set search_path to 'public' as $fn$
begin
  if current_user = 'authenticated' and not public.is_admin() then
    if tg_op = 'UPDATE' then
      new.role := old.role;
      new.is_verified := old.is_verified;
      new.unit_id := old.unit_id;
      new.building_id := old.building_id;
    elsif tg_op = 'INSERT' then
      new.role := 'resident';
      new.is_verified := false;
      new.unit_id := null;
      new.building_id := null;
    end if;
  end if;
  return new;
end $fn$;
