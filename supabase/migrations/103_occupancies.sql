-- Occupancy (family tenancy) at the UNIT level.
--
-- A unit is occupied by one family at a time, with a single move-in date and a
-- single move-out date (null = current). Debt is derived from these dates
-- (prorated at the partial edge months); a departure closes the occupancy and
-- archives all of its residents together. Residents link to their occupancy.
--
-- Gap debt (a vacancy between one family leaving and the next moving in) is
-- assigned by hand to the leaver, the incomer, or — for a rented unit — the
-- owner, via gap_debt_owner.

create table if not exists public.occupancies (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings(id) on delete cascade,
  unit_id uuid not null references public.units(id) on delete cascade,
  family_last_name text,
  move_in_date date,
  move_out_date date,                        -- null = current occupancy
  gap_debt_owner text check (gap_debt_owner in ('leaver', 'incomer', 'owner')),
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists occupancies_unit_idx     on public.occupancies(unit_id);
create index if not exists occupancies_building_idx on public.occupancies(building_id);
-- At most one open (current) occupancy per unit.
create unique index if not exists occupancies_one_open_per_unit
  on public.occupancies(unit_id) where move_out_date is null;

alter table public.unit_residents
  add column if not exists occupancy_id uuid references public.occupancies(id) on delete set null;
create index if not exists unit_residents_occupancy_idx on public.unit_residents(occupancy_id);

-- RLS: admin, or committee of the building (mirrors collection_cases).
alter table public.occupancies enable row level security;
drop policy if exists occ_committee on public.occupancies;
create policy occ_committee on public.occupancies for all to authenticated
  using      (public.is_admin() or (public.is_committee() and building_id in (select public.my_building_ids())))
  with check (public.is_admin() or (public.is_committee() and building_id in (select public.my_building_ids())));

-- ── Backfill ───────────────────────────────────────────────────────────────
-- Current occupancy per unit from its active (non-archived) residents.
insert into public.occupancies (building_id, unit_id, family_last_name, move_in_date)
select u.building_id, u.id,
       coalesce(max(r.last_name) filter (where r.is_primary), max(r.last_name)),
       min(r.move_in_date)
from public.units u
join public.unit_residents r on r.unit_id = u.id and r.archived is not true
group by u.building_id, u.id;

update public.unit_residents r
set occupancy_id = o.id
from public.occupancies o
where o.unit_id = r.unit_id and o.move_out_date is null
  and r.archived is not true and r.occupancy_id is null;

-- Historical occupancies from archived residents, grouped by their move-out date.
insert into public.occupancies (building_id, unit_id, family_last_name, move_in_date, move_out_date)
select u.building_id, u.id, max(r.last_name), min(r.move_in_date), r.move_out_date
from public.units u
join public.unit_residents r on r.unit_id = u.id and r.archived is true and r.move_out_date is not null
group by u.building_id, u.id, r.move_out_date;

update public.unit_residents r
set occupancy_id = o.id
from public.occupancies o
where o.unit_id = r.unit_id and o.move_out_date is not null and o.move_out_date = r.move_out_date
  and r.archived is true and r.occupancy_id is null;

-- A collection case belongs to one occupancy (a departed family keeps its own
-- historical case). gap_debt holds the vacancy-period amount folded into the case.
alter table public.collection_cases
  add column if not exists occupancy_id uuid references public.occupancies(id) on delete set null,
  add column if not exists gap_debt numeric;
create index if not exists collection_cases_occupancy_idx on public.collection_cases(occupancy_id);
