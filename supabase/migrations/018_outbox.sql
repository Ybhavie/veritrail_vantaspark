-- Rejection without phone calls. When a lab rejects a sample, the recollection request is created
-- by the existing rules, and this adds a simulated message to the patient in an outbox.
-- Nothing is sent for real. The phone number stays on the server; screens show it masked.

create table if not exists public.outbox (
  id bigint generated always as identity primary key,
  specimen_code text not null,
  patient_code text not null,
  to_phone text,
  body text not null,
  status text not null default 'simulated' check (status in ('simulated')),
  created_at timestamptz not null default now()
);
alter table public.outbox enable row level security;
revoke all on public.outbox from anon, authenticated;
grant all on public.outbox to service_role;

create or replace function public._outbox_on_recollection()
returns trigger language plpgsql security definer set search_path = public as $$
declare s public.specimens; p public.patients; c public.facilities; l public.facilities;
begin
  select * into s from public.specimens where id = new.specimen_id;
  select * into p from public.patients where id = s.patient_id;
  select * into c from public.facilities where id = new.centre_id;
  select * into l from public.facilities where id = s.lab_id;
  insert into public.outbox (specimen_code, patient_code, to_phone, body)
  values (s.code, s.patient_code, p.phone,
    format('VeriTrail: your %s sample could not be tested at %s (%s). Please visit %s for a new sample. Reference %s.',
      s.test_type, l.name, lower(replace(new.reason, '_', ' ')), c.name, s.code));
  return new;
end $$;
drop trigger if exists outbox_on_recollection on public.recollections;
create trigger outbox_on_recollection after insert on public.recollections
  for each row execute function public._outbox_on_recollection();
revoke all on function public._outbox_on_recollection() from public, anon, authenticated;

-- The supervisor reads the outbox. Phone numbers are masked; only the last two digits show.
create or replace function public.list_outbox(p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_role(array['supervisor']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'at', o.created_at, 'specimen', o.specimen_code,
      'patient', o.patient_code, 'body', o.body, 'status', o.status,
      'to', case when o.to_phone is null then 'No phone on record' else 'Phone ending ' || right(regexp_replace(o.to_phone, '[^0-9]', '', 'g'), 2) end)
      order by o.created_at desc)
    from (select * from public.outbox order by created_at desc limit least(greatest(p_limit, 1), 200)) o), '[]'::jsonb);
end $$;
revoke all on function public.list_outbox(int) from public, anon, authenticated;
grant execute on function public.list_outbox(int) to authenticated;

-- The demo reset also clears the outbox.
create or replace function public.reset_demo()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    perform public._require_role(array['supervisor']);
  end if;
  perform set_config('veritrail.reset', 'on', true);
  truncate public.outbox, public.bundle_relays, public.bundle_items, public.bundles,
    public.courier_locations, public.trips, public.action_keys, public.reports, public.recollections,
    public.conflicts, public.exceptions, public.handoffs, public.event_state, public.custody_events, public.specimens;
  perform setval('public.specimen_code_seq', 1001, false);
  update public.settings set demo_mode = true, updated_at = now() where id = 1;
  v := public._seed_demo();
  perform set_config('veritrail.reset', 'off', true);
  return v || jsonb_build_object('message', 'Demo data was reset. Everyone sees the fresh data now.');
end $$;
