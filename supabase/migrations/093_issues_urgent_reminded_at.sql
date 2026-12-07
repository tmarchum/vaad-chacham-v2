-- An urgent issue the committee has not decided on used to pass to ועד1 by
-- itself (an emergency after an hour, "דחוף" after four), and from there on to
-- the handyman. How urgent it is was the resident's word; the decision is the
-- committee's. Nothing moves by itself any more: the committee gets one
-- reminder instead, and this column records that it went out.
alter table public.issues
  add column if not exists urgent_reminded_at timestamptz;

comment on column public.issues.urgent_reminded_at is
  'When the committee was reminded that this urgent issue still waits for its decision. Set once.';
