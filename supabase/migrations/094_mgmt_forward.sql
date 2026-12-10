-- Temporary bridge: a committee member passes an issue that a resident opened
-- in ועד1 on to the building's management company, whose own system (DARIMPO)
-- is where they take work in. Nothing passes by itself: a committee member
-- presses the button on one issue, and it is opened there in their name.
--
-- The switch lives on the building so the screen can tell whether to show the
-- button. The login is kept apart, in a table only the server can read, with
-- the password inside Supabase Vault.

alter table public.buildings
  add column if not exists mgmt_forward_enabled boolean not null default false;

comment on column public.buildings.mgmt_forward_enabled is
  'Show the "pass to the management company" button on issues. Set through the mgmt-forward function only.';

alter table public.issues
  add column if not exists mgmt_forwarded_at timestamptz,
  add column if not exists mgmt_forwarded_by uuid,
  add column if not exists mgmt_ref text;

comment on column public.issues.mgmt_forwarded_at is
  'When a committee member passed this issue to the management company. Set once.';

create table if not exists public.mgmt_bridge (
  building_id uuid primary key references public.buildings(id) on delete cascade,
  provider text not null default 'darimpo',
  email text,
  secret_id uuid,
  config jsonb not null default '{}'::jsonb,
  last_test jsonb,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

-- No policies on purpose: the browser never reads this table.
alter table public.mgmt_bridge enable row level security;
revoke all on public.mgmt_bridge from anon, authenticated;

create or replace function public.mgmt_bridge_set_secret(p_building uuid, p_secret text)
returns void
language plpgsql
security definer
set search_path to 'public', 'vault'
as $function$
declare sid uuid;
begin
  select secret_id into sid from public.mgmt_bridge where building_id = p_building;
  if sid is null then
    sid := vault.create_secret(p_secret, 'mgmt_bridge_' || p_building::text);
    insert into public.mgmt_bridge (building_id, secret_id) values (p_building, sid)
      on conflict (building_id) do update set secret_id = excluded.secret_id, updated_at = now();
  else
    perform vault.update_secret(sid, p_secret);
  end if;
end $function$;

create or replace function public.mgmt_bridge_get_secret(p_building uuid)
returns text
language sql
security definer
set search_path to 'public', 'vault'
as $function$
  select s.decrypted_secret
  from vault.decrypted_secrets s
  join public.mgmt_bridge b on b.secret_id = s.id
  where b.building_id = p_building
$function$;

revoke all on function public.mgmt_bridge_set_secret(uuid, text) from public, anon, authenticated;
revoke all on function public.mgmt_bridge_get_secret(uuid) from public, anon, authenticated;
grant execute on function public.mgmt_bridge_set_secret(uuid, text) to service_role;
grant execute on function public.mgmt_bridge_get_secret(uuid) to service_role;
