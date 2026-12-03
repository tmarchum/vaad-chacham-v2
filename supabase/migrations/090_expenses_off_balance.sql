-- An expense can be a real bank record without being a real cost: a cheque that
-- was drawn and then returned by the bank leaves a debit and a matching credit,
-- and the payment itself shows up again later under a new cheque. Such a row
-- stays visible (it is what the bank statement says) but is marked off-balance,
-- and every total, report and summary leaves it out.
alter table public.expenses
  add column if not exists off_balance boolean not null default false;

comment on column public.expenses.off_balance is
  'True for a bank record that is not a real cost (e.g. a returned cheque). Shown in lists, excluded from all totals.';

create index if not exists expenses_in_balance_idx
  on public.expenses (building_id, date) where off_balance = false;
