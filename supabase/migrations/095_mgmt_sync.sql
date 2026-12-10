-- 095: read back, twice a day, where the management company stands on each
-- issue that was passed to it (see 094). One-way and read-only on their side:
-- nothing here closes an issue or writes to anyone. When they report a fault
-- as handled, the issue only says so and waits for the committee to close it.

alter table public.issues
  add column if not exists mgmt_status      smallint,
  add column if not exists mgmt_resolved_at timestamptz,
  add column if not exists mgmt_done_note   text,
  add column if not exists mgmt_synced_at   timestamptz;

-- The scheduler proves itself to the function with a secret that is made here,
-- inside the database, and never leaves it.
do $$
begin
  if not exists (select 1 from vault.secrets where name = 'mgmt_sync') then
    perform vault.create_secret(encode(gen_random_bytes(24), 'hex'), 'mgmt_sync');
  end if;
end $$;

create or replace function public.mgmt_sync_secret_ok(p text)
returns boolean language sql security definer set search_path = public, vault as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'mgmt_sync' and decrypted_secret = p and coalesce(p, '') <> '');
$$;
revoke all on function public.mgmt_sync_secret_ok(text) from public, anon, authenticated;
grant execute on function public.mgmt_sync_secret_ok(text) to service_role;

create or replace function public.mgmt_sync_tick()
returns void language plpgsql security definer set search_path = public, vault, net as $$
declare s text;
begin
  select decrypted_secret into s from vault.decrypted_secrets where name = 'mgmt_sync';
  if s is null then return; end if;
  perform net.http_post(
    url := 'https://stncskqjrmecjckxldvi.supabase.co/functions/v1/mgmt-forward',
    -- The bearer is the public anon key (the one the site itself ships); it only
    -- gets the call past the gateway. The secret is what the function trusts.
    headers := jsonb_build_object('content-type', 'application/json', 'authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN0bmNza3Fqcm1lY2pja3hsZHZpIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzQ1NDExNzcsImV4cCI6MjA5MDExNzE3N30.7HOgnQskv6RblMQvoDaQzXE3kj2KP7lpugSbjYeVG2g', 'x-sync-secret', s),
    body := '{"action":"sync"}'::jsonb,
    timeout_milliseconds := 60000);
end $$;
revoke all on function public.mgmt_sync_tick() from public, anon, authenticated;

-- 07:00 and 17:00 Israel winter time (one hour later in summer).
select cron.unschedule('mgmt-sync') where exists (select 1 from cron.job where jobname = 'mgmt-sync');
select cron.schedule('mgmt-sync', '0 5,15 * * *', 'select public.mgmt_sync_tick()');
