-- A routing rule's vendor used to be written onto every new issue in its
-- category, whatever the rule's route. With route = 'committee' that turned a
-- preference into an assignment: a door closer filed under "שערים, דלתות וחניה"
-- arrived already carrying the gate company's name, and the suggestions that
-- follow the fault itself never got a say.
--
-- The vendor is now copied only when the rule sends the category to a fixed
-- contractor (route = 'vendor', e.g. the lift company). On any other route the
-- issue opens with no vendor, and the screen offers vendors by what the fault is.
create or replace function public.apply_issue_routing()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare r record;
begin
  if new.building_id is null or new.category is null or new.category = '' then return new; end if;
  select * into r from public.issue_routing_rules
    where building_id = new.building_id and category = new.category and active = true
    limit 1;
  if not found then return new; end if;
  if (new.assigned_to is null or new.assigned_to = '') and r.assigned_to is not null then
    new.assigned_to := r.assigned_to;
  end if;
  if (new.vendor_name is null or new.vendor_name = '')
     and r.route = 'vendor' and coalesce(r.vendor_name, '') <> '' then
    new.vendor_name := r.vendor_name;
  end if;
  if r.auto_acknowledge and new.status = 'reported' then
    new.status := 'acknowledged';
  end if;
  return new;
end $function$;
