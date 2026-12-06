-- A building could only ever be active: once created it took part in every
-- sweep, digest, reminder and statement until it was deleted. An inactive
-- building keeps all its data and is left out of everything that sends,
-- reminds or counts. Only ועד1 (admin) or the server may flip the switch.
alter table public.buildings
  add column if not exists is_active boolean not null default true,
  add column if not exists deactivated_at timestamptz;

comment on column public.buildings.is_active is
  'False = dormant building: no notifications, reminders, digests, statements or sweeps. Data is kept.';

create or replace function public.guard_building_active()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if new.is_active is distinct from old.is_active then
    if auth.uid() is not null and not coalesce(public.is_admin(), false) then
      raise exception 'only ועד1 can activate or deactivate a building';
    end if;
    new.deactivated_at := case when new.is_active then null else now() end;
  end if;
  return new;
end $function$;

drop trigger if exists trg_guard_building_active on public.buildings;
create trigger trg_guard_building_active
  before update on public.buildings
  for each row execute function public.guard_building_active();
