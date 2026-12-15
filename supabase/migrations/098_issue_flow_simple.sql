-- The issue flow, simpler: two urgencies, the resident's confirmation sent by
-- the server, duplicates linked, and the management company's "done" told.
alter table public.issues
  add column if not exists opened_notified_at timestamptz,   -- the resident was told it was received
  add column if not exists mgmt_done_told_at timestamptz,    -- the committee was told the management company reported it done
  add column if not exists duplicate_of uuid references public.issues(id) on delete set null;
create index if not exists issues_duplicate_of_idx on public.issues (duplicate_of) where duplicate_of is not null;

-- Existing issues: nobody gets a late "we received your issue".
update public.issues set opened_notified_at = created_at where opened_notified_at is null;
-- Passed to the management company without a decision first: the reminder counts from there.
update public.issues set handled_at = mgmt_forwarded_at where handled_at is null and mgmt_forwarded_at is not null;

-- Two urgencies: regular (medium) and urgent (high). An older app may still send
-- the other values, and a safety hazard is urgent whatever was ticked.
create or replace function public.issue_two_urgencies()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  if new.priority = 'urgent' then
    new.priority := 'high';
    new.is_emergency := true;
  elsif new.priority is null or new.priority <> 'high' then
    new.priority := 'medium';
  end if;
  if concat_ws(' ', new.title, new.description) ~
     '(התמוטט|קריסת|קרסה|קורסת|סכנת נפילה|סכנת חיים|ריח גז|דליפת גז|חוט חשוף|חוטים חשופים|ניצוצות|פיצוץ צנרת|(תקוע|תקועה|תקועים|לכוד|לכודה|לכודים) ב?מעלית)' then
    new.priority := 'high';
  end if;
  return new;
end $$;
drop trigger if exists trg_issue_two_urgencies on public.issues;
create trigger trg_issue_two_urgencies before insert on public.issues
  for each row execute function public.issue_two_urgencies();

-- "טופל" on WhatsApp closes it, unless something is left to pay or ועד1 handled it.
create or replace function public.close_issue_by_phone(p_issue uuid, p_phone text)
returns text language plpgsql security definer set search_path to 'public' as $$
declare
  v_iss public.issues%rowtype;
  v_t text := right(regexp_replace(coalesce(p_phone, ''), '\D', '', 'g'), 9);
begin
  select * into v_iss from public.issues where id = p_issue;
  if not found then return 'not_found'; end if;
  if length(v_t) < 9 or not exists (
    select 1 from public.unit_residents r join public.units u on u.id = r.unit_id
     where u.building_id = v_iss.building_id and u.board_member and coalesce(r.archived, false) = false
       and right(regexp_replace(coalesce(r.phone, ''), '\D', '', 'g'), 9) = v_t) then return 'forbidden'; end if;
  if v_iss.status in ('completed', 'resolved', 'closed', 'rejected') then return 'already_closed'; end if;
  update public.issues
     set status = case when coalesce(cost, 0) > 0 or handler = 'management' then 'completed' else 'closed' end,
         resolved_at = coalesce(resolved_at, now())
   where id = p_issue;
  return 'ok';
end $$;
revoke all on function public.close_issue_by_phone(uuid, text) from public, anon, authenticated;

-- Wordings of their own for a reminder and for news. PREPARED = not submitted to
-- Meta yet (sync-templates ignores it); until approved the existing one is used.
insert into public.message_templates (key, title, category, language, audience, body, variables, example, active, manual_only, meta_status, meta_name)
values
 ('committee_issue_reminder', 'תזכורת לוועד על פנייה (כפתורים: טופל / עדיין בטיפול)', 'UTILITY', 'he', 'resident',
  E'שלום {{1}}, כאן ועד1.\nתזכורת לפנייה ב{{2}}:\n{{3}}\n{{4}}\nאפשר לעדכן בלחיצה אם הפנייה טופלה או עדיין בטיפול.',
  '["שם חבר הוועד","הבניין","הפנייה","מצב הפנייה"]', '["משפחת כהן","הרצל 10","#1024 נזילה בחדר מדרגות (דירה 7)","בטיפול אצל חברת הניהול כבר 7 ימים."]', true, true, 'PREPARED', 'vaad1_committee_issue_reminder'),
 ('committee_issue_update', 'עדכון לוועד על פנייה קיימת', 'UTILITY', 'he', 'resident',
  E'שלום {{1}}, כאן ועד1.\nעדכון בפנייה ב{{2}}:\n{{3}}\n{{4}}\nכל הפרטים באפליקציה.',
  '["שם חבר הוועד","הבניין","הפנייה","העדכון"]', '["משפחת כהן","הרצל 10","#1024 נזילה בחדר מדרגות (דירה 7)","הספק ענה: אגיע מחר ב-10:00"]', true, true, 'PREPARED', 'vaad1_committee_issue_update')
on conflict (key) do nothing;
