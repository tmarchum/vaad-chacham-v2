-- Submitting a WhatsApp template to Meta without the button in the app.
-- A separate, narrow permission: its own secret, accepted only by the
-- template-submit Edge Function, which submits one waiting template and can do
-- nothing else. The value is made here in the database and never leaves it.

insert into public.messaging_secrets (provider, api_token)
select 'template-submit', encode(extensions.gen_random_bytes(32), 'hex')
where not exists (select 1 from public.messaging_secrets where provider = 'template-submit');

-- Returns the pg_net request id; Meta's answer is in net._http_response.
create or replace function public.submit_whatsapp_template(p_key text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $fn$
declare v_secret text;
begin
  select api_token into v_secret from public.messaging_secrets where provider = 'template-submit';
  if v_secret is null then raise exception 'template-submit secret is missing'; end if;
  return net.http_post(
    url := 'https://stncskqjrmecjckxldvi.supabase.co/functions/v1/template-submit',
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-template-secret', v_secret),
    body := jsonb_build_object('key', p_key),
    timeout_milliseconds := 30000
  );
end $fn$;

-- Database owner only: not callable from the app or the public API.
revoke all on function public.submit_whatsapp_template(text) from public, anon, authenticated, service_role;

-- Meta rejected the first wording of this template (INVALID_FORMAT) and filed it
-- as marketing. Same four variables, more fixed text, under a new name.
update public.message_templates
   set body = E'שלום {{1}}, כאן ועד1.\nיש עדכון בטיפול בפנייה שנפתחה ב{{2}}.\nהפנייה: {{3}}\nמה התעדכן: {{4}}\nזו הודעת שירות על פנייה קיימת. הפרטים המלאים ומצב הטיפול מופיעים באפליקציה.',
       meta_name = 'vaad1_committee_issue_update2', meta_id = null, meta_status = 'draft',
       category = 'UTILITY', rejection_reason = null, updated_at = now()
 where key = 'committee_issue_update' and meta_name = 'vaad1_committee_issue_update';
