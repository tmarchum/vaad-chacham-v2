-- Every change to a unit's gate phone numbers is queued for the committee to
-- enter in OpenGate by hand (OpenGate has no API we can use). The queue is
-- filled by a trigger, so every writer is covered: the committee's units page
-- and the resident portal alike. Only the building's committee (and admins)
-- can read the queue or mark an item done.
create table if not exists public.gate_sync_queue (
  id bigserial primary key,
  building_id uuid not null references public.buildings(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  unit_number text,
  before_phones text[] not null default '{}',
  after_phones text[] not null default '{}',
  changed_at timestamptz not null default now(),
  done_at timestamptz,
  done_by uuid
);

create index if not exists gate_sync_queue_open_idx
  on public.gate_sync_queue (building_id) where done_at is null;

alter table public.gate_sync_queue enable row level security;

drop policy if exists gate_sync_queue_select on public.gate_sync_queue;
create policy gate_sync_queue_select on public.gate_sync_queue for select to authenticated
  using (public.can_act_for_building(building_id));

drop policy if exists gate_sync_queue_update on public.gate_sync_queue;
create policy gate_sync_queue_update on public.gate_sync_queue for update to authenticated
  using (public.can_act_for_building(building_id))
  with check (public.can_act_for_building(building_id));

-- The phone list lives in units.custom_fields->'parking_gate_phones' (a JSON
-- array). Anything else in that field is treated as an empty list.
create or replace function public.gate_phones_of(p_custom jsonb)
returns text[] language sql immutable set search_path to 'public' as $fn$
  select coalesce(array(
    select e from jsonb_array_elements_text(
      case when jsonb_typeof(p_custom->'parking_gate_phones') = 'array'
           then p_custom->'parking_gate_phones' else '[]'::jsonb end) as e
  ), '{}'::text[])
$fn$;

create or replace function public.queue_gate_phone_change()
returns trigger language plpgsql security definer set search_path to 'public' as $fn$
declare
  v_before text[] := '{}';
  v_after text[] := public.gate_phones_of(NEW.custom_fields);
begin
  if TG_OP = 'UPDATE' then
    v_before := public.gate_phones_of(OLD.custom_fields);
  end if;
  if v_before is distinct from v_after then
    insert into public.gate_sync_queue (building_id, unit_id, unit_number, before_phones, after_phones)
    values (NEW.building_id, NEW.id, NEW.number, v_before, v_after);
  end if;
  return NEW;
end
$fn$;

drop trigger if exists units_gate_phones_queue on public.units;
create trigger units_gate_phones_queue
  after insert or update of custom_fields on public.units
  for each row execute function public.queue_gate_phone_change();
