-- What the contractor wrote and the committee was not yet told on WhatsApp.
-- Cleared when the message goes out, so each answer is sent once.
alter table public.issues add column if not exists vendor_reply_pending text;
