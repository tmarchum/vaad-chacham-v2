-- Allow the 'waived' payment status (debt write-off / forgiveness).
-- A 'waived' row is forgiven debt: not income, it lowers the unit's dues so the
-- collection case clears and is not reopened by recompute. See
-- src/lib/collectionBalance.js and moneyman-ui/pipeline.mjs (unitDebt).
ALTER TABLE public.payments DROP CONSTRAINT IF EXISTS payments_status_check;
ALTER TABLE public.payments ADD CONSTRAINT payments_status_check
  CHECK (status = ANY (ARRAY['pending'::text, 'paid'::text, 'overdue'::text, 'partial'::text, 'cancelled'::text, 'waived'::text]));
