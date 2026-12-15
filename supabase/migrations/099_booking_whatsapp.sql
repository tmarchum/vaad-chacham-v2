-- 099 — a room booking reaches the committee member in charge of the room on
-- WhatsApp, with "approve" / "decline" buttons.
--
-- 1. booking_resources.manager_resident_id: who is in charge (empty = the whole committee).
-- 2. bookings.committee_told_at: told once. What exists today is marked as told.
-- 3. A new booking calls the whatsapp function; the 10-minute sweep catches what it missed
--    and what waited over Shabbat or a holiday.
-- 4. A resident may cancel a booking, not approve it or mark it paid: the row
--    policy let him write any column of his own booking.
-- 5. The wording. PREPARED until submitted to Meta with its two buttons.

alter table public.booking_resources add column if not exists manager_resident_id uuid references public.unit_residents(id) on delete set null;
alter table public.bookings add column if not exists committee_told_at timestamptz;
update public.bookings set committee_told_at = coalesce(created_at, now()) where committee_told_at is null;

create or replace function public.booking_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  -- The server (no signed-in user) and the committee decide; a resident only asks or cancels.
  if auth.uid() is null or public.is_committee() then return new; end if;
  if tg_op = 'INSERT' then
    new.status := 'pending'; new.payment_status := 'pending'; new.committee_told_at := null;
    return new;
  end if;
  if new.status is distinct from old.status and new.status <> 'cancelled' then
    raise exception 'booking_status_forbidden' using errcode = '42501';
  end if;
  new.payment_status := old.payment_status; new.price := old.price; new.booking_date := old.booking_date;
  new.slot := old.slot; new.resource_id := old.resource_id; new.building_id := old.building_id;
  new.unit_id := old.unit_id; new.is_guest := old.is_guest; new.committee_told_at := old.committee_told_at;
  return new;
end $$;
drop trigger if exists trg_booking_guard on public.bookings;
create trigger trg_booking_guard before insert or update on public.bookings
  for each row execute function public.booking_guard();

create or replace function public.trg_booking_request()
returns trigger language plpgsql security definer set search_path = public as $$
declare v_secret text;
begin
  select api_token into v_secret from public.messaging_secrets where provider = 'edge-internal';
  if v_secret is null then return new; end if;
  perform net.http_post(
    url := 'https://stncskqjrmecjckxldvi.supabase.co/functions/v1/whatsapp',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-internal-secret', v_secret),
    body := jsonb_build_object('action', 'booking-new', 'bookingId', new.id));
  return new;
end $$;
drop trigger if exists trg_booking_request on public.bookings;
create trigger trg_booking_request after insert on public.bookings
  for each row when (new.status = 'pending') execute function public.trg_booking_request();

revoke all on function public.booking_guard() from public, anon, authenticated;
revoke all on function public.trg_booking_request() from public, anon, authenticated;

-- The pilot building: flat 29 is in charge of the residents' room.
update public.booking_resources r set manager_resident_id = (
  select ur.id from public.unit_residents ur join public.units u on u.id = ur.unit_id
  where u.building_id = r.building_id and u.number = '29' and u.board_member and ur.is_primary and not ur.archived limit 1)
where r.building_id = 'ecceb10a-8f55-4ac7-9adb-f13117f5f55b' and r.manager_resident_id is null;

insert into public.message_templates (key, meta_name, title, category, language, audience, body, variables, example, active, manual_only, meta_status)
values ('committee_booking_request', 'vaad1_committee_booking_request', 'בקשת שריון לאחראי על החדר (כפתורים: אישור / דחייה)', 'UTILITY', 'he', 'resident',
E'שלום {{1}}, כאן ועד1.\nבקשת שריון חדשה ל{{2}}:\n{{3}}\n{{4}}\nמחיר: {{5}}\nאפשר לאשר או לדחות בלחיצה. האישור שומר את המועד, ואת התשלום מסמנים באפליקציה.',
'["שם האחראי","החדר","הדירה והמשפחה","תאריך ומשבצת","המחיר"]'::jsonb,
'["משפחת כהן","חדר הדיירים","דירה 11, משפחת לוי","יום חמישי 24.12, ערב (16:00–23:00)","₪100"]'::jsonb, true, true, 'PREPARED')
on conflict (key) do nothing;
