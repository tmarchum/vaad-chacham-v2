-- What the building's contractor answered on WhatsApp about an issue the
-- committee forwarded to it. Shown in the issue window; nothing is sent.
alter table public.issues add column if not exists vendor_reply text;
alter table public.issues add column if not exists vendor_reply_at timestamptz;
