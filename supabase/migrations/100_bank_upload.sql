-- Bank file upload from the app.
--
-- Until now the only way in was the monthly file in the Drive folder. A
-- committee member can now upload the bank's own export (XLS) for any period,
-- as often as they like: rows already in the feed are recognised and skipped.
--
-- One function does the preview and the import, so what the screen promises is
-- what gets written. Same rules as the Drive import: identical payments in one
-- month are legitimate, so rows are counted, not merely looked up.

create table if not exists public.bank_uploads (
  id uuid primary key default gen_random_uuid(),
  building_id uuid not null references public.buildings on delete cascade,
  file_name text not null,
  account_tail text not null,             -- last 4 digits, to catch a file of another account
  from_date date not null,
  to_date date not null,
  rows_total integer not null,
  rows_new integer not null,
  uploaded_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists bank_uploads_building_idx on public.bank_uploads (building_id, to_date desc);
alter table public.bank_uploads enable row level security;
drop policy if exists bank_uploads_select on public.bank_uploads;
create policy bank_uploads_select on public.bank_uploads for select to authenticated
  using (public.can_act_for_building(building_id));
revoke all on public.bank_uploads from anon;
revoke insert, update, delete, truncate on public.bank_uploads from authenticated;

create or replace function public.import_bank_file(
  p_building uuid, p_file_name text, p_account_tail text,
  p_from date, p_to date, p_rows jsonb, p_dry_run boolean default true
) returns jsonb
language plpgsql security definer set search_path to 'public'
as $$
declare
  v_known text;
  v_account uuid;
  v_new integer[];
  v_ids uuid[] := '{}';
  v_id uuid;
  v_total integer;
  v_prev_to date;
  r record;
  v_vendor text;
  v_category text;
begin
  if not public.can_act_for_building(p_building) then raise exception 'forbidden'; end if;
  if jsonb_typeof(p_rows) is distinct from 'array' then raise exception 'bad_rows'; end if;
  v_total := jsonb_array_length(p_rows);
  if v_total = 0 or v_total > 5000 then raise exception 'bad_rows'; end if;
  if p_from is null or p_to is null or p_from > p_to or coalesce(p_account_tail, '') = '' then
    raise exception 'bad_file';
  end if;

  -- Two uploads at once must not both see the same rows as new.
  perform pg_advisory_xact_lock(hashtextextended('import_bank_file:' || p_building, 0));

  -- The feed once carried a different account for three months before anyone
  -- noticed. The account of the building's first file is the only one accepted.
  select account_tail into v_known from public.bank_uploads
    where building_id = p_building order by created_at limit 1;
  if v_known is not null and v_known <> p_account_tail then raise exception 'account_mismatch'; end if;

  if exists (
    select 1 from jsonb_to_recordset(p_rows) as f(date date, description text, credit numeric, debit numeric)
    where f.date is null or f.date < p_from or f.date > p_to
       or coalesce(f.description, '') = ''
       or coalesce(f.credit, 0) < 0 or coalesce(f.debit, 0) < 0
       or (coalesce(f.credit, 0) > 0) = (coalesce(f.debit, 0) > 0)
  ) then raise exception 'bad_rows'; end if;

  with f as (
    select x.ord::int ord, (x.j->>'date')::date d, x.j->>'description' descr,
           coalesce((x.j->>'credit')::numeric, 0) cr, coalesce((x.j->>'debit')::numeric, 0) dr
    from jsonb_array_elements(p_rows) with ordinality x(j, ord)
  ), db as (
    select transaction_date d, description descr, coalesce(credit, 0) cr, coalesce(debit, 0) dr
    from public.bank_transactions
    where building_id = p_building and transaction_date between p_from and p_to
  ), f1 as (
    select f.*, row_number() over (partition by d, descr, cr, dr order by ord) rn from f
  ), db1 as (
    select d, descr, cr, dr, count(*) n from db group by 1, 2, 3, 4
  ), rest as (           -- not in the feed on that exact day
    select f1.* from f1 left join db1 using (d, descr, cr, dr) where f1.rn > coalesce(db1.n, 0)
  ), spare as (          -- feed rows of the period the file does not account for by day
    select to_char(db1.d, 'YYYY-MM') m, descr, cr, dr,
           sum(greatest(db1.n - coalesce(c.n, 0), 0)) n
    from db1 left join (select d, descr, cr, dr, count(*) n from f group by 1, 2, 3, 4) c using (d, descr, cr, dr)
    group by 1, 2, 3, 4
  ), rest1 as (          -- the same movement filed a day apart is still the same movement
    select rest.ord, to_char(d, 'YYYY-MM') m, descr, cr, dr,
           row_number() over (partition by to_char(d, 'YYYY-MM'), descr, cr, dr order by ord) rn2
    from rest
  )
  select coalesce(array_agg(rest1.ord order by rest1.ord), '{}') into v_new
  from rest1 left join spare using (m, descr, cr, dr)
  where rest1.rn2 > coalesce(spare.n, 0);

  select max(transaction_date) into v_prev_to from public.bank_transactions where building_id = p_building;

  if p_dry_run then
    return jsonb_build_object('total', v_total, 'new', to_jsonb(v_new), 'last_in_feed', v_prev_to);
  end if;

  select id into v_account from public.bank_accounts
    where building_id = p_building and is_active order by created_at limit 1;

  -- One by one, in file order: a returned cheque looks back at the debit it cancels.
  for r in
    select x.ord::int ord, (x.j->>'date')::date d, x.j->>'description' descr,
           coalesce((x.j->>'credit')::numeric, 0) cr, coalesce((x.j->>'debit')::numeric, 0) dr,
           (x.j->>'balance')::numeric bal, nullif(x.j->>'reference', '') ref
    from jsonb_array_elements(p_rows) with ordinality x(j, ord)
    where x.ord::int = any(v_new) order by x.ord
  loop
    v_vendor := null;
    v_category := null;
    if r.dr > 0 then
      select vendor, category into v_vendor, v_category from public.vendor_rules
        where active is not false and match_text <> '' and position(match_text in r.descr) > 0
          and (building_id = p_building or building_id is null)
        order by length(match_text) desc, coalesce(priority, 0) desc, (building_id is not null) desc limit 1;
    end if;
    insert into public.bank_transactions
      (building_id, bank_account_id, transaction_date, description, credit, debit, balance, reference_number, month, source, category)
    values (p_building, v_account, r.d, r.descr, r.cr, r.dr, r.bal, r.ref, to_char(r.d, 'YYYY-MM'),
            'upload:' || p_file_name, v_category)
    returning id into v_id;
    v_ids := v_ids || v_id;
    if r.dr > 0 then
      insert into public.expenses (building_id, date, description, amount, vendor, category, source, bank_transaction_id)
      values (p_building, r.d, r.descr, r.dr, coalesce(v_vendor, ''), coalesce(v_category, 'אחר'), 'bank', v_id);
    end if;
  end loop;

  -- A debit this import found to be a returned cheque does not count as spent.
  update public.expenses e set off_balance = true, updated_at = now()
  from public.bank_transactions t
  where t.id = e.bank_transaction_id and t.building_id = p_building
    and t.match_status = 'excluded' and t.debit > 0 and t.updated_at = now() and not e.off_balance;

  insert into public.bank_uploads (building_id, file_name, account_tail, from_date, to_date, rows_total, rows_new, uploaded_by)
  values (p_building, p_file_name, p_account_tail, p_from, p_to, v_total, coalesce(array_length(v_ids, 1), 0), auth.uid());

  return jsonb_build_object('total', v_total, 'inserted', coalesce(array_length(v_ids, 1), 0),
    'rows', coalesce((select jsonb_agg(to_jsonb(t) order by t.transaction_date) from public.bank_transactions t where t.id = any(v_ids)), '[]'::jsonb));
end $$;

revoke all on function public.import_bank_file(uuid, text, text, date, date, jsonb, boolean) from public, anon;
grant execute on function public.import_bank_file(uuid, text, text, date, date, jsonb, boolean) to authenticated;
