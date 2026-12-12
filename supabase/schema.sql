-- VeriTrail combined schema. Paste into the Supabase SQL Editor and run once. Safe to run again.

-- ===== 001_tables.sql =====
-- VeriTrail schema: tables and constraints
create extension if not exists pgcrypto with schema extensions;
create extension if not exists btree_gist with schema extensions;

create table if not exists public.facilities (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  kind text not null check (kind in ('centre', 'lab')),
  town text not null,
  lat double precision not null,
  lng double precision not null
);

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null check (role in ('nurse', 'courier', 'lab', 'supervisor')),
  facility_id uuid references public.facilities(id)
);

create table if not exists public.settings (
  id int primary key default 1 check (id = 1),
  demo_mode boolean not null default true,
  handoff_limit_minutes int not null default 120 check (handoff_limit_minutes > 0),
  demo_handoff_limit_minutes int not null default 2 check (demo_handoff_limit_minutes > 0),
  transit_limit_minutes int not null default 240 check (transit_limit_minutes > 0),
  demo_transit_limit_minutes int not null default 45 check (demo_transit_limit_minutes > 0),
  location_silent_minutes int not null default 10 check (location_silent_minutes > 0),
  demo_location_silent_minutes int not null default 2 check (demo_location_silent_minutes > 0),
  temp_min numeric not null default 2,
  temp_max numeric not null default 8,
  updated_at timestamptz not null default now(),
  check (temp_min < temp_max)
);

-- Explicit list of allowed stage changes. Anything not listed is refused by a trigger.
create table if not exists public.stage_transitions (
  from_stage text not null,
  to_stage text not null,
  primary key (from_stage, to_stage)
);

create sequence if not exists public.specimen_code_seq start 1001;

create table if not exists public.specimens (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  patient_code text not null check (patient_code ~ '^[A-Z0-9-]{3,20}$'),
  test_type text not null check (test_type in ('Malaria smear', 'TB sputum', 'Complete blood count', 'Blood glucose', 'HIV screening', 'Dengue NS1')),
  volume_ml numeric check (volume_ml is null or volume_ml > 0),
  collected_at timestamptz not null,
  collection_window tstzrange not null,
  origin_id uuid not null references public.facilities(id),
  lab_id uuid not null references public.facilities(id),
  courier_id uuid references public.profiles(id),
  stage text not null default 'registered'
    check (stage in ('registered', 'in_transit', 'at_lab', 'accepted', 'rejected', 'tested', 'authorised', 'reassigned', 'duplicate')),
  has_conflict boolean not null default false,
  result_text text,
  duplicate_of uuid references public.specimens(id),
  parent_id uuid references public.specimens(id),
  link_kind text check (link_kind in ('recollection', 'reassignment')),
  superseded_by uuid references public.specimens(id),
  version int not null default 1,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((duplicate_of is null) or (stage = 'duplicate')),
  check ((parent_id is null) = (link_kind is null)),
  -- Only one live original per patient, test and collection window.
  constraint one_original_per_window exclude using gist (
    patient_code with =,
    test_type with =,
    collection_window with &&
  ) where (duplicate_of is null and stage not in ('rejected', 'reassigned', 'duplicate'))
);
create index if not exists specimens_origin_idx on public.specimens(origin_id);
create index if not exists specimens_lab_idx on public.specimens(lab_id);

-- Append only custody log. Hash chained per specimen.
create table if not exists public.custody_events (
  id uuid primary key default gen_random_uuid(),
  specimen_id uuid not null references public.specimens(id),
  seq int not null check (seq > 0),
  event_type text not null check (event_type in (
    'registered', 'dispatched', 'picked_up', 'delivered', 'received',
    'accepted', 'rejected', 'result_recorded', 'report_authorised', 'report_blocked',
    'conflict_resolved', 'exception_resolved', 'reassigned', 'duplicate_linked', 'recollection_requested', 'recollected'
  )),
  step int check (step between 1 and 8),
  actor_id uuid references public.profiles(id),
  actor_role text not null check (actor_role in ('nurse', 'courier', 'lab', 'supervisor', 'system')),
  device_time timestamptz not null,
  server_time timestamptz not null default clock_timestamp(),
  payload jsonb not null default '{}'::jsonb,
  idempotency_key text unique,
  prev_hash text not null,
  hash text not null,
  unique (specimen_id, seq)
);
create index if not exists custody_events_specimen_idx on public.custody_events(specimen_id, step);

-- Mutable view of how each event counts. The event row itself never changes.
create table if not exists public.event_state (
  event_id uuid primary key references public.custody_events(id),
  specimen_id uuid not null references public.specimens(id),
  state text not null check (state in ('applied', 'waiting', 'disputed', 'superseded', 'refused', 'info')),
  note text,
  updated_at timestamptz not null default now()
);
create index if not exists event_state_specimen_idx on public.event_state(specimen_id, state);

create table if not exists public.handoffs (
  specimen_id uuid not null references public.specimens(id),
  leg text not null check (leg in ('centre_to_courier', 'courier_to_lab')),
  sender_event_id uuid references public.custody_events(id),
  receiver_event_id uuid references public.custody_events(id),
  confirmed boolean not null default false,
  confirmed_at timestamptz,
  primary key (specimen_id, leg)
);

create table if not exists public.exceptions (
  id uuid primary key default gen_random_uuid(),
  specimen_id uuid references public.specimens(id),
  courier_id uuid references public.profiles(id),
  kind text not null check (kind in ('unconfirmed_handoff', 'delayed_transit', 'temperature', 'duplicate', 'location_silent')),
  ref text not null default '',
  status text not null default 'open' check (status in ('open', 'resolved')),
  title text not null,
  detail text not null,
  created_at timestamptz not null default now(),
  resolved_by uuid references public.profiles(id),
  resolved_at timestamptz,
  resolution_note text,
  check (specimen_id is not null or courier_id is not null)
);
create unique index if not exists exceptions_one_open
  on public.exceptions ((coalesce(specimen_id::text, courier_id::text)), kind, ref) where status = 'open';

create table if not exists public.conflicts (
  id uuid primary key default gen_random_uuid(),
  specimen_id uuid not null references public.specimens(id),
  kind text not null check (kind in ('time_order', 'double_claim')),
  event_a uuid not null references public.custody_events(id),
  event_b uuid not null references public.custody_events(id),
  summary text not null,
  status text not null default 'open' check (status in ('open', 'resolved')),
  chosen_event uuid references public.custody_events(id),
  reason text,
  decided_by uuid references public.profiles(id),
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (event_a, event_b),
  check (status = 'open' or (chosen_event is not null and length(reason) >= 5))
);

create table if not exists public.recollections (
  id uuid primary key default gen_random_uuid(),
  specimen_id uuid not null unique references public.specimens(id),
  centre_id uuid not null references public.facilities(id),
  reason text not null,
  status text not null default 'open' check (status in ('open', 'collected', 'cancelled')),
  new_specimen_id uuid references public.specimens(id),
  note text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table if not exists public.reports (
  specimen_id uuid primary key references public.specimens(id),
  status text not null check (status in ('authorised', 'blocked')),
  decided_by uuid references public.profiles(id),
  decided_at timestamptz not null default now(),
  reason text,
  chain_head text
);

create table if not exists public.trips (
  id uuid primary key default gen_random_uuid(),
  courier_id uuid references public.profiles(id),
  simulated boolean not null default false,
  status text not null default 'active' check (status in ('active', 'ended')),
  origin_id uuid references public.facilities(id),
  lab_id uuid references public.facilities(id),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  check (simulated or courier_id is not null)
);
create unique index if not exists trips_one_active_per_courier on public.trips(courier_id) where status = 'active' and courier_id is not null;

create table if not exists public.courier_locations (
  id bigserial primary key,
  trip_id uuid not null references public.trips(id),
  courier_id uuid references public.profiles(id),
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  accuracy_m double precision,
  recorded_at timestamptz not null default now(),
  idempotency_key text unique
);
create index if not exists courier_locations_trip_idx on public.courier_locations(trip_id, recorded_at desc);

create table if not exists public.action_keys (
  key text primary key,
  actor_id uuid,
  action text not null,
  result jsonb not null,
  created_at timestamptz not null default now()
);

-- ===== 002_helpers_and_chain.sql =====
-- Helpers, hash chain, immutability and stage transition guards

insert into public.settings (id) values (1) on conflict (id) do nothing;

insert into public.facilities (code, name, kind, town, lat, lng) values
  ('CEN-PERNEM', 'Pernem Rural Health Centre', 'centre', 'Pernem', 15.7186, 73.7975),
  ('CEN-SATTARI', 'Valpoi Primary Health Centre', 'centre', 'Valpoi', 15.532, 74.138),
  ('CEN-CANACONA', 'Canacona Community Clinic', 'centre', 'Canacona', 15.0105, 74.048),
  ('LAB-PANAJI', 'Panaji Regional Diagnostic Lab', 'lab', 'Panaji', 15.4989, 73.8278),
  ('LAB-MARGAO', 'Margao District Lab', 'lab', 'Margao', 15.275, 73.958)
on conflict (code) do nothing;

-- Allowed stage changes, written out explicitly.
insert into public.stage_transitions (from_stage, to_stage) values
  ('registered', 'in_transit'), ('registered', 'at_lab'), ('registered', 'accepted'), ('registered', 'tested'),
  ('registered', 'rejected'), ('registered', 'reassigned'),
  ('in_transit', 'at_lab'), ('in_transit', 'accepted'), ('in_transit', 'tested'),
  ('in_transit', 'rejected'), ('in_transit', 'reassigned'),
  ('at_lab', 'accepted'), ('at_lab', 'tested'), ('at_lab', 'rejected'), ('at_lab', 'reassigned'),
  ('accepted', 'tested'), ('accepted', 'rejected'),
  ('tested', 'authorised'), ('tested', 'rejected')
on conflict do nothing;

-- Error helper: what happened, why, what to do next.
create or replace function public._fail(p_code text, p_what text, p_why text, p_next text)
returns void language plpgsql as $$
begin
  raise exception using errcode = p_code, message = p_what, detail = p_why, hint = p_next;
end $$;

create or replace function public._ts(p timestamptz)
returns text language sql stable as $$
  select to_char(p at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
$$;

create or replace function public._local_time(p timestamptz)
returns text language sql stable as $$
  select to_char(p at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')
$$;

create or replace function public._event_hash(
  p_prev text, p_specimen uuid, p_seq int, p_type text, p_actor uuid, p_role text,
  p_device timestamptz, p_server timestamptz, p_payload jsonb
) returns text language sql stable set search_path = public, extensions as $$
  select encode(extensions.digest(concat_ws('|',
    p_prev, p_specimen::text, p_seq::text, p_type, coalesce(p_actor::text, '-'), p_role,
    public._ts(p_device), public._ts(p_server), p_payload::text), 'sha256'), 'hex')
$$;

create or replace function public._step_of(p_type text)
returns int language sql immutable as $$
  select case p_type
    when 'registered' then 1 when 'dispatched' then 2 when 'picked_up' then 3
    when 'delivered' then 4 when 'received' then 5 when 'accepted' then 6
    when 'rejected' then 6 when 'result_recorded' then 7 when 'report_authorised' then 8
    else null end
$$;

create or replace function public._event_label(p_type text)
returns text language sql immutable as $$
  select case p_type
    when 'registered' then 'Registered at centre' when 'dispatched' then 'Sent by centre'
    when 'picked_up' then 'Picked up by courier' when 'delivered' then 'Handed over by courier'
    when 'received' then 'Received by lab' when 'accepted' then 'Accepted by lab'
    when 'rejected' then 'Rejected by lab' when 'result_recorded' then 'Result recorded'
    when 'report_authorised' then 'Report authorised' when 'report_blocked' then 'Report blocked'
    when 'conflict_resolved' then 'Conflict resolved' when 'exception_resolved' then 'Alert closed'
    when 'reassigned' then 'Reassigned' when 'duplicate_linked' then 'Linked as duplicate'
    when 'recollection_requested' then 'Recollection requested'
    when 'recollected' then 'Collected again'
    else p_type end
$$;

-- Caller identity
create or replace function public.current_app_role()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.current_facility()
returns uuid language sql stable security definer set search_path = public as $$
  select facility_id from public.profiles where id = auth.uid()
$$;

create or replace function public._require_role(p_roles text[])
returns public.profiles language plpgsql stable security definer set search_path = public as $$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  if not found then
    perform public._fail('VT401', 'You are not signed in.', 'This action needs a signed in VeriTrail account.', 'Sign in again and retry.');
  end if;
  if not (v.role = any(p_roles)) then
    perform public._fail('VT403', 'This action is not allowed for your role.',
      format('You are signed in as %s. Only %s can do this.', v.role, array_to_string(p_roles, ' or ')),
      'Ask the right team member to do it, or sign in with the correct role.');
  end if;
  return v;
end $$;

-- Idempotency: lock the key, return the stored result if it was already used.
create or replace function public._idem_begin(p_key text, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v public.action_keys;
begin
  if p_key is null or length(p_key) < 8 then
    perform public._fail('VT422', 'The request id is missing.', 'Every action needs a unique request id so a double tap is not counted twice.', 'Refresh the page and try again.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_key, 7));
  select * into v from public.action_keys where key = p_key;
  if found then
    if v.action <> p_action then
      perform public._fail('VT422', 'This request id was already used for a different action.', 'Request ids cannot be reused.', 'Refresh the page and try again.');
    end if;
    return v.result || jsonb_build_object('replay', true);
  end if;
  return null;
end $$;

create or replace function public._idem_put(p_key text, p_action text, p_result jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  insert into public.action_keys (key, actor_id, action, result) values (p_key, auth.uid(), p_action, p_result);
  return p_result || jsonb_build_object('replay', false);
end $$;

-- Lock a specimen row and check the version the caller saw.
create or replace function public._lock_specimen(p_id uuid, p_expected_version int)
returns public.specimens language plpgsql security definer set search_path = public as $$
declare v public.specimens;
begin
  select * into v from public.specimens where id = p_id for update;
  if not found then
    perform public._fail('VT404', 'Specimen not found.', 'No specimen matches this link or code.', 'Check the code and try again.');
  end if;
  if p_expected_version is not null and v.version <> p_expected_version then
    perform public._fail('VT409', format('%s was updated by someone else a moment ago.', v.code),
      format('You were looking at version %s. It is now version %s.', p_expected_version, v.version),
      'Refresh to see the latest details, then try again.');
  end if;
  return v;
end $$;

-- Append one event to the specimen chain. Caller must hold the specimen row lock.
create or replace function public._append_event(
  p_specimen uuid, p_type text, p_actor uuid, p_role text,
  p_device timestamptz, p_payload jsonb, p_key text
) returns public.custody_events language plpgsql security definer set search_path = public, extensions as $$
declare
  v_last record;
  v_seq int;
  v_prev text;
  v_server timestamptz := clock_timestamp();
  v_row public.custody_events;
begin
  select seq, hash into v_last from public.custody_events where specimen_id = p_specimen order by seq desc limit 1;
  v_seq := coalesce(v_last.seq, 0) + 1;
  v_prev := coalesce(v_last.hash, repeat('0', 64));
  insert into public.custody_events (specimen_id, seq, event_type, step, actor_id, actor_role, device_time, server_time, payload, idempotency_key, prev_hash, hash)
  values (p_specimen, v_seq, p_type, public._step_of(p_type), p_actor, p_role, p_device, v_server, coalesce(p_payload, '{}'::jsonb), p_key, v_prev,
          public._event_hash(v_prev, p_specimen, v_seq, p_type, p_actor, p_role, p_device, v_server, coalesce(p_payload, '{}'::jsonb)))
  returning * into v_row;
  return v_row;
end $$;

-- The custody log can never be edited or removed, except by the demo reset.
create or replace function public._block_event_changes()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('veritrail.reset', true), '') = 'on' then
    return coalesce(old, new);
  end if;
  raise exception using errcode = 'VT403', message = 'The custody log cannot be changed.',
    detail = 'Custody events are append only. Corrections are added as new events.',
    hint = 'Record a new event instead.';
end $$;

drop trigger if exists custody_events_no_update on public.custody_events;
create trigger custody_events_no_update before update or delete on public.custody_events
  for each row execute function public._block_event_changes();
drop trigger if exists custody_events_no_truncate on public.custody_events;
create trigger custody_events_no_truncate before truncate on public.custody_events
  for each statement execute function public._block_event_changes();

-- Stage changes must follow the transition table, and a rejected specimen can never move to tested or authorised.
create or replace function public._guard_stage()
returns trigger language plpgsql as $$
begin
  if new.stage is distinct from old.stage then
    if not exists (select 1 from public.stage_transitions where from_stage = old.stage and to_stage = new.stage) then
      raise exception using errcode = 'VT422',
        message = format('%s cannot move from %s to %s.', new.code, old.stage, new.stage),
        detail = 'This change is not an allowed step in the specimen journey.',
        hint = 'Check the journey timeline for what is missing.';
    end if;
  end if;
  if new.stage in ('tested', 'authorised') and exists (
    select 1 from public.custody_events e join public.event_state s on s.event_id = e.id
    where e.specimen_id = new.id and e.event_type = 'rejected' and s.state = 'applied'
  ) then
    raise exception using errcode = 'VT423', message = format('%s was rejected by the lab.', new.code),
      detail = 'A rejected specimen can never be shown as tested or authorised.',
      hint = 'Request a recollection or reassign the specimen.';
  end if;
  if new.stage = 'authorised' and not exists (
    select 1 from public.reports r where r.specimen_id = new.id and r.status = 'authorised'
  ) then
    raise exception using errcode = 'VT423', message = 'No authorised report exists.',
      detail = 'A specimen can only be authorised through the report gate.', hint = 'Use Authorise report.';
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists specimens_guard_stage on public.specimens;
create trigger specimens_guard_stage before update on public.specimens
  for each row execute function public._guard_stage();

-- ===== 003_state_machine.sql =====
-- Core custody logic: classify each event, slot in late arrivals, detect conflicts, derive status.

create or replace function public._set_state(p_event uuid, p_specimen uuid, p_state text, p_note text)
returns void language sql security definer set search_path = public as $$
  insert into public.event_state (event_id, specimen_id, state, note)
  values (p_event, p_specimen, p_state, p_note)
  on conflict (event_id) do update set state = excluded.state, note = excluded.note, updated_at = now();
$$;

create or replace function public._applied(p_specimen uuid, p_type text)
returns public.custody_events language sql stable security definer set search_path = public as $$
  select e.* from public.custody_events e join public.event_state s on s.event_id = e.id
  where e.specimen_id = p_specimen and e.event_type = p_type and s.state = 'applied'
  order by e.seq limit 1;
$$;

create or replace function public._predecessor_ok(p_specimen uuid, p_step int)
returns boolean language sql stable security definer set search_path = public as $$
  select case
    when p_step is null or p_step <= 1 or p_step = 8 then true
    when p_step between 2 and 6 then exists (
      select 1 from public.custody_events e join public.event_state s on s.event_id = e.id
      where e.specimen_id = p_specimen and e.step = p_step - 1 and s.state = 'applied'
        and e.event_type <> 'rejected')
    when p_step = 7 then (public._applied(p_specimen, 'accepted')).id is not null
    else false end;
$$;

create or replace function public._raise_alert(
  p_specimen uuid, p_courier uuid, p_kind text, p_ref text, p_title text, p_detail text
) returns void language sql security definer set search_path = public as $$
  insert into public.exceptions (specimen_id, courier_id, kind, ref, title, detail)
  values (p_specimen, p_courier, p_kind, coalesce(p_ref, ''), p_title, p_detail)
  on conflict do nothing;
$$;

create or replace function public._open_conflict(p_specimen uuid, p_kind text, p_a uuid, p_b uuid, p_summary text)
returns void language sql security definer set search_path = public as $$
  insert into public.conflicts (specimen_id, kind, event_a, event_b, summary)
  values (p_specimen, p_kind, p_a, p_b, p_summary)
  on conflict (event_a, event_b) do nothing;
$$;

-- Decide how a newly stored event counts.
create or replace function public._classify(p_e public.custody_events, out o_state text, out o_note text)
language plpgsql security definer set search_path = public as $$
declare
  v_spec public.specimens;
  v_rej public.custody_events;
  v_same public.custody_events;
begin
  if p_e.step is null then
    o_state := 'info'; return;
  end if;
  select * into v_spec from public.specimens where id = p_e.specimen_id;
  if v_spec.stage in ('duplicate', 'reassigned') and p_e.step > 1 then
    o_state := 'refused'; o_note := 'This record is closed, so this step was stored but does not count.'; return;
  end if;
  if v_spec.stage = 'authorised' and p_e.event_type <> 'report_authorised' then
    o_state := 'refused'; o_note := 'The report was already authorised. This late record was stored but cannot change it.'; return;
  end if;

  v_rej := public._applied(p_e.specimen_id, 'rejected');
  if v_rej.id is not null and p_e.event_type <> 'rejected' and p_e.step >= 6 then
    o_state := 'refused';
    o_note := 'The lab already rejected this specimen, so this record cannot count. A rejected specimen can never be tested or reported.';
    return;
  end if;

  select e.* into v_same from public.custody_events e join public.event_state s on s.event_id = e.id
  where e.specimen_id = p_e.specimen_id and e.step = p_e.step and e.id <> p_e.id and s.state in ('applied', 'disputed')
  order by e.seq limit 1;

  if v_same.id is not null then
    if p_e.event_type = 'rejected' and v_same.event_type = 'accepted' then
      if public._predecessor_ok(p_e.specimen_id, p_e.step) then
        o_state := 'applied'; o_note := 'Later rejection overrules the earlier acceptance.'; return;
      end if;
    elsif v_same.event_type = p_e.event_type and v_same.actor_id is not distinct from p_e.actor_id
          and v_same.device_time = p_e.device_time then
      o_state := 'superseded'; o_note := 'Repeat of an earlier record. Nothing changed.'; return;
    elsif p_e.event_type = 'rejected' and v_same.event_type = 'rejected' then
      o_state := 'superseded'; o_note := 'The specimen was already rejected.'; return;
    else
      o_state := 'disputed';
      o_note := 'Clashes with another record for the same step. Waiting for a supervisor decision.';
      perform public._open_conflict(p_e.specimen_id, 'double_claim', v_same.id, p_e.id,
        format('Two different records for the same step: %s at %s and %s at %s.',
          public._event_label(v_same.event_type), public._local_time(v_same.device_time),
          public._event_label(p_e.event_type), public._local_time(p_e.device_time)));
      return;
    end if;
  end if;

  if not public._predecessor_ok(p_e.specimen_id, p_e.step) then
    o_state := 'waiting'; o_note := 'Waiting for an earlier step. This record arrived before the step that comes before it.'; return;
  end if;
  o_state := 'applied';
end $$;

-- Side effects once an event counts: order check, temperature check, rejection follow up.
create or replace function public._on_applied(p_e public.custody_events)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_other public.custody_events;
  v_set public.settings;
  v_temp numeric;
  v_label text;
begin
  -- Time order: a later step must not carry an earlier time (one minute grace for clock drift).
  if p_e.step between 2 and 7 then
    select e.* into v_other from public.custody_events e join public.event_state s on s.event_id = e.id
    where e.specimen_id = p_e.specimen_id and s.state = 'applied' and e.step < p_e.step and e.id <> p_e.id
    order by e.device_time desc limit 1;
    if v_other.id is not null and p_e.device_time < v_other.device_time - interval '1 minute' then
      perform public._open_conflict(p_e.specimen_id, 'time_order', v_other.id, p_e.id,
        format('%s is recorded at %s, which is before %s at %s. A later step cannot happen first.',
          public._event_label(p_e.event_type), public._local_time(p_e.device_time),
          public._event_label(v_other.event_type), public._local_time(v_other.device_time)));
    end if;
    v_other := null;
    select e.* into v_other from public.custody_events e join public.event_state s on s.event_id = e.id
    where e.specimen_id = p_e.specimen_id and s.state = 'applied' and e.step > p_e.step and e.step <= 7 and e.id <> p_e.id
    order by e.device_time asc limit 1;
    if v_other.id is not null and p_e.device_time > v_other.device_time + interval '1 minute' then
      perform public._open_conflict(p_e.specimen_id, 'time_order', p_e.id, v_other.id,
        format('%s is recorded at %s, which is before %s at %s. A later step cannot happen first.',
          public._event_label(v_other.event_type), public._local_time(v_other.device_time),
          public._event_label(p_e.event_type), public._local_time(p_e.device_time)));
    end if;
  end if;

  -- Temperature at any handoff.
  if p_e.payload ? 'temp_c' and nullif(p_e.payload->>'temp_c', '') is not null then
    v_temp := (p_e.payload->>'temp_c')::numeric;
    select * into v_set from public.settings where id = 1;
    if v_temp < v_set.temp_min or v_temp > v_set.temp_max then
      perform public._raise_alert(p_e.specimen_id, null, 'temperature', p_e.id::text,
        format('Temperature %s C at %s', v_temp, lower(public._event_label(p_e.event_type))),
        format('Allowed range is %s to %s C. Recorded at %s. Check whether the sample is still usable.',
          v_set.temp_min, v_set.temp_max, public._local_time(p_e.device_time)));
    end if;
  end if;

  if p_e.event_type = 'rejected' then
    -- Rejection overrules any acceptance or result.
    update public.event_state s set state = 'superseded', note = 'Overruled by the lab rejection.', updated_at = now()
    from public.custody_events e
    where e.id = s.event_id and e.specimen_id = p_e.specimen_id and e.event_type in ('accepted', 'result_recorded') and s.state = 'applied';
    v_label := coalesce(p_e.payload->>'reason_label', 'Rejected by the lab');
    insert into public.recollections (specimen_id, centre_id, reason)
    select p_e.specimen_id, s.origin_id, v_label from public.specimens s where s.id = p_e.specimen_id
    on conflict (specimen_id) do nothing;
  end if;

  if p_e.event_type = 'picked_up' then
    update public.specimens set courier_id = coalesce(courier_id, p_e.actor_id) where id = p_e.specimen_id and courier_id is null;
  end if;
end $$;

-- Re-check events that were waiting for an earlier step.
create or replace function public._process_waiting(p_specimen uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_e public.custody_events;
  v_changed boolean;
  v_state text;
  v_note text;
  v_guard int := 0;
begin
  loop
    v_changed := false;
    v_guard := v_guard + 1;
    exit when v_guard > 20;
    for v_e in
      select e.* from public.custody_events e join public.event_state s on s.event_id = e.id
      where e.specimen_id = p_specimen and s.state = 'waiting' order by e.step, e.seq
    loop
      if public._predecessor_ok(p_specimen, v_e.step) then
        select o_state, o_note into v_state, v_note from public._classify(v_e);
        if v_state <> 'waiting' then
          perform public._set_state(v_e.id, p_specimen,
            v_state, case when v_state = 'applied' then 'Slotted in after the earlier step arrived.' else v_note end);
          if v_state = 'applied' then perform public._on_applied(v_e); end if;
          v_changed := true;
        end if;
      end if;
    end loop;
    exit when not v_changed;
  end loop;
end $$;

create or replace function public._stage_rank(p text)
returns int language sql immutable as $$
  select case p when 'registered' then 1 when 'in_transit' then 2 when 'at_lab' then 3
    when 'accepted' then 4 when 'tested' then 5 when 'authorised' then 6 else 0 end
$$;

-- Derive handoffs and stage from confirmed events only.
create or replace function public._recompute(p_specimen uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v public.specimens;
  d public.custody_events; p public.custody_events; dl public.custody_events; r public.custody_events;
  acc public.custody_events; rej public.custody_events; res public.custody_events;
  h1 boolean; h2 boolean; v_conf boolean; v_new text; v_auth boolean;
begin
  select * into v from public.specimens where id = p_specimen;
  if v.stage in ('duplicate', 'reassigned') then
    update public.specimens set version = version + 1,
      has_conflict = exists (select 1 from public.conflicts c where c.specimen_id = p_specimen and c.status = 'open')
    where id = p_specimen;
    return;
  end if;
  d := public._applied(p_specimen, 'dispatched');
  p := public._applied(p_specimen, 'picked_up');
  dl := public._applied(p_specimen, 'delivered');
  r := public._applied(p_specimen, 'received');
  acc := public._applied(p_specimen, 'accepted');
  rej := public._applied(p_specimen, 'rejected');
  res := public._applied(p_specimen, 'result_recorded');

  h1 := d.id is not null and p.id is not null and not exists (
    select 1 from public.conflicts c where c.specimen_id = p_specimen and c.status = 'open'
      and (c.event_a in (d.id, p.id) or c.event_b in (d.id, p.id)));
  h2 := dl.id is not null and r.id is not null and not exists (
    select 1 from public.conflicts c where c.specimen_id = p_specimen and c.status = 'open'
      and (c.event_a in (dl.id, r.id) or c.event_b in (dl.id, r.id)));

  insert into public.handoffs (specimen_id, leg, sender_event_id, receiver_event_id, confirmed, confirmed_at)
  values (p_specimen, 'centre_to_courier', d.id, p.id, h1, case when h1 then now() end)
  on conflict (specimen_id, leg) do update set sender_event_id = excluded.sender_event_id,
    receiver_event_id = excluded.receiver_event_id, confirmed = excluded.confirmed,
    confirmed_at = case when excluded.confirmed then coalesce(public.handoffs.confirmed_at, now()) end;
  insert into public.handoffs (specimen_id, leg, sender_event_id, receiver_event_id, confirmed, confirmed_at)
  values (p_specimen, 'courier_to_lab', dl.id, r.id, h2, case when h2 then now() end)
  on conflict (specimen_id, leg) do update set sender_event_id = excluded.sender_event_id,
    receiver_event_id = excluded.receiver_event_id, confirmed = excluded.confirmed,
    confirmed_at = case when excluded.confirmed then coalesce(public.handoffs.confirmed_at, now()) end;

  v_conf := exists (select 1 from public.conflicts c where c.specimen_id = p_specimen and c.status = 'open');
  v_auth := exists (select 1 from public.reports x where x.specimen_id = p_specimen and x.status = 'authorised');

  if rej.id is not null then v_new := 'rejected';
  elsif v_auth then v_new := 'authorised';
  elsif h1 and h2 and acc.id is not null and res.id is not null then v_new := 'tested';
  elsif h1 and h2 and acc.id is not null then v_new := 'accepted';
  elsif h1 and h2 then v_new := 'at_lab';
  elsif h1 then v_new := 'in_transit';
  else v_new := 'registered';
  end if;

  -- Progress only moves forward. Trust is shown through handoffs and conflicts.
  if v_new <> 'rejected' and v.stage <> 'rejected' and public._stage_rank(v_new) < public._stage_rank(v.stage) then
    v_new := v.stage;
  end if;
  if v.stage = 'rejected' then v_new := 'rejected'; end if;

  update public.specimens set
    stage = v_new,
    has_conflict = v_conf,
    result_text = case when rej.id is null and res.id is not null then res.payload->>'result' else null end,
    version = version + 1
  where id = p_specimen;
end $$;

-- Store an event and run the full pipeline. Caller holds the specimen row lock.
create or replace function public._ingest(
  p_specimen uuid, p_type text, p_actor uuid, p_role text, p_device timestamptz, p_payload jsonb, p_key text
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_e public.custody_events;
  v_state text;
  v_note text;
begin
  v_e := public._append_event(p_specimen, p_type, p_actor, p_role, p_device, p_payload, p_key);
  select o_state, o_note into v_state, v_note from public._classify(v_e);
  perform public._set_state(v_e.id, p_specimen, v_state, v_note);
  if v_state = 'applied' then perform public._on_applied(v_e); end if;
  perform public._process_waiting(p_specimen);
  perform public._recompute(p_specimen);
  select state, note into v_state, v_note from public.event_state where event_id = v_e.id;
  return jsonb_build_object('event_id', v_e.id, 'seq', v_e.seq, 'state', v_state, 'note', v_note);
end $$;

-- ===== 004_actions.sql =====
-- Public actions. Every action: role check, idempotency key, row lock, version check, one transaction.

create or replace function public._register(
  p_actor uuid, p_role text, p_origin uuid, p_patient text, p_test text, p_collected timestamptz,
  p_lab uuid, p_volume numeric, p_recollection_of uuid, p_reassign_from uuid, p_device timestamptz, p_key text
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_patient text := upper(trim(coalesce(p_patient, '')));
  v_window tstzrange;
  v_orig public.specimens;
  v_old public.specimens;
  v_new public.specimens;
  v_lab public.facilities;
  v_parent uuid := coalesce(p_recollection_of, p_reassign_from);
begin
  if v_patient !~ '^[A-Z0-9-]{3,20}$' then
    perform public._fail('VT422', 'The patient code looks wrong.',
      'Use 3 to 20 capital letters, numbers or dashes, like PT-0042. Never type the patient name.', 'Fix the code and save again.');
  end if;
  if p_test not in ('Malaria smear', 'TB sputum', 'Complete blood count', 'Blood glucose', 'HIV screening', 'Dengue NS1') then
    perform public._fail('VT422', 'Pick a test from the list.', 'The test type was not recognised.', 'Choose one of the listed tests.');
  end if;
  select * into v_lab from public.facilities where id = p_lab;
  if v_lab.id is null or v_lab.kind <> 'lab' then
    perform public._fail('VT422', 'Pick a laboratory.', 'The selected destination is not a laboratory.', 'Choose a lab from the list.');
  end if;
  if p_origin is null then
    perform public._fail('VT422', 'Your account is not linked to a health centre.', 'Specimens are registered at a centre.', 'Ask a supervisor to link your account.');
  end if;
  if p_collected is null or p_collected > now() + interval '10 minutes' then
    perform public._fail('VT422', 'The collection time is in the future.', 'A specimen cannot be collected later than now.', 'Check the time on your phone and enter it again.');
  end if;
  if p_collected < now() - interval '7 days' then
    perform public._fail('VT422', 'The collection time is more than 7 days ago.', 'Samples that old cannot be registered.', 'Collect a new sample.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_patient || '|' || p_test, 11));
  v_window := tstzrange(p_collected - interval '2 hours', p_collected + interval '2 hours');

  if p_recollection_of is not null then
    select * into v_old from public.specimens where id = p_recollection_of for update;
    if v_old.id is null or v_old.stage <> 'rejected' then
      perform public._fail('VT422', 'Only a rejected specimen can be collected again.', 'The linked specimen is not rejected.', 'Open the recollection queue and pick a rejected specimen.');
    end if;
    if not exists (select 1 from public.recollections where specimen_id = p_recollection_of and status = 'open') then
      perform public._fail('VT409', format('%s already has a recollection.', v_old.code), 'The request is closed or was already collected.', 'Refresh the recollection queue.');
    end if;
    if v_old.patient_code <> v_patient or v_old.test_type <> p_test then
      perform public._fail('VT422', 'Patient code or test does not match the rejected specimen.', format('%s was for %s, %s.', v_old.code, v_old.patient_code, v_old.test_type), 'Use the same patient code and test.');
    end if;
  end if;

  select * into v_orig from public.specimens
  where patient_code = v_patient and test_type = p_test and duplicate_of is null
    and stage not in ('rejected', 'reassigned', 'duplicate') and collection_window && v_window
  order by created_at limit 1;

  begin
    insert into public.specimens (code, patient_code, test_type, volume_ml, collected_at, collection_window, origin_id, lab_id,
      stage, duplicate_of, parent_id, link_kind, created_by)
    values ('VT-' || nextval('public.specimen_code_seq'), v_patient, p_test, p_volume, p_collected, v_window, p_origin, p_lab,
      case when v_orig.id is null then 'registered' else 'duplicate' end, v_orig.id, v_parent,
      case when p_recollection_of is not null then 'recollection' when p_reassign_from is not null then 'reassignment' end, p_actor)
    returning * into v_new;
  exception when exclusion_violation then
    perform public._fail('VT409', 'Another record for this patient and test was saved at the same moment.',
      'Two people registered the same specimen at once.', 'Refresh and check the list before saving again.');
  end;

  perform public._ingest(v_new.id, 'registered', p_actor, p_role, coalesce(p_device, now()),
    jsonb_build_object('patient_code', v_patient, 'test_type', p_test, 'collected_at', p_collected, 'volume_ml', p_volume,
      'lab', v_lab.code, 'origin', (select code from public.facilities where id = p_origin),
      'recollection_of', (select code from public.specimens where id = p_recollection_of),
      'reassigned_from', (select code from public.specimens where id = p_reassign_from)), p_key);

  if v_orig.id is not null then
    perform public._ingest(v_new.id, 'duplicate_linked', p_actor, p_role, coalesce(p_device, now()),
      jsonb_build_object('original', v_orig.code), null);
    perform public._raise_alert(v_new.id, null, 'duplicate', v_orig.id::text,
      format('%s may be a duplicate of %s', v_new.code, v_orig.code),
      format('Same patient code, test and collection window as %s. Both records are kept and linked. Only the original moves on.', v_orig.code));
  end if;

  if p_recollection_of is not null then
    update public.recollections set status = 'collected', new_specimen_id = v_new.id, completed_at = now()
    where specimen_id = p_recollection_of;
    update public.specimens set superseded_by = v_new.id where id = p_recollection_of;
    perform public._ingest(p_recollection_of, 'recollected', p_actor, p_role, coalesce(p_device, now()),
      jsonb_build_object('new_code', v_new.code), null);
  end if;

  select * into v_new from public.specimens where id = v_new.id;
  return jsonb_build_object(
    'ok', true, 'specimen_id', v_new.id, 'code', v_new.code, 'version', v_new.version,
    'duplicate_of', v_orig.id, 'duplicate_of_code', v_orig.code,
    'message', case when v_orig.id is null then format('Specimen %s registered. Print the label and stick it on the tube.', v_new.code)
      else format('Saved as %s, but it looks like a duplicate of %s. Both records are kept and linked, and a supervisor will check it.', v_new.code, v_orig.code) end);
end $$;

create or replace function public.register_specimen(
  p_patient_code text, p_test_type text, p_collected_at timestamptz, p_lab_id uuid, p_idempotency_key text,
  p_volume_ml numeric default null, p_recollection_of uuid default null, p_device_time timestamptz default null
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb;
begin
  v_actor := public._require_role(array['nurse']);
  v_prior := public._idem_begin(p_idempotency_key, 'register');
  if v_prior is not null then return v_prior; end if;
  return public._idem_put(p_idempotency_key, 'register',
    public._register(v_actor.id, v_actor.role, v_actor.facility_id, p_patient_code, p_test_type, p_collected_at,
      p_lab_id, p_volume_ml, p_recollection_of, null, p_device_time, p_idempotency_key));
end $$;

create or replace function public._result_message(p_spec public.specimens, p_res jsonb, p_label text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_state text := p_res->>'state';
begin
  return jsonb_build_object(
    'ok', v_state <> 'refused', 'specimen_id', p_spec.id, 'code', p_spec.code, 'version', p_spec.version,
    'stage', p_spec.stage, 'state', v_state, 'seq', p_res->'seq',
    'message', case v_state
      when 'applied' then format('%s recorded for %s.', p_label, p_spec.code)
      when 'waiting' then format('%s saved for %s, but it is waiting for an earlier step. It will count once that step arrives.', p_label, p_spec.code)
      when 'disputed' then format('%s saved for %s, but it clashes with another record. A supervisor will choose the correct one.', p_label, p_spec.code)
      when 'superseded' then format('%s was already recorded for %s. Nothing changed.', p_label, p_spec.code)
      when 'refused' then format('%s was stored for the record but does not count.', p_label)
      else format('%s saved.', p_label) end,
    'why', p_res->>'note',
    'next', case v_state
      when 'refused' then 'Check the journey timeline. A supervisor can arrange a recollection or reassignment.'
      when 'disputed' then 'No action needed from you now.'
      when 'waiting' then 'No action needed from you now.'
      else null end);
end $$;

create or replace function public.record_handoff(
  p_specimen uuid, p_event text, p_idempotency_key text, p_device_time timestamptz default null,
  p_temp_c numeric default null, p_note text default null, p_expected_version int default null
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_actor public.profiles; v_prior jsonb; v_spec public.specimens; v_res jsonb; v_device timestamptz := coalesce(p_device_time, now());
begin
  if p_event not in ('dispatched', 'picked_up', 'delivered', 'received') then
    perform public._fail('VT422', 'Unknown handoff step.', 'Allowed steps are send, pick up, hand over and receive.', 'Refresh the page and try again.');
  end if;
  v_actor := public._require_role(case p_event when 'dispatched' then array['nurse'] when 'received' then array['lab'] else array['courier'] end);
  v_prior := public._idem_begin(p_idempotency_key, 'handoff');
  if v_prior is not null then return v_prior; end if;
  v_spec := public._lock_specimen(p_specimen, p_expected_version);
  if v_spec.stage = 'duplicate' then
    perform public._fail('VT422', format('%s is a duplicate record.', v_spec.code), 'It is linked to the original specimen and does not move on its own.', 'Use the original specimen instead.');
  end if;
  if v_spec.stage = 'reassigned' then
    perform public._fail('VT422', format('%s was reassigned.', v_spec.code), 'A newer record replaced it.', 'Use the new specimen code shown on the journey page.');
  end if;
  if p_event = 'dispatched' and v_spec.origin_id is distinct from v_actor.facility_id then
    perform public._fail('VT403', 'This specimen belongs to another centre.', 'Only the centre that registered it can send it.', 'Check the code on the tube.');
  end if;
  if p_event = 'received' and v_spec.lab_id is distinct from v_actor.facility_id then
    perform public._fail('VT403', 'This specimen is going to another lab.', 'Only the destination lab can confirm receipt.', 'Check the code on the tube, or ask the supervisor to reassign it.');
  end if;
  if p_event in ('picked_up', 'delivered') and v_spec.courier_id is not null and v_spec.courier_id <> v_actor.id then
    perform public._fail('VT403', 'Another courier is carrying this specimen.', 'It was picked up by a different courier.', 'Check the code on the tube.');
  end if;
  if p_temp_c is not null and (p_temp_c < -30 or p_temp_c > 60) then
    perform public._fail('VT422', 'The temperature looks wrong.', 'Readings must be between -30 and 60 C.', 'Read the cool box thermometer again.');
  end if;
  if v_device > now() + interval '5 minutes' then
    perform public._fail('VT422', 'Your device clock is ahead.', 'The time sent is in the future.', 'Fix the phone clock and try again.');
  end if;
  v_res := public._ingest(p_specimen, p_event, v_actor.id, v_actor.role, v_device,
    jsonb_strip_nulls(jsonb_build_object('temp_c', p_temp_c, 'note', nullif(trim(coalesce(p_note, '')), ''))), p_idempotency_key);
  select * into v_spec from public.specimens where id = p_specimen;
  return public._idem_put(p_idempotency_key, 'handoff', public._result_message(v_spec, v_res, public._event_label(p_event)));
end $$;

create or replace function public.lab_decision(
  p_specimen uuid, p_decision text, p_idempotency_key text, p_expected_version int,
  p_reason text default null, p_note text default null, p_device_time timestamptz default null
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_actor public.profiles; v_prior jsonb; v_spec public.specimens; v_res jsonb; v_label text;
begin
  v_actor := public._require_role(array['lab']);
  if p_decision not in ('accepted', 'rejected') then
    perform public._fail('VT422', 'Choose accept or reject.', 'The decision was not recognised.', 'Tap Accept or one of the reject reasons.');
  end if;
  if p_expected_version is null then
    perform public._fail('VT422', 'The page is out of date.', 'Decisions need the version you were looking at.', 'Refresh the page and try again.');
  end if;
  v_label := case p_reason when 'too_little_blood' then 'Too little blood' when 'too_warm' then 'Too warm'
    when 'leaking' then 'Leaking' when 'too_late' then 'Too late' else null end;
  if p_decision = 'rejected' and v_label is null then
    perform public._fail('VT422', 'Pick a reason for rejecting.', 'A rejection needs one of the reason chips.', 'Tap Too little blood, Too warm, Leaking or Too late.');
  end if;
  v_prior := public._idem_begin(p_idempotency_key, 'decision');
  if v_prior is not null then return v_prior; end if;
  v_spec := public._lock_specimen(p_specimen, p_expected_version);
  if v_spec.lab_id is distinct from v_actor.facility_id then
    perform public._fail('VT403', 'This specimen is going to another lab.', 'Only the destination lab can accept or reject it.', 'Check the code on the tube.');
  end if;
  if v_spec.stage in ('duplicate', 'reassigned') then
    perform public._fail('VT422', format('%s is closed.', v_spec.code), 'It is a duplicate or was reassigned.', 'Use the specimen code shown on its journey page.');
  end if;
  if not exists (select 1 from public.custody_events where specimen_id = p_specimen and event_type = 'received') then
    perform public._fail('VT422', 'Confirm receipt first.', 'Accept or reject comes after the lab confirms it received the specimen.', 'Tap Received, then decide.');
  end if;
  v_res := public._ingest(p_specimen, p_decision, v_actor.id, v_actor.role, coalesce(p_device_time, now()),
    jsonb_strip_nulls(jsonb_build_object('reason', p_reason, 'reason_label', v_label, 'note', nullif(trim(coalesce(p_note, '')), ''))),
    p_idempotency_key);
  select * into v_spec from public.specimens where id = p_specimen;
  return public._idem_put(p_idempotency_key, 'decision',
    public._result_message(v_spec, v_res, case when p_decision = 'accepted' then 'Acceptance' else 'Rejection (' || v_label || ')' end));
end $$;

create or replace function public.record_result(
  p_specimen uuid, p_result text, p_idempotency_key text, p_expected_version int, p_device_time timestamptz default null
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; v_spec public.specimens; v_res jsonb;
begin
  v_actor := public._require_role(array['lab']);
  if p_expected_version is null then
    perform public._fail('VT422', 'The page is out of date.', 'Results need the version you were looking at.', 'Refresh the page and try again.');
  end if;
  if length(trim(coalesce(p_result, ''))) < 2 or length(p_result) > 500 then
    perform public._fail('VT422', 'Write the result.', 'The result must be between 2 and 500 characters.', 'Type the result and save again.');
  end if;
  v_prior := public._idem_begin(p_idempotency_key, 'result');
  if v_prior is not null then return v_prior; end if;
  v_spec := public._lock_specimen(p_specimen, p_expected_version);
  if v_spec.lab_id is distinct from v_actor.facility_id then
    perform public._fail('VT403', 'This specimen belongs to another lab.', 'Only the destination lab can record its result.', 'Check the code.');
  end if;
  v_res := public._ingest(p_specimen, 'result_recorded', v_actor.id, v_actor.role, coalesce(p_device_time, now()),
    jsonb_build_object('result', trim(p_result)), p_idempotency_key);
  select * into v_spec from public.specimens where id = p_specimen;
  return public._idem_put(p_idempotency_key, 'result', public._result_message(v_spec, v_res, 'Test result'));
end $$;

-- Audit chain verification over any list of rows (used for the real chain and the tamper demo copy).
create or replace function public._verify_rows(p_rows jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare
  r jsonb; v_idx int := 0; v_expected_prev text := repeat('0', 64); v_computed text;
  v_link boolean; v_hash boolean; v_ok boolean := true; v_first int; v_out jsonb := '[]'::jsonb;
begin
  for r in select value from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_idx := v_idx + 1;
    v_computed := public._event_hash(r->>'prev_hash', (r->>'specimen_id')::uuid, (r->>'seq')::int, r->>'event_type',
      (r->>'actor_id')::uuid, r->>'actor_role', (r->>'device_time')::timestamptz, (r->>'server_time')::timestamptz, r->'payload');
    v_link := (r->>'prev_hash') = v_expected_prev and (r->>'seq')::int = v_idx;
    v_hash := v_computed = (r->>'hash');
    if not (v_link and v_hash) then
      v_ok := false;
      if v_first is null then v_first := (r->>'seq')::int; end if;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'seq', (r->>'seq')::int, 'event_type', r->>'event_type', 'label', public._event_label(r->>'event_type'),
      'link_ok', v_link, 'hash_ok', v_hash, 'ok', v_link and v_hash,
      'stored_hash', r->>'hash', 'computed_hash', v_computed, 'payload', r->'payload', 'device_time', r->>'device_time'));
    v_expected_prev := r->>'hash';
  end loop;
  return jsonb_build_object('ok', v_ok, 'checked', v_idx, 'first_bad_seq', v_first, 'rows', v_out);
end $$;

create or replace function public._chain_rows(p_specimen uuid)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(to_jsonb(e) order by e.seq), '[]'::jsonb) from public.custody_events e where e.specimen_id = p_specimen;
$$;

create or replace function public.verify_journey(p_specimen uuid)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
begin
  perform public._require_role(array['nurse', 'courier', 'lab', 'supervisor']);
  return public._verify_rows(public._chain_rows(p_specimen))
    || jsonb_build_object('specimen_id', p_specimen, 'code', (select code from public.specimens where id = p_specimen), 'checked_at', now());
end $$;

-- Safe tamper demo: edits a copy in memory and verifies the copy. The stored chain is never touched.
create or replace function public.tamper_demo(p_specimen uuid, p_seq int default null)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v_rows jsonb; v_seq int; v_idx int; v_row jsonb; v_field text; v_before text; v_after text;
begin
  perform public._require_role(array['nurse', 'courier', 'lab', 'supervisor']);
  v_rows := public._chain_rows(p_specimen);
  if jsonb_array_length(v_rows) < 2 then
    perform public._fail('VT422', 'This journey is too short for the demo.', 'The tamper demo needs at least two events.', 'Pick a specimen with more steps.');
  end if;
  v_seq := coalesce(p_seq, (select (x->>'seq')::int from jsonb_array_elements(v_rows) x where x->'payload' ? 'temp_c' order by (x->>'seq')::int limit 1), 2);
  v_idx := v_seq - 1;
  v_row := v_rows->v_idx;
  if v_row is null then
    perform public._fail('VT422', 'That entry does not exist.', 'The chosen step number is outside the journey.', 'Pick another step.');
  end if;
  if v_row->'payload' ? 'temp_c' then
    v_field := 'temp_c'; v_before := v_row->'payload'->>'temp_c'; v_after := '5.0';
    v_row := jsonb_set(v_row, '{payload,temp_c}', to_jsonb(5.0));
  else
    v_field := 'device_time'; v_before := v_row->>'device_time';
    v_after := ((v_row->>'device_time')::timestamptz - interval '45 minutes')::text;
    v_row := jsonb_set(v_row, '{device_time}', to_jsonb(v_after));
  end if;
  v_rows := jsonb_set(v_rows, array[v_idx::text], v_row);
  return public._verify_rows(v_rows) || jsonb_build_object(
    'tampered_seq', v_seq, 'field', v_field, 'before', v_before, 'after', v_after,
    'note', 'This check ran on a copy. The real record was not changed.');
end $$;

-- The report gate. Every check must pass.
create or replace function public._report_gate(p_specimen uuid)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v public.specimens; h1 boolean; h2 boolean; acc boolean; rej public.custody_events; res boolean;
  n_exc int; n_conf int; v_chain boolean; v_checks jsonb := '[]'::jsonb; v_ok boolean := true; v_reasons text[] := '{}';
  v_auth boolean;
begin
  select * into v from public.specimens where id = p_specimen;
  if v.id is null then
    return jsonb_build_object('ok', false, 'reasons', jsonb_build_array('Specimen not found.'), 'checks', '[]'::jsonb);
  end if;
  select coalesce(bool_or(confirmed) filter (where leg = 'centre_to_courier'), false),
         coalesce(bool_or(confirmed) filter (where leg = 'courier_to_lab'), false)
    into h1, h2 from public.handoffs where specimen_id = p_specimen;
  rej := public._applied(p_specimen, 'rejected');
  acc := (public._applied(p_specimen, 'accepted')).id is not null and rej.id is null;
  res := (public._applied(p_specimen, 'result_recorded')).id is not null and rej.id is null;
  select count(*) into n_exc from public.exceptions where specimen_id = p_specimen and status = 'open';
  select count(*) into n_conf from public.conflicts where specimen_id = p_specimen and status = 'open';
  v_chain := (public._verify_rows(public._chain_rows(p_specimen))->>'ok')::boolean;
  v_auth := exists (select 1 from public.reports where specimen_id = p_specimen and status = 'authorised');

  v_checks := jsonb_build_array(
    jsonb_build_object('key', 'live', 'label', 'This is the live original record', 'ok', v.stage not in ('duplicate', 'reassigned'),
      'detail', case when v.stage = 'duplicate' then 'This record is a duplicate. Only the original can be reported.'
        when v.stage = 'reassigned' then 'This record was reassigned. Use the new specimen.' else null end),
    jsonb_build_object('key', 'handoffs', 'label', 'Both handoffs confirmed by sender and receiver', 'ok', h1 and h2,
      'detail', case when not h1 then 'The centre to courier handoff is not confirmed by both sides.'
        when not h2 then 'The courier to lab handoff is not confirmed by both sides.' else null end),
    jsonb_build_object('key', 'accepted', 'label', 'Lab accepted the specimen', 'ok', acc,
      'detail', case when rej.id is not null then format('The lab rejected it (%s). A rejected specimen can never be reported.', coalesce(rej.payload->>'reason_label', 'no reason'))
        when not acc then 'The lab has not accepted the specimen yet.' else null end),
    jsonb_build_object('key', 'result', 'label', 'Test result recorded', 'ok', res,
      'detail', case when not res then 'No valid test result is recorded.' else null end),
    jsonb_build_object('key', 'exceptions', 'label', 'No open alerts', 'ok', n_exc = 0,
      'detail', case when n_exc > 0 then format('%s alert(s) are still open.', n_exc) else null end),
    jsonb_build_object('key', 'conflicts', 'label', 'No open conflicts', 'ok', n_conf = 0,
      'detail', case when n_conf > 0 then format('%s conflict(s) need a supervisor decision.', n_conf) else null end),
    jsonb_build_object('key', 'chain', 'label', 'Audit chain verifies', 'ok', v_chain,
      'detail', case when not v_chain then 'The custody record does not verify. It may have been changed.' else null end),
    jsonb_build_object('key', 'fresh', 'label', 'Not already authorised', 'ok', not v_auth,
      'detail', case when v_auth then 'The report is already authorised.' else null end)
  );
  select coalesce(array_agg(x->>'detail'), '{}') into v_reasons from jsonb_array_elements(v_checks) x where not (x->>'ok')::boolean;
  v_ok := coalesce(array_length(v_reasons, 1), 0) = 0;
  return jsonb_build_object('ok', v_ok, 'reasons', to_jsonb(v_reasons), 'checks', v_checks, 'code', v.code, 'version', v.version);
end $$;

create or replace function public.report_gate(p_specimen uuid)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
begin
  perform public._require_role(array['nurse', 'courier', 'lab', 'supervisor']);
  return public._report_gate(p_specimen);
end $$;

-- Database level gate on the reports table itself.
create or replace function public._guard_report()
returns trigger language plpgsql security definer set search_path = public, extensions as $$
declare v_gate jsonb;
begin
  if coalesce(current_setting('veritrail.reset', true), '') = 'on' then return new; end if;
  if tg_op = 'UPDATE' and old.status = 'authorised' then
    raise exception using errcode = 'VT423', message = 'This report is already authorised.',
      detail = 'An authorised report cannot be changed.', hint = 'Contact the supervisor if something is wrong.';
  end if;
  if new.status = 'authorised' then
    v_gate := public._report_gate(new.specimen_id);
    if not (v_gate->>'ok')::boolean then
      raise exception using errcode = 'VT423', message = format('The report for %s cannot be authorised.', v_gate->>'code'),
        detail = array_to_string(array(select jsonb_array_elements_text(v_gate->'reasons')), ' '),
        hint = 'Fix the items listed, then try again.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists reports_gate on public.reports;
create trigger reports_gate before insert or update on public.reports for each row execute function public._guard_report();

create or replace function public.authorise_report(p_specimen uuid, p_idempotency_key text, p_expected_version int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; v_spec public.specimens; v_gate jsonb; v_res jsonb; v_head text;
begin
  v_actor := public._require_role(array['supervisor']);
  if p_expected_version is null then
    perform public._fail('VT422', 'The page is out of date.', 'Authorising needs the version you were looking at.', 'Refresh the page and try again.');
  end if;
  v_prior := public._idem_begin(p_idempotency_key, 'authorise');
  if v_prior is not null then return v_prior; end if;
  v_spec := public._lock_specimen(p_specimen, p_expected_version);
  v_gate := public._report_gate(p_specimen);
  if not (v_gate->>'ok')::boolean then
    perform public._fail('VT423', format('The report for %s cannot be authorised.', v_spec.code),
      array_to_string(array(select jsonb_array_elements_text(v_gate->'reasons')), ' '),
      'Fix the items listed, then try again.');
  end if;
  select hash into v_head from public.custody_events where specimen_id = p_specimen order by seq desc limit 1;
  insert into public.reports (specimen_id, status, decided_by, decided_at, reason, chain_head)
  values (p_specimen, 'authorised', v_actor.id, now(), null, v_head)
  on conflict (specimen_id) do update set status = 'authorised', decided_by = excluded.decided_by,
    decided_at = excluded.decided_at, reason = null, chain_head = excluded.chain_head;
  v_res := public._ingest(p_specimen, 'report_authorised', v_actor.id, 'supervisor', now(),
    jsonb_build_object('result', v_spec.result_text, 'chain_head', v_head), p_idempotency_key);
  select * into v_spec from public.specimens where id = p_specimen;
  return public._idem_put(p_idempotency_key, 'authorise', jsonb_build_object('ok', true, 'specimen_id', p_specimen,
    'code', v_spec.code, 'version', v_spec.version, 'stage', v_spec.stage,
    'message', format('Report for %s authorised. Every check passed.', v_spec.code)));
end $$;

create or replace function public.block_report(p_specimen uuid, p_reason text, p_idempotency_key text, p_expected_version int)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; v_spec public.specimens;
begin
  v_actor := public._require_role(array['supervisor']);
  if length(trim(coalesce(p_reason, ''))) < 5 then
    perform public._fail('VT422', 'Write a reason for blocking.', 'Other people need to know why the report is on hold.', 'Add a short reason and try again.');
  end if;
  v_prior := public._idem_begin(p_idempotency_key, 'block');
  if v_prior is not null then return v_prior; end if;
  v_spec := public._lock_specimen(p_specimen, p_expected_version);
  if exists (select 1 from public.reports where specimen_id = p_specimen and status = 'authorised') then
    perform public._fail('VT423', 'This report is already authorised.', 'An authorised report cannot be blocked.', 'Contact the lab if the result is wrong.');
  end if;
  insert into public.reports (specimen_id, status, decided_by, decided_at, reason)
  values (p_specimen, 'blocked', v_actor.id, now(), trim(p_reason))
  on conflict (specimen_id) do update set status = 'blocked', decided_by = excluded.decided_by, decided_at = now(), reason = excluded.reason;
  perform public._ingest(p_specimen, 'report_blocked', v_actor.id, 'supervisor', now(), jsonb_build_object('reason', trim(p_reason)), p_idempotency_key);
  select * into v_spec from public.specimens where id = p_specimen;
  return public._idem_put(p_idempotency_key, 'block', jsonb_build_object('ok', true, 'specimen_id', p_specimen, 'code', v_spec.code,
    'version', v_spec.version, 'message', format('Report for %s is on hold.', v_spec.code)));
end $$;

create or replace function public.resolve_conflict(
  p_conflict uuid, p_chosen_event uuid, p_reason text, p_idempotency_key text, p_expected_version int
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_actor public.profiles; v_prior jsonb; v_c public.conflicts; v_spec public.specimens; v_other uuid;
  v_chosen public.custody_events; v_other_e public.custody_events; v_was text;
begin
  v_actor := public._require_role(array['supervisor']);
  if length(trim(coalesce(p_reason, ''))) < 5 then
    perform public._fail('VT422', 'Write a reason for your choice.', 'Every conflict decision is saved in the history with its reason.', 'Add a short reason and try again.');
  end if;
  if p_expected_version is null then
    perform public._fail('VT422', 'The page is out of date.', 'Decisions need the version you were looking at.', 'Refresh the page and try again.');
  end if;
  v_prior := public._idem_begin(p_idempotency_key, 'resolve_conflict');
  if v_prior is not null then return v_prior; end if;
  select * into v_c from public.conflicts where id = p_conflict;
  if v_c.id is null then
    perform public._fail('VT404', 'Conflict not found.', 'It may have been removed by a demo reset.', 'Go back to the dashboard.');
  end if;
  v_spec := public._lock_specimen(v_c.specimen_id, p_expected_version);
  select * into v_c from public.conflicts where id = p_conflict for update;
  if v_c.status <> 'open' then
    perform public._fail('VT409', 'This conflict was already resolved.', 'Another supervisor decided it a moment ago.', 'Refresh to see their decision.');
  end if;
  if p_chosen_event not in (v_c.event_a, v_c.event_b) then
    perform public._fail('VT422', 'Pick one of the two records.', 'The chosen record is not part of this conflict.', 'Choose the left or right record.');
  end if;
  v_other := case when p_chosen_event = v_c.event_a then v_c.event_b else v_c.event_a end;
  select * into v_chosen from public.custody_events where id = p_chosen_event;
  select * into v_other_e from public.custody_events where id = v_other;

  update public.conflicts set status = 'resolved', chosen_event = p_chosen_event, reason = trim(p_reason),
    decided_by = v_actor.id, decided_at = now() where id = p_conflict;

  if v_c.kind = 'double_claim' then
    select state into v_was from public.event_state where event_id = p_chosen_event;
    perform public._set_state(v_other, v_c.specimen_id, 'superseded', 'Not chosen by the supervisor: ' || trim(p_reason));
    perform public._set_state(p_chosen_event, v_c.specimen_id, 'applied', 'Chosen by the supervisor: ' || trim(p_reason));
    if v_was <> 'applied' then perform public._on_applied(v_chosen); end if;
  else
    update public.event_state set note = 'Time not trusted. The supervisor chose the other record: ' || trim(p_reason), updated_at = now()
    where event_id = v_other;
    update public.event_state set note = 'Time confirmed by the supervisor: ' || trim(p_reason), updated_at = now()
    where event_id = p_chosen_event;
  end if;

  perform public._ingest(v_c.specimen_id, 'conflict_resolved', v_actor.id, 'supervisor', now(),
    jsonb_build_object('conflict_id', v_c.id, 'kind', v_c.kind, 'summary', v_c.summary, 'chosen_seq', v_chosen.seq,
      'chosen', public._event_label(v_chosen.event_type), 'other_seq', v_other_e.seq, 'reason', trim(p_reason)), p_idempotency_key);
  select * into v_spec from public.specimens where id = v_c.specimen_id;
  return public._idem_put(p_idempotency_key, 'resolve_conflict', jsonb_build_object('ok', true, 'specimen_id', v_spec.id,
    'code', v_spec.code, 'version', v_spec.version,
    'message', format('Conflict on %s resolved. Your decision and reason are saved in the history.', v_spec.code)));
end $$;

create or replace function public.resolve_exception(p_exception uuid, p_note text, p_idempotency_key text, p_expected_version int default null)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; v_x public.exceptions; v_spec public.specimens;
begin
  v_actor := public._require_role(array['supervisor']);
  if length(trim(coalesce(p_note, ''))) < 5 then
    perform public._fail('VT422', 'Write a short note.', 'Closing an alert needs a reason that others can read.', 'Add a note and try again.');
  end if;
  v_prior := public._idem_begin(p_idempotency_key, 'resolve_exception');
  if v_prior is not null then return v_prior; end if;
  select * into v_x from public.exceptions where id = p_exception;
  if v_x.id is null then
    perform public._fail('VT404', 'Alert not found.', 'It may have been removed by a demo reset.', 'Go back to the dashboard.');
  end if;
  if v_x.specimen_id is not null then
    v_spec := public._lock_specimen(v_x.specimen_id, p_expected_version);
  end if;
  select * into v_x from public.exceptions where id = p_exception for update;
  if v_x.status <> 'open' then
    perform public._fail('VT409', 'This alert is already closed.', 'Someone closed it a moment ago.', 'Refresh the page.');
  end if;
  update public.exceptions set status = 'resolved', resolved_by = v_actor.id, resolved_at = now(), resolution_note = trim(p_note)
  where id = p_exception;
  if v_x.specimen_id is not null then
    perform public._ingest(v_x.specimen_id, 'exception_resolved', v_actor.id, 'supervisor', now(),
      jsonb_build_object('kind', v_x.kind, 'title', v_x.title, 'note', trim(p_note)), p_idempotency_key);
    select * into v_spec from public.specimens where id = v_x.specimen_id;
  end if;
  return public._idem_put(p_idempotency_key, 'resolve_exception', jsonb_build_object('ok', true, 'specimen_id', v_spec.id,
    'version', v_spec.version, 'message', 'Alert closed. Your note is saved in the history.'));
end $$;

create or replace function public.reassign_specimen(
  p_specimen uuid, p_new_lab uuid, p_reason text, p_idempotency_key text, p_expected_version int
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; v_old public.specimens; v_new jsonb; v_lab public.facilities;
begin
  v_actor := public._require_role(array['supervisor']);
  if length(trim(coalesce(p_reason, ''))) < 5 then
    perform public._fail('VT422', 'Write a reason for reassigning.', 'The reason is saved in the history.', 'Add a short reason and try again.');
  end if;
  v_prior := public._idem_begin(p_idempotency_key, 'reassign');
  if v_prior is not null then return v_prior; end if;
  v_old := public._lock_specimen(p_specimen, p_expected_version);
  select * into v_lab from public.facilities where id = p_new_lab;
  if v_lab.id is null or v_lab.kind <> 'lab' or v_lab.id = v_old.lab_id then
    perform public._fail('VT422', 'Pick a different laboratory.', 'The new destination must be another lab.', 'Choose a lab from the list.');
  end if;
  if v_old.stage not in ('registered', 'in_transit', 'at_lab', 'rejected') then
    perform public._fail('VT422', format('%s cannot be reassigned now.', v_old.code),
      'Only specimens that are not yet accepted, or that were rejected, can move to another lab.', 'Check the journey timeline.');
  end if;
  if v_old.superseded_by is not null then
    perform public._fail('VT409', format('%s already has a follow up record.', v_old.code), 'It was recollected or reassigned already.', 'Open the linked specimen.');
  end if;
  if v_old.stage = 'rejected' then
    update public.recollections set status = 'cancelled', note = 'Reassigned to ' || v_lab.name || ' instead.', completed_at = now()
    where specimen_id = p_specimen and status = 'open';
  else
    update public.specimens set stage = 'reassigned', version = version + 1 where id = p_specimen;
  end if;
  v_new := public._register(v_actor.id, 'supervisor', v_old.origin_id, v_old.patient_code, v_old.test_type, v_old.collected_at,
    p_new_lab, v_old.volume_ml, null, p_specimen, now(), p_idempotency_key || ':new');
  update public.specimens set superseded_by = (v_new->>'specimen_id')::uuid where id = p_specimen;
  perform public._ingest(p_specimen, 'reassigned', v_actor.id, 'supervisor', now(),
    jsonb_build_object('new_code', v_new->>'code', 'new_lab', v_lab.code, 'reason', trim(p_reason)), p_idempotency_key);
  return public._idem_put(p_idempotency_key, 'reassign', jsonb_build_object('ok', true, 'specimen_id', v_new->>'specimen_id',
    'code', v_new->>'code', 'old_code', v_old.code,
    'message', format('%s reassigned to %s as %s. The old record stays visible.', v_old.code, v_lab.name, v_new->>'code')));
end $$;

create or replace function public.request_recollection(p_specimen uuid, p_reason text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; v_spec public.specimens;
begin
  v_actor := public._require_role(array['nurse', 'supervisor']);
  v_prior := public._idem_begin(p_idempotency_key, 'request_recollection');
  if v_prior is not null then return v_prior; end if;
  v_spec := public._lock_specimen(p_specimen, null);
  if v_spec.stage <> 'rejected' then
    perform public._fail('VT422', 'Only a rejected specimen can be recollected.', format('%s is not rejected.', v_spec.code), 'Check the journey timeline.');
  end if;
  if v_actor.role = 'nurse' and v_spec.origin_id is distinct from v_actor.facility_id then
    perform public._fail('VT403', 'This specimen belongs to another centre.', 'Only its own centre can request a recollection.', 'Ask the supervisor.');
  end if;
  if v_spec.superseded_by is not null then
    perform public._fail('VT409', 'A follow up record already exists.', 'It was recollected or reassigned.', 'Open the linked specimen.');
  end if;
  insert into public.recollections (specimen_id, centre_id, reason, status)
  values (p_specimen, v_spec.origin_id, coalesce(nullif(trim(p_reason), ''), 'Requested again'), 'open')
  on conflict (specimen_id) do update set status = 'open', reason = excluded.reason, note = null, completed_at = null;
  perform public._ingest(p_specimen, 'recollection_requested', v_actor.id, v_actor.role, now(),
    jsonb_build_object('reason', p_reason), p_idempotency_key);
  return public._idem_put(p_idempotency_key, 'request_recollection', jsonb_build_object('ok', true, 'specimen_id', p_specimen,
    'message', format('Recollection requested for %s.', v_spec.code)));
end $$;

-- Courier trips and live location
create or replace function public.start_trip(p_idempotency_key text, p_origin uuid default null, p_lab uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_actor public.profiles; v_prior jsonb; v_trip public.trips;
begin
  v_actor := public._require_role(array['courier']);
  v_prior := public._idem_begin(p_idempotency_key, 'start_trip');
  if v_prior is not null then return v_prior; end if;
  perform pg_advisory_xact_lock(hashtextextended(v_actor.id::text, 3));
  select * into v_trip from public.trips where courier_id = v_actor.id and status = 'active';
  if v_trip.id is null then
    insert into public.trips (courier_id, origin_id, lab_id) values (v_actor.id, p_origin, p_lab) returning * into v_trip;
  end if;
  return public._idem_put(p_idempotency_key, 'start_trip', jsonb_build_object('ok', true, 'trip_id', v_trip.id,
    'message', 'Trip started. Your location is shared while this page is open.'));
end $$;

create or replace function public.end_trip(p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_actor public.profiles; v_prior jsonb;
begin
  v_actor := public._require_role(array['courier']);
  v_prior := public._idem_begin(p_idempotency_key, 'end_trip');
  if v_prior is not null then return v_prior; end if;
  update public.trips set status = 'ended', ended_at = now() where courier_id = v_actor.id and status = 'active';
  update public.exceptions set status = 'resolved', resolved_at = now(), resolution_note = 'Trip ended.'
  where courier_id = v_actor.id and kind = 'location_silent' and status = 'open';
  return public._idem_put(p_idempotency_key, 'end_trip', jsonb_build_object('ok', true, 'message', 'Trip ended. Location sharing stopped.'));
end $$;

create or replace function public.record_location(p_lat double precision, p_lng double precision, p_idempotency_key text, p_accuracy double precision default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_actor public.profiles; v_trip public.trips;
begin
  v_actor := public._require_role(array['courier']);
  if p_idempotency_key is null or length(p_idempotency_key) < 8 then
    perform public._fail('VT422', 'The request id is missing.', 'Each location update needs an id.', 'Reload the page.');
  end if;
  select * into v_trip from public.trips where courier_id = v_actor.id and status = 'active';
  if v_trip.id is null then
    perform public._fail('VT422', 'No trip is running.', 'Location is only shared during a trip.', 'Tap Start trip first.');
  end if;
  insert into public.courier_locations (trip_id, courier_id, lat, lng, accuracy_m, idempotency_key)
  values (v_trip.id, v_actor.id, p_lat, p_lng, p_accuracy, p_idempotency_key)
  on conflict (idempotency_key) do nothing;
  update public.exceptions set status = 'resolved', resolved_at = now(), resolution_note = 'Location received again.'
  where courier_id = v_actor.id and kind = 'location_silent' and status = 'open';
  return jsonb_build_object('ok', true, 'trip_id', v_trip.id, 'at', now());
end $$;

create or replace function public.update_settings(
  p_idempotency_key text, p_demo_mode boolean, p_handoff_limit int, p_demo_handoff_limit int, p_temp_min numeric, p_temp_max numeric
) returns jsonb language plpgsql security definer set search_path = public as $$
declare v_prior jsonb;
begin
  perform public._require_role(array['supervisor']);
  if p_temp_min >= p_temp_max then
    perform public._fail('VT422', 'The temperature range is upside down.', 'The lowest allowed value must be below the highest.', 'Fix the numbers and save again.');
  end if;
  if p_handoff_limit < 1 or p_demo_handoff_limit < 1 then
    perform public._fail('VT422', 'Time limits must be at least one minute.', 'A zero limit would raise alerts for everything.', 'Enter a larger number.');
  end if;
  v_prior := public._idem_begin(p_idempotency_key, 'settings');
  if v_prior is not null then return v_prior; end if;
  update public.settings set demo_mode = p_demo_mode, handoff_limit_minutes = p_handoff_limit,
    demo_handoff_limit_minutes = p_demo_handoff_limit, temp_min = p_temp_min, temp_max = p_temp_max, updated_at = now()
  where id = 1;
  return public._idem_put(p_idempotency_key, 'settings', jsonb_build_object('ok', true, 'message', 'Settings saved.'));
end $$;

-- ===== 005_alerts_status_rls.sql =====
-- Time based alerts, plain status lines, row level security, grants and realtime.

create or replace function public._limits()
returns table(handoff interval, transit interval, silent interval)
language sql stable security definer set search_path = public as $$
  select make_interval(mins => case when demo_mode then demo_handoff_limit_minutes else handoff_limit_minutes end),
         make_interval(mins => case when demo_mode then demo_transit_limit_minutes else transit_limit_minutes end),
         make_interval(mins => case when demo_mode then demo_location_silent_minutes else location_silent_minutes end)
  from public.settings where id = 1;
$$;

create or replace function public.scan_alerts()
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    perform public._require_role(array['nurse', 'courier', 'lab', 'supervisor']);
  end if;
  return public._scan_alerts();
end $$;

create or replace function public._scan_alerts()
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_lim record; v_raised int := 0; v_resolved int := 0; n int;
begin
  select * into v_lim from public._limits();

  -- Sender recorded, receiver silent past the limit.
  insert into public.exceptions (specimen_id, kind, ref, title, detail)
  select s.id, 'unconfirmed_handoff', x.leg,
    format('%s: %s not confirmed', s.code, case x.leg when 'centre_to_courier' then 'courier pickup' else 'lab receipt' end),
    format('%s at %s. The other side has not confirmed for %s minutes. The limit is %s minutes.',
      public._event_label(e.event_type), public._local_time(e.device_time),
      floor(extract(epoch from now() - e.device_time) / 60)::int, extract(epoch from v_lim.handoff)::int / 60)
  from public.specimens s
  cross join (values ('centre_to_courier', 'dispatched', 'picked_up'), ('courier_to_lab', 'delivered', 'received')) as x(leg, sender, receiver)
  join public.custody_events e on e.specimen_id = s.id and e.event_type = x.sender
  join public.event_state st on st.event_id = e.id and st.state = 'applied'
  where s.stage in ('registered', 'in_transit', 'at_lab')
    and now() - e.device_time > v_lim.handoff
    and (public._applied(s.id, x.receiver)).id is null
  on conflict do nothing;
  get diagnostics n = row_count; v_raised := v_raised + n;

  -- Receiver recorded, sender missing past the limit.
  insert into public.exceptions (specimen_id, kind, ref, title, detail)
  select s.id, 'unconfirmed_handoff', x.leg || ':sender',
    format('%s: %s missing', s.code, case x.leg when 'centre_to_courier' then 'centre send record' else 'courier handover record' end),
    format('%s at %s, but the other side never recorded its part. Waiting for %s minutes.',
      public._event_label(e.event_type), public._local_time(e.device_time), floor(extract(epoch from now() - e.device_time) / 60)::int)
  from public.specimens s
  cross join (values ('centre_to_courier', 'dispatched', 'picked_up'), ('courier_to_lab', 'delivered', 'received')) as x(leg, sender, receiver)
  join public.custody_events e on e.specimen_id = s.id and e.event_type = x.receiver
  join public.event_state st on st.event_id = e.id and st.state in ('applied', 'waiting')
  where s.stage in ('registered', 'in_transit', 'at_lab')
    and now() - e.device_time > v_lim.handoff
    and not exists (select 1 from public.custody_events e2 where e2.specimen_id = s.id and e2.event_type = x.sender)
  on conflict do nothing;
  get diagnostics n = row_count; v_raised := v_raised + n;

  -- Picked up but not received within the transit limit.
  insert into public.exceptions (specimen_id, kind, ref, title, detail)
  select s.id, 'delayed_transit', '', format('%s: delayed in transit', s.code),
    format('Picked up at %s and not received after %s minutes. The limit is %s minutes.', public._local_time(e.device_time),
      floor(extract(epoch from now() - e.device_time) / 60)::int, extract(epoch from v_lim.transit)::int / 60)
  from public.specimens s
  join public.custody_events e on e.specimen_id = s.id and e.event_type = 'picked_up'
  join public.event_state st on st.event_id = e.id and st.state = 'applied'
  where s.stage in ('registered', 'in_transit') and now() - e.device_time > v_lim.transit
    and (public._applied(s.id, 'received')).id is null
  on conflict do nothing;
  get diagnostics n = row_count; v_raised := v_raised + n;

  -- Courier location silent during a real trip.
  insert into public.exceptions (courier_id, kind, ref, title, detail)
  select t.courier_id, 'location_silent', t.id::text, format('%s: location silent', coalesce(p.full_name, 'Courier')),
    format('No location for %s minutes during an active trip. The limit is %s minutes.',
      floor(extract(epoch from now() - coalesce(l.last_at, t.started_at)) / 60)::int, extract(epoch from v_lim.silent)::int / 60)
  from public.trips t
  left join public.profiles p on p.id = t.courier_id
  left join lateral (select max(recorded_at) as last_at from public.courier_locations c where c.trip_id = t.id) l on true
  where t.status = 'active' and not t.simulated and now() - coalesce(l.last_at, t.started_at) > v_lim.silent
  on conflict do nothing;
  get diagnostics n = row_count; v_raised := v_raised + n;

  -- Close alerts whose cause is gone.
  update public.exceptions x set status = 'resolved', resolved_at = now(), resolution_note = 'Confirmed by both sides.'
  from public.handoffs h
  where x.status = 'open' and x.kind = 'unconfirmed_handoff' and h.specimen_id = x.specimen_id
    and h.leg = split_part(x.ref, ':', 1) and h.confirmed;
  get diagnostics n = row_count; v_resolved := v_resolved + n;
  update public.exceptions x set status = 'resolved', resolved_at = now(), resolution_note = 'Received by the lab.'
  where x.status = 'open' and x.kind = 'delayed_transit' and (public._applied(x.specimen_id, 'received')).id is not null;
  get diagnostics n = row_count; v_resolved := v_resolved + n;
  update public.exceptions x set status = 'resolved', resolved_at = now(), resolution_note = 'Specimen closed.'
  from public.specimens s
  where x.status = 'open' and x.kind in ('unconfirmed_handoff', 'delayed_transit') and s.id = x.specimen_id
    and s.stage in ('rejected', 'reassigned', 'duplicate');
  get diagnostics n = row_count; v_resolved := v_resolved + n;

  return jsonb_build_object('raised', v_raised, 'resolved', v_resolved, 'at', now());
end $$;

-- Plain status line for a specimen: Verified, Waiting or Problem, and why.
create or replace function public.specimen_status(p_specimen uuid, out label text, out reason text)
language plpgsql stable security definer set search_path = public as $$
declare
  v public.specimens; v_txt text; v_rc public.recollections; v_w public.custody_events;
begin
  select * into v from public.specimens where id = p_specimen;
  if v.id is null then label := 'Problem'; reason := 'Specimen not found.'; return; end if;
  if v.stage = 'duplicate' then
    label := 'Problem';
    reason := format('Recorded twice. This copy is linked to %s and will not move on its own.', (select code from public.specimens where id = v.duplicate_of));
    return;
  end if;
  if v.stage = 'reassigned' then
    label := 'Problem';
    reason := format('Moved to another lab as %s. Follow the new record.', (select code from public.specimens where id = v.superseded_by));
    return;
  end if;
  if v.stage = 'rejected' then
    select * into v_rc from public.recollections where specimen_id = v.id;
    label := 'Problem';
    reason := format('Rejected by the lab: %s. ', coalesce(v_rc.reason, 'see timeline')) || case
      when v.superseded_by is not null and v_rc.status = 'collected' then format('Collected again as %s.', (select code from public.specimens where id = v.superseded_by))
      when v.superseded_by is not null then format('Reassigned as %s.', (select code from public.specimens where id = v.superseded_by))
      when v_rc.status = 'open' then 'A recollection is requested from the centre.'
      else 'It can never be reported.' end;
    return;
  end if;
  select summary into v_txt from public.conflicts where specimen_id = v.id and status = 'open' order by created_at limit 1;
  if v_txt is not null then
    label := 'Problem'; reason := 'Two records disagree. ' || v_txt || ' A supervisor needs to choose.'; return;
  end if;
  select title into v_txt from public.exceptions where specimen_id = v.id and status = 'open' order by created_at limit 1;
  if v_txt is not null then
    label := 'Problem'; reason := v_txt || '. A supervisor needs to check it.'; return;
  end if;
  if v.stage = 'authorised' then
    label := 'Verified'; reason := 'Report authorised. Every handoff was confirmed by both sides and the record checks out.'; return;
  end if;
  if v.stage = 'tested' then
    label := 'Verified'; reason := 'Every handoff confirmed and the result is in. Ready for report sign off.'; return;
  end if;
  select e.* into v_w from public.custody_events e join public.event_state s on s.event_id = e.id
  where e.specimen_id = v.id and s.state = 'waiting' order by e.step limit 1;
  if v_w.id is not null then
    label := 'Waiting'; reason := format('Waiting for an earlier step. %s arrived before the step that comes before it.', public._event_label(v_w.event_type)); return;
  end if;
  label := 'Waiting';
  reason := case v.stage
    when 'registered' then case when (public._applied(v.id, 'dispatched')).id is not null
      then 'Sent by the centre. Waiting for the courier to confirm pickup.' else 'Registered. Waiting for the centre to send it.' end
    when 'in_transit' then case when (public._applied(v.id, 'delivered')).id is not null
      then 'Handed over by the courier. Waiting for the lab to confirm receipt.' else 'With the courier. Waiting for delivery to the lab.' end
    when 'at_lab' then 'At the lab. Waiting for the lab to accept or reject it.'
    when 'accepted' then 'Accepted by the lab. Waiting for the test result.'
    else 'In progress.' end;
end $$;

create or replace view public.specimen_board with (security_invoker = true) as
select s.*, o.name as origin_name, o.code as origin_code, l.name as lab_name, l.code as lab_code,
  st.label as status_label, st.reason as status_reason,
  (select count(*) from public.exceptions x where x.specimen_id = s.id and x.status = 'open')::int as open_alerts,
  (select count(*) from public.conflicts c where c.specimen_id = s.id and c.status = 'open')::int as open_conflicts,
  (select code from public.specimens d where d.id = s.duplicate_of) as duplicate_of_code,
  (select code from public.specimens d where d.id = s.parent_id) as parent_code,
  (select code from public.specimens d where d.id = s.superseded_by) as superseded_by_code
from public.specimens s
join public.facilities o on o.id = s.origin_id
join public.facilities l on l.id = s.lab_id
cross join lateral public.specimen_status(s.id) st;

-- Row level security: reads by role, no direct writes for anyone.
alter table public.facilities enable row level security;
alter table public.profiles enable row level security;
alter table public.settings enable row level security;
alter table public.stage_transitions enable row level security;
alter table public.specimens enable row level security;
alter table public.custody_events enable row level security;
alter table public.event_state enable row level security;
alter table public.handoffs enable row level security;
alter table public.exceptions enable row level security;
alter table public.conflicts enable row level security;
alter table public.recollections enable row level security;
alter table public.reports enable row level security;
alter table public.trips enable row level security;
alter table public.courier_locations enable row level security;
alter table public.action_keys enable row level security;

create or replace function public.can_see_specimen(p_specimen uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.specimens s join public.profiles p on p.id = auth.uid()
    where s.id = p_specimen and (
      p.role = 'supervisor'
      or (p.role = 'nurse' and s.origin_id = p.facility_id)
      or (p.role = 'lab' and s.lab_id = p.facility_id)
      or (p.role = 'courier' and (s.courier_id = p.id or s.stage in ('registered', 'in_transit')))
    ));
$$;

drop policy if exists read_facilities on public.facilities;
create policy read_facilities on public.facilities for select to authenticated using (true);
drop policy if exists read_profiles on public.profiles;
create policy read_profiles on public.profiles for select to authenticated using (true);
drop policy if exists read_settings on public.settings;
create policy read_settings on public.settings for select to authenticated using (true);
drop policy if exists read_transitions on public.stage_transitions;
create policy read_transitions on public.stage_transitions for select to authenticated using (true);
drop policy if exists read_specimens on public.specimens;
create policy read_specimens on public.specimens for select to authenticated using (public.can_see_specimen(id));
drop policy if exists read_events on public.custody_events;
create policy read_events on public.custody_events for select to authenticated using (public.can_see_specimen(specimen_id));
drop policy if exists read_event_state on public.event_state;
create policy read_event_state on public.event_state for select to authenticated using (public.can_see_specimen(specimen_id));
drop policy if exists read_handoffs on public.handoffs;
create policy read_handoffs on public.handoffs for select to authenticated using (public.can_see_specimen(specimen_id));
drop policy if exists read_exceptions on public.exceptions;
create policy read_exceptions on public.exceptions for select to authenticated using (
  (specimen_id is not null and public.can_see_specimen(specimen_id))
  or courier_id = auth.uid() or public.current_app_role() = 'supervisor');
drop policy if exists read_conflicts on public.conflicts;
create policy read_conflicts on public.conflicts for select to authenticated using (public.can_see_specimen(specimen_id));
drop policy if exists read_recollections on public.recollections;
create policy read_recollections on public.recollections for select to authenticated using (public.can_see_specimen(specimen_id));
drop policy if exists read_reports on public.reports;
create policy read_reports on public.reports for select to authenticated using (public.can_see_specimen(specimen_id));
drop policy if exists read_trips on public.trips;
create policy read_trips on public.trips for select to authenticated using (true);
drop policy if exists read_locations on public.courier_locations;
create policy read_locations on public.courier_locations for select to authenticated using (true);
-- action_keys: no policy, so no client access at all.

-- Grants: read only for signed in users, nothing for anonymous visitors.
revoke all on all tables in schema public from anon, authenticated;
grant select on public.facilities, public.profiles, public.settings, public.stage_transitions, public.specimens,
  public.custody_events, public.event_state, public.handoffs, public.exceptions, public.conflicts,
  public.recollections, public.reports, public.trips, public.courier_locations, public.specimen_board to authenticated;
revoke all on all sequences in schema public from anon, authenticated;

-- ===== 006_seed_and_reset.sql =====
-- Demo data (fictional only) and the supervisor reset.

create or replace function public._seed_ev(p_spec uuid, p_type text, p_actor uuid, p_role text, p_at timestamptz, p_payload jsonb default '{}'::jsonb)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
begin
  perform 1 from public.specimens where id = p_spec for update;
  return public._ingest(p_spec, p_type, p_actor, p_role, p_at, p_payload, 'seed-' || gen_random_uuid());
end $$;

create or replace function public._seed_reg(
  p_actor uuid, p_origin text, p_lab text, p_patient text, p_test text, p_collected timestamptz,
  p_volume numeric default 3, p_recollection_of uuid default null
) returns uuid language plpgsql security definer set search_path = public, extensions as $$
declare v jsonb;
begin
  v := public._register(p_actor, 'nurse', (select id from public.facilities where code = p_origin), p_patient, p_test, p_collected,
    (select id from public.facilities where code = p_lab), p_volume, p_recollection_of, null, p_collected + interval '2 minutes',
    'seed-' || gen_random_uuid());
  return (v->>'specimen_id')::uuid;
end $$;

create or replace function public._seed_demo()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  n uuid; k uuid; l uuid; s uuid; t timestamptz := now();
  v1 uuid; v2 uuid; v3 uuid; v4 uuid; v5 uuid; v6 uuid; v7 uuid; v8 uuid; v9 uuid; v10 uuid; v11 uuid; v12 uuid; v13 uuid; v14 uuid;
begin
  select id into n from public.profiles where role = 'nurse' order by full_name limit 1;
  select id into k from public.profiles where role = 'courier' order by full_name limit 1;
  select id into l from public.profiles where role = 'lab' order by full_name limit 1;
  select id into s from public.profiles where role = 'supervisor' order by full_name limit 1;
  if n is null or k is null or l is null or s is null then
    perform public._fail('VT422', 'Demo accounts are missing.', 'The seed needs one account for each role.', 'Run npm run seed first.');
  end if;

  -- 1. Clean journey, report authorised
  v1 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-1001', 'Malaria smear', t - interval '6 hours');
  perform public._seed_ev(v1, 'dispatched', n, 'nurse', t - interval '5 hours 50 minutes', '{"temp_c": 5.1}');
  perform public._seed_ev(v1, 'picked_up', k, 'courier', t - interval '5 hours 46 minutes', '{"temp_c": 5.0}');
  perform public._seed_ev(v1, 'delivered', k, 'courier', t - interval '4 hours 32 minutes', '{"temp_c": 4.8}');
  perform public._seed_ev(v1, 'received', l, 'lab', t - interval '4 hours 30 minutes', '{"temp_c": 4.9}');
  perform public._seed_ev(v1, 'accepted', l, 'lab', t - interval '4 hours 20 minutes');
  perform public._seed_ev(v1, 'result_recorded', l, 'lab', t - interval '3 hours', '{"result": "Negative. No malaria parasites seen."}');
  insert into public.reports (specimen_id, status, decided_by, chain_head)
  values (v1, 'authorised', s, (select hash from public.custody_events where specimen_id = v1 order by seq desc limit 1));
  perform public._seed_ev(v1, 'report_authorised', s, 'supervisor', t - interval '2 hours 40 minutes', '{"result": "Negative. No malaria parasites seen."}');

  -- 2. Tested, ready for sign off
  v2 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-1002', 'Complete blood count', t - interval '5 hours');
  perform public._seed_ev(v2, 'dispatched', n, 'nurse', t - interval '4 hours 50 minutes', '{"temp_c": 4.6}');
  perform public._seed_ev(v2, 'picked_up', k, 'courier', t - interval '4 hours 45 minutes', '{"temp_c": 4.7}');
  perform public._seed_ev(v2, 'delivered', k, 'courier', t - interval '3 hours 40 minutes', '{"temp_c": 5.2}');
  perform public._seed_ev(v2, 'received', l, 'lab', t - interval '3 hours 38 minutes', '{"temp_c": 5.3}');
  perform public._seed_ev(v2, 'accepted', l, 'lab', t - interval '3 hours 30 minutes');
  perform public._seed_ev(v2, 'result_recorded', l, 'lab', t - interval '1 hour', '{"result": "Haemoglobin 11.2 g/dL. White cells and platelets in normal range."}');

  -- 3. Sent by the centre, pickup never confirmed
  v3 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-1003', 'TB sputum', t - interval '3 hours 30 minutes');
  perform public._seed_ev(v3, 'dispatched', n, 'nurse', t - interval '3 hours', '{"temp_c": 6.2}');

  -- 4. Rejected for too little blood, then a stale result arrives and is refused
  v4 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-1004', 'Complete blood count', t - interval '7 hours', 0.4);
  perform public._seed_ev(v4, 'dispatched', n, 'nurse', t - interval '6 hours 50 minutes', '{"temp_c": 5.0}');
  perform public._seed_ev(v4, 'picked_up', k, 'courier', t - interval '6 hours 45 minutes', '{"temp_c": 5.1}');
  perform public._seed_ev(v4, 'delivered', k, 'courier', t - interval '5 hours 40 minutes', '{"temp_c": 5.4}');
  perform public._seed_ev(v4, 'received', l, 'lab', t - interval '5 hours 38 minutes', '{"temp_c": 5.5}');
  perform public._seed_ev(v4, 'rejected', l, 'lab', t - interval '5 hours 30 minutes', '{"reason": "too_little_blood", "reason_label": "Too little blood", "note": "Only 0.4 ml in the tube."}');
  perform public._seed_ev(v4, 'result_recorded', l, 'lab', t - interval '5 hours 10 minutes', '{"result": "Haemoglobin 12.0 g/dL.", "note": "Synced late from an offline tablet."}');

  -- 5. Conflict: lab receipt time is earlier than the centre send time
  v5 := public._seed_reg(n, 'C-VAL', 'L-PAN', 'PT-1005', 'Dengue NS1', t - interval '2 hours 30 minutes');
  perform public._seed_ev(v5, 'dispatched', n, 'nurse', t - interval '2 hours', '{"temp_c": 5.8}');
  perform public._seed_ev(v5, 'picked_up', k, 'courier', t - interval '1 hour 55 minutes', '{"temp_c": 5.9}');
  perform public._seed_ev(v5, 'delivered', k, 'courier', t - interval '50 minutes', '{"temp_c": 6.1}');
  perform public._seed_ev(v5, 'received', l, 'lab', t - interval '2 hours 20 minutes', '{"temp_c": 6.0, "note": "Lab tablet clock may be wrong."}');

  -- 6 and 7. Same patient, test and window recorded at two centres
  v6 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-2201', 'HIV screening', t - interval '90 minutes');
  v7 := public._seed_reg(n, 'C-CAN', 'L-MAR', 'PT-2201', 'HIV screening', t - interval '80 minutes');

  -- 8. Warm specimen at the lab
  v8 := public._seed_reg(n, 'C-VAL', 'L-PAN', 'PT-1008', 'Blood glucose', t - interval '4 hours');
  perform public._seed_ev(v8, 'dispatched', n, 'nurse', t - interval '3 hours 50 minutes', '{"temp_c": 6.0}');
  perform public._seed_ev(v8, 'picked_up', k, 'courier', t - interval '3 hours 45 minutes', '{"temp_c": 11.5, "note": "Cool box lid was loose."}');
  perform public._seed_ev(v8, 'delivered', k, 'courier', t - interval '2 hours 20 minutes', '{"temp_c": 10.8}');
  perform public._seed_ev(v8, 'received', l, 'lab', t - interval '2 hours 18 minutes', '{"temp_c": 10.6}');

  -- 9. On the road right now (simulated route on the map)
  v9 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-1009', 'Malaria smear', t - interval '40 minutes');
  perform public._seed_ev(v9, 'dispatched', n, 'nurse', t - interval '22 minutes', '{"temp_c": 4.9}');
  perform public._seed_ev(v9, 'picked_up', k, 'courier', t - interval '20 minutes', '{"temp_c": 5.0}');
  insert into public.trips (courier_id, simulated, status, origin_id, lab_id, started_at)
  values (null, true, 'active', (select id from public.facilities where code = 'C-PER'), (select id from public.facilities where code = 'L-PAN'), t - interval '20 minutes');

  -- 10 and 11. Rejected as too warm, collected again
  v10 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-1010', 'Dengue NS1', t - interval '26 hours');
  perform public._seed_ev(v10, 'dispatched', n, 'nurse', t - interval '25 hours 50 minutes', '{"temp_c": 7.5}');
  perform public._seed_ev(v10, 'picked_up', k, 'courier', t - interval '25 hours 45 minutes', '{"temp_c": 7.9}');
  perform public._seed_ev(v10, 'delivered', k, 'courier', t - interval '24 hours 10 minutes', '{"temp_c": 9.4}');
  perform public._seed_ev(v10, 'received', l, 'lab', t - interval '24 hours 8 minutes', '{"temp_c": 9.6}');
  perform public._seed_ev(v10, 'rejected', l, 'lab', t - interval '24 hours', '{"reason": "too_warm", "reason_label": "Too warm"}');
  update public.exceptions set status = 'resolved', resolved_by = s, resolved_at = t - interval '23 hours', resolution_note = 'Handled by rejection and recollection.'
  where specimen_id = v10 and status = 'open';
  v11 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-1010', 'Dengue NS1', t - interval '45 minutes', 3, v10);

  -- 12. Out of order: lab receipt arrived before the courier handover record
  v12 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-1012', 'TB sputum', t - interval '2 hours');
  perform public._seed_ev(v12, 'dispatched', n, 'nurse', t - interval '1 hour 40 minutes', '{"temp_c": 5.2}');
  perform public._seed_ev(v12, 'picked_up', k, 'courier', t - interval '1 hour 36 minutes', '{"temp_c": 5.3}');
  perform public._seed_ev(v12, 'received', l, 'lab', t - interval '12 minutes', '{"temp_c": 5.6}');

  -- 13. Fresh, ready to send
  v13 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-1013', 'Blood glucose', t - interval '15 minutes');

  -- 14. At the lab, waiting for accept or reject
  v14 := public._seed_reg(n, 'C-PER', 'L-PAN', 'PT-1014', 'Malaria smear', t - interval '3 hours');
  perform public._seed_ev(v14, 'dispatched', n, 'nurse', t - interval '2 hours 50 minutes', '{"temp_c": 4.4}');
  perform public._seed_ev(v14, 'picked_up', k, 'courier', t - interval '2 hours 46 minutes', '{"temp_c": 4.5}');
  perform public._seed_ev(v14, 'delivered', k, 'courier', t - interval '25 minutes', '{"temp_c": 5.0}');
  perform public._seed_ev(v14, 'received', l, 'lab', t - interval '23 minutes', '{"temp_c": 5.1}');

  perform public._scan_alerts();
  return jsonb_build_object('ok', true, 'specimens', (select count(*) from public.specimens), 'message', 'Demo data is ready.');
end $$;

create or replace function public.reset_demo()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    perform public._require_role(array['supervisor']);
  end if;
  perform set_config('veritrail.reset', 'on', true);
  truncate public.courier_locations, public.trips, public.action_keys, public.reports, public.recollections,
    public.conflicts, public.exceptions, public.handoffs, public.event_state, public.custody_events, public.specimens;
  perform setval('public.specimen_code_seq', 1001, false);
  update public.settings set demo_mode = true, updated_at = now() where id = 1;
  v := public._seed_demo();
  perform set_config('veritrail.reset', 'off', true);
  return v || jsonb_build_object('message', 'Demo data was reset. Everyone sees the fresh data now.');
end $$;

-- ===== 007_grants_realtime.sql =====
-- Function grants and realtime. Run last.

-- Only public actions are callable by signed in users. Internal helpers start with an underscore.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if left(f.proname, 1) <> '_' then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;

-- Server side access for the seed script and server routes (service role only).
grant usage on schema public to service_role, authenticated;
grant all on all tables in schema public to service_role;
grant all on all sequences in schema public to service_role;
grant execute on all functions in schema public to service_role;

-- Tables the screens watch live.
do $$
declare t text;
begin
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    create publication supabase_realtime;
  end if;
  foreach t in array array['specimens', 'custody_events', 'event_state', 'handoffs', 'exceptions', 'conflicts',
                           'recollections', 'reports', 'trips', 'courier_locations', 'settings'] loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = t) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;

-- ===== 008_rename_facilities.sql =====
-- Rename the demo facilities on databases created before the new names.
-- Codes move with the rows, so every specimen keeps its links.
-- Running 002 again on an old database adds unused rows with the new codes first, so drop those.
delete from public.facilities where code = 'C-PER' and exists (select 1 from public.facilities where code = 'C-MAN');
delete from public.facilities where code = 'C-VAL' and exists (select 1 from public.facilities where code = 'C-SAN');
update public.facilities set code = 'C-PER', name = 'Pernem Rural Health Centre', town = 'Pernem', lat = 15.7213, lng = 73.7972
where code = 'C-MAN';
update public.facilities set code = 'C-VAL', name = 'Valpoi Community Health Centre', town = 'Valpoi', lat = 15.5326, lng = 74.1363
where code = 'C-SAN';
update public.facilities set name = 'Panaji Regional Diagnostic Lab' where code = 'L-PAN';

-- ===== 009_match_sample_data.sql =====
-- Make the demo match sample-data/veritrail_sample_data.json, which is the source of truth.
-- Renames the facilities, allows the extra test types, treats late steps as Waiting
-- (temperature and duplicates stay Problem), and loads the demo specimens from that file.

-- Facility codes, names and positions from the file. Rows keep their ids, so every link stays.
do $$
declare r record; v_old uuid; v_new uuid;
begin
  for r in select * from (values
    ('C-PER', 'CEN-PERNEM', 'Pernem Rural Health Centre', 'centre', 'Pernem', 15.7186, 73.7975),
    ('C-VAL', 'CEN-SATTARI', 'Valpoi Primary Health Centre', 'centre', 'Valpoi', 15.532, 74.138),
    ('C-CAN', 'CEN-CANACONA', 'Canacona Community Clinic', 'centre', 'Canacona', 15.0105, 74.048),
    ('L-PAN', 'LAB-PANAJI', 'Panaji Regional Diagnostic Lab', 'lab', 'Panaji', 15.4989, 73.8278),
    ('L-MAR', 'LAB-MARGAO', 'Margao District Lab', 'lab', 'Margao', 15.275, 73.958)
  ) as v(old_code, new_code, name, kind, town, lat, lng) loop
    -- If both the old and the new code exist, move every link to the old row and drop the copy.
    select id into v_old from public.facilities where code = r.old_code;
    select id into v_new from public.facilities where code = r.new_code;
    if v_old is not null and v_new is not null then
      update public.profiles set facility_id = v_old where facility_id = v_new;
      update public.specimens set origin_id = v_old where origin_id = v_new;
      update public.specimens set lab_id = v_old where lab_id = v_new;
      update public.trips set origin_id = v_old where origin_id = v_new;
      update public.trips set lab_id = v_old where lab_id = v_new;
      delete from public.facilities where id = v_new;
    end if;
    update public.facilities set code = r.new_code where code = r.old_code;
    insert into public.facilities (code, name, kind, town, lat, lng)
    values (r.new_code, r.name, r.kind, r.town, r.lat, r.lng)
    on conflict (code) do update set name = excluded.name, kind = excluded.kind, town = excluded.town, lat = excluded.lat, lng = excluded.lng;
  end loop;
end $$;

-- One test list with no overlaps. Older rows are not rechecked; the reset replaces them.
alter table public.specimens drop constraint if exists specimens_test_type_check;
alter table public.specimens add constraint specimens_test_type_check check (test_type in (
  'Complete blood count', 'Malaria smear', 'Fasting blood sugar', 'HIV screening',
  'Widal test', 'TB sputum test', 'Haemoglobin', 'Dengue NS1')) not valid;

-- The demo file, stored by the seed script. Only the service role can read or write it.
create table if not exists public.demo_seed (
  id int primary key default 1 check (id = 1),
  data jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.demo_seed enable row level security;
revoke all on public.demo_seed from anon, authenticated;
grant all on public.demo_seed to service_role;

create or replace function public._register(
  p_actor uuid, p_role text, p_origin uuid, p_patient text, p_test text, p_collected timestamptz,
  p_lab uuid, p_volume numeric, p_recollection_of uuid, p_reassign_from uuid, p_device timestamptz, p_key text
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_patient text := upper(trim(coalesce(p_patient, '')));
  v_window tstzrange;
  v_orig public.specimens;
  v_old public.specimens;
  v_new public.specimens;
  v_lab public.facilities;
  v_parent uuid := coalesce(p_recollection_of, p_reassign_from);
begin
  if v_patient !~ '^[A-Z0-9-]{3,20}$' then
    perform public._fail('VT422', 'The patient code looks wrong.',
      'Use 3 to 20 capital letters, numbers or dashes, like PT-0042. Never type the patient name.', 'Fix the code and save again.');
  end if;
  if p_test not in ('Complete blood count', 'Malaria smear', 'Fasting blood sugar', 'HIV screening',
    'Widal test', 'TB sputum test', 'Haemoglobin', 'Dengue NS1') then
    perform public._fail('VT422', 'Pick a test from the list.', 'The test type was not recognised.', 'Choose one of the listed tests.');
  end if;
  select * into v_lab from public.facilities where id = p_lab;
  if v_lab.id is null or v_lab.kind <> 'lab' then
    perform public._fail('VT422', 'Pick a laboratory.', 'The selected destination is not a laboratory.', 'Choose a lab from the list.');
  end if;
  if p_origin is null then
    perform public._fail('VT422', 'Your account is not linked to a health centre.', 'Specimens are registered at a centre.', 'Ask a supervisor to link your account.');
  end if;
  if p_collected is null or p_collected > now() + interval '10 minutes' then
    perform public._fail('VT422', 'The collection time is in the future.', 'A specimen cannot be collected later than now.', 'Check the time on your phone and enter it again.');
  end if;
  if p_collected < now() - interval '7 days' then
    perform public._fail('VT422', 'The collection time is more than 7 days ago.', 'Samples that old cannot be registered.', 'Collect a new sample.');
  end if;

  perform pg_advisory_xact_lock(hashtextextended(v_patient || '|' || p_test, 11));
  v_window := tstzrange(p_collected - interval '2 hours', p_collected + interval '2 hours');

  if p_recollection_of is not null then
    select * into v_old from public.specimens where id = p_recollection_of for update;
    if v_old.id is null or v_old.stage <> 'rejected' then
      perform public._fail('VT422', 'Only a rejected specimen can be collected again.', 'The linked specimen is not rejected.', 'Open the recollection queue and pick a rejected specimen.');
    end if;
    if not exists (select 1 from public.recollections where specimen_id = p_recollection_of and status = 'open') then
      perform public._fail('VT409', format('%s already has a recollection.', v_old.code), 'The request is closed or was already collected.', 'Refresh the recollection queue.');
    end if;
    if v_old.patient_code <> v_patient or v_old.test_type <> p_test then
      perform public._fail('VT422', 'Patient code or test does not match the rejected specimen.', format('%s was for %s, %s.', v_old.code, v_old.patient_code, v_old.test_type), 'Use the same patient code and test.');
    end if;
  end if;

  select * into v_orig from public.specimens
  where patient_code = v_patient and test_type = p_test and duplicate_of is null
    and stage not in ('rejected', 'reassigned', 'duplicate') and collection_window && v_window
  order by created_at limit 1;

  begin
    insert into public.specimens (code, patient_code, test_type, volume_ml, collected_at, collection_window, origin_id, lab_id,
      stage, duplicate_of, parent_id, link_kind, created_by)
    values ('VT-' || nextval('public.specimen_code_seq'), v_patient, p_test, p_volume, p_collected, v_window, p_origin, p_lab,
      case when v_orig.id is null then 'registered' else 'duplicate' end, v_orig.id, v_parent,
      case when p_recollection_of is not null then 'recollection' when p_reassign_from is not null then 'reassignment' end, p_actor)
    returning * into v_new;
  exception when exclusion_violation then
    perform public._fail('VT409', 'Another record for this patient and test was saved at the same moment.',
      'Two people registered the same specimen at once.', 'Refresh and check the list before saving again.');
  end;

  perform public._ingest(v_new.id, 'registered', p_actor, p_role, coalesce(p_device, now()),
    jsonb_build_object('patient_code', v_patient, 'test_type', p_test, 'collected_at', p_collected, 'volume_ml', p_volume,
      'lab', v_lab.code, 'origin', (select code from public.facilities where id = p_origin),
      'recollection_of', (select code from public.specimens where id = p_recollection_of),
      'reassigned_from', (select code from public.specimens where id = p_reassign_from)), p_key);

  if v_orig.id is not null then
    perform public._ingest(v_new.id, 'duplicate_linked', p_actor, p_role, coalesce(p_device, now()),
      jsonb_build_object('original', v_orig.code), null);
    perform public._raise_alert(v_new.id, null, 'duplicate', v_orig.id::text,
      format('%s may be a duplicate of %s', v_new.code, v_orig.code),
      format('Same patient code, test and collection window as %s. Both records are kept and linked. Only the original moves on.', v_orig.code));
  end if;

  if p_recollection_of is not null then
    update public.recollections set status = 'collected', new_specimen_id = v_new.id, completed_at = now()
    where specimen_id = p_recollection_of;
    update public.specimens set superseded_by = v_new.id where id = p_recollection_of;
    perform public._ingest(p_recollection_of, 'recollected', p_actor, p_role, coalesce(p_device, now()),
      jsonb_build_object('new_code', v_new.code), null);
  end if;

  select * into v_new from public.specimens where id = v_new.id;
  return jsonb_build_object(
    'ok', true, 'specimen_id', v_new.id, 'code', v_new.code, 'version', v_new.version,
    'duplicate_of', v_orig.id, 'duplicate_of_code', v_orig.code,
    'message', case when v_orig.id is null then format('Specimen %s registered. Print the label and stick it on the tube.', v_new.code)
      else format('Saved as %s, but it looks like a duplicate of %s. Both records are kept and linked, and a supervisor will check it.', v_new.code, v_orig.code) end);
end $$;

create or replace function public.specimen_status(p_specimen uuid, out label text, out reason text)
language plpgsql stable security definer set search_path = public as $$
declare
  v public.specimens; v_txt text; v_rc public.recollections; v_w public.custody_events;
begin
  select * into v from public.specimens where id = p_specimen;
  if v.id is null then label := 'Problem'; reason := 'Specimen not found.'; return; end if;
  if v.stage = 'duplicate' then
    label := 'Problem';
    reason := format('Recorded twice. This copy is linked to %s and will not move on its own.', (select code from public.specimens where id = v.duplicate_of));
    return;
  end if;
  if v.stage = 'reassigned' then
    label := 'Problem';
    reason := format('Moved to another lab as %s. Follow the new record.', (select code from public.specimens where id = v.superseded_by));
    return;
  end if;
  if v.stage = 'rejected' then
    select * into v_rc from public.recollections where specimen_id = v.id;
    label := 'Problem';
    reason := format('Rejected by the lab: %s. ', coalesce(v_rc.reason, 'see timeline')) || case
      when v.superseded_by is not null and v_rc.status = 'collected' then format('Collected again as %s.', (select code from public.specimens where id = v.superseded_by))
      when v.superseded_by is not null then format('Reassigned as %s.', (select code from public.specimens where id = v.superseded_by))
      when v_rc.status = 'open' then 'A recollection is requested from the centre.'
      else 'It can never be reported.' end;
    return;
  end if;
  select summary into v_txt from public.conflicts where specimen_id = v.id and status = 'open' order by created_at limit 1;
  if v_txt is not null then
    label := 'Problem'; reason := 'Two records disagree. ' || v_txt || ' A supervisor needs to choose.'; return;
  end if;
  -- Temperature breaches and duplicates are problems. Late or silent steps are still waiting.
  select title into v_txt from public.exceptions where specimen_id = v.id and status = 'open' and kind in ('temperature', 'duplicate')
  order by created_at limit 1;
  if v_txt is not null then
    label := 'Problem'; reason := v_txt || '. A supervisor needs to check it.'; return;
  end if;
  if v.stage = 'authorised' then
    label := 'Verified'; reason := 'Report authorised. Every handoff was confirmed by both sides and the record checks out.'; return;
  end if;
  if v.stage = 'tested' then
    label := 'Verified'; reason := 'Every handoff confirmed and the result is in. Ready for report sign off.'; return;
  end if;
  select e.* into v_w from public.custody_events e join public.event_state s on s.event_id = e.id
  where e.specimen_id = v.id and s.state = 'waiting' order by e.step limit 1;
  if v_w.id is not null then
    label := 'Waiting'; reason := format('Waiting for an earlier step. %s arrived before the step that comes before it.', public._event_label(v_w.event_type)); return;
  end if;
  select title into v_txt from public.exceptions where specimen_id = v.id and status = 'open' order by created_at limit 1;
  if v_txt is not null then
    label := 'Waiting'; reason := v_txt || '. A supervisor is following it up.'; return;
  end if;
  label := 'Waiting';
  reason := case v.stage
    when 'registered' then case when (public._applied(v.id, 'dispatched')).id is not null
      then 'Sent by the centre. Waiting for the courier to confirm pickup.' else 'Registered. Waiting for the centre to send it.' end
    when 'in_transit' then case when (public._applied(v.id, 'delivered')).id is not null
      then 'Handed over by the courier. Waiting for the lab to confirm receipt.' else 'With the courier. Waiting for delivery to the lab.' end
    when 'at_lab' then 'At the lab. Waiting for the lab to accept or reject it.'
    when 'accepted' then 'Accepted by the lab. Waiting for the test result.'
    else 'In progress.' end;
end $$;

-- Loads the demo from the stored file. Minutes ago become real times at the moment it runs.
create or replace function public._seed_demo()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_data jsonb; t timestamptz := now(); n uuid; k uuid; l uuid; s uuid;
  sp jsonb; ev jsonb; v_id uuid; v_code text; v_num int; v_max int := 1000; v_reg int; v_pick int; v_disp int;
  v_type text; v_role text; v_actor uuid; v_payload jsonb; v_res jsonb; v_trip uuid; v_origin uuid; v_lab uuid;
begin
  select data into v_data from public.demo_seed where id = 1;
  if v_data is null then
    perform public._fail('VT422', 'The demo data file is not loaded.', 'The seed reads sample-data/veritrail_sample_data.json.', 'Run npm run seed first.');
  end if;
  select id into n from public.profiles where role = 'nurse' order by full_name limit 1;
  select id into k from public.profiles where role = 'courier' order by full_name limit 1;
  select id into l from public.profiles where role = 'lab' order by full_name limit 1;
  select id into s from public.profiles where role = 'supervisor' order by full_name limit 1;
  if n is null or k is null or l is null or s is null then
    perform public._fail('VT422', 'Demo accounts are missing.', 'The seed needs one account for each role.', 'Run npm run seed first.');
  end if;

  update public.settings set
    handoff_limit_minutes = coalesce((v_data#>>'{settings,handoff_time_limit_minutes}')::int, handoff_limit_minutes),
    demo_handoff_limit_minutes = coalesce((v_data#>>'{settings,demo_time_limit_minutes}')::int, demo_handoff_limit_minutes),
    temp_min = coalesce((v_data#>>'{settings,temp_min_c}')::numeric, temp_min),
    temp_max = coalesce((v_data#>>'{settings,temp_max_c}')::numeric, temp_max),
    updated_at = now()
  where id = 1;

  -- Oldest registration first, so originals exist before their duplicates and recollections.
  for sp in
    select x from jsonb_array_elements(v_data->'specimens') x
    order by (select (e->>'minutes_ago')::int from jsonb_array_elements(x->'events') e where e->>'type' = 'REGISTERED' limit 1) desc nulls last
  loop
    v_code := sp->>'code';
    v_num := substring(v_code from '[0-9]+$')::int;
    v_max := greatest(v_max, v_num);
    v_reg := coalesce((select (e->>'minutes_ago')::int from jsonb_array_elements(sp->'events') e where e->>'type' = 'REGISTERED' limit 1), 0);
    v_origin := (select id from public.facilities where code = sp->>'origin');
    v_lab := (select id from public.facilities where code = sp->>'lab');
    -- The file fixes each code, so the counter is set just before each registration.
    perform setval('public.specimen_code_seq', v_num, false);
    v_res := public._register(n, 'nurse', v_origin, sp->>'patient_code', sp->>'test_type', t - make_interval(mins => v_reg + 2),
      v_lab, 3, (select id from public.specimens where code = sp->>'linked_to'), null, t - make_interval(mins => v_reg),
      'seed-' || gen_random_uuid());
    v_id := (v_res->>'specimen_id')::uuid;
    if (select code from public.specimens where id = v_id) is distinct from v_code then
      perform public._fail('VT422', format('Seed code mismatch for %s.', v_code), 'The code counter was not where the file expects.', 'Run the seed again.');
    end if;

    for ev in select e from jsonb_array_elements(sp->'events') e where e->>'type' <> 'REGISTERED' loop
      v_type := lower(ev->>'type');
      v_role := ev->>'by';
      v_actor := case v_role when 'nurse' then n when 'courier' then k when 'lab' then l else s end;
      v_payload := '{}'::jsonb;
      if ev ? 'temp_c' then v_payload := v_payload || jsonb_build_object('temp_c', (ev->>'temp_c')::numeric); end if;
      if v_type = 'rejected' then
        v_payload := v_payload || jsonb_build_object('reason', lower(replace(ev->>'reason', ' ', '_')), 'reason_label', ev->>'reason');
      end if;
      if v_type = 'result_recorded' and not ev ? 'state' then
        v_payload := v_payload || jsonb_build_object('result', ev->>'note');
      elsif ev ? 'note' then
        v_payload := v_payload || jsonb_build_object('note', ev->>'note');
      end if;
      if v_type = 'report_authorised' then
        v_payload := v_payload || jsonb_build_object('result',
          (select payload->>'result' from public.custody_events where specimen_id = v_id and event_type = 'result_recorded' order by seq desc limit 1));
        insert into public.reports (specimen_id, status, decided_by, chain_head)
        values (v_id, 'authorised', s, (select hash from public.custody_events where specimen_id = v_id order by seq desc limit 1));
      end if;
      perform public._seed_ev(v_id, v_type, v_actor, v_role,
        t - make_interval(mins => coalesce(ev->>'device_minutes_ago', ev->>'minutes_ago')::int), v_payload);
    end loop;

    -- A courier who went quiet: a real trip whose last location is old.
    if sp ? 'courier_last_seen' then
      v_disp := coalesce((select (e->>'minutes_ago')::int from jsonb_array_elements(sp->'events') e where e->>'type' = 'DISPATCHED' limit 1), v_reg);
      insert into public.trips (courier_id, simulated, status, origin_id, lab_id, started_at)
      values (k, false, 'active', v_origin, v_lab, t - make_interval(mins => v_disp)) returning id into v_trip;
      insert into public.courier_locations (trip_id, courier_id, lat, lng, recorded_at, idempotency_key)
      values (v_trip, k, (sp#>>'{courier_last_seen,0}')::double precision, (sp#>>'{courier_last_seen,1}')::double precision,
        t - make_interval(mins => coalesce((sp->>'courier_last_seen_minutes_ago')::int, 0)), 'seed-' || gen_random_uuid());
    end if;
    -- The healthy trip shown live on the map.
    if sp ? 'map_demo_route' then
      v_pick := coalesce((select (e->>'minutes_ago')::int from jsonb_array_elements(sp->'events') e where e->>'type' = 'PICKED_UP' limit 1), 0);
      insert into public.trips (courier_id, simulated, status, origin_id, lab_id, started_at)
      values (null, true, 'active', v_origin, v_lab, t - make_interval(mins => v_pick));
    end if;
  end loop;

  perform setval('public.specimen_code_seq', v_max + 1, false);
  perform public._scan_alerts();
  -- A rejected sample that was collected again is handled; its old alerts are closed.
  update public.exceptions set status = 'resolved', resolved_by = s, resolved_at = t, resolution_note = 'Handled by rejection and recollection.'
  where status = 'open' and specimen_id in (
    select id from public.specimens where code in (select x->>'code' from jsonb_array_elements(v_data->'specimens') x where x ? 'recollection_spec'));
  return jsonb_build_object('ok', true, 'specimens', (select count(*) from public.specimens), 'message', 'Demo data is ready.');
end $$;

-- ===== 010_verify_after_break.sql =====
-- Tamper evidence: once an entry fails, every later entry is reported as a broken link,
-- because each hash includes the one before it. Used by the real check and the tamper demo copy.

create or replace function public._verify_rows(p_rows jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare
  r jsonb; v_idx int := 0; v_expected_prev text := repeat('0', 64); v_computed text;
  v_link boolean; v_hash boolean; v_after boolean; v_state text; v_ok boolean := true; v_first int; v_out jsonb := '[]'::jsonb;
begin
  for r in select value from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_idx := v_idx + 1;
    v_computed := public._event_hash(r->>'prev_hash', (r->>'specimen_id')::uuid, (r->>'seq')::int, r->>'event_type',
      (r->>'actor_id')::uuid, r->>'actor_role', (r->>'device_time')::timestamptz, (r->>'server_time')::timestamptz, r->'payload');
    v_link := (r->>'prev_hash') = v_expected_prev and (r->>'seq')::int = v_idx;
    v_hash := v_computed = (r->>'hash');
    -- Each hash covers the one before it, so nothing after the first bad entry can be trusted.
    v_after := v_first is not null;
    v_state := case when not v_hash then 'changed' when not v_link or v_after then 'broken_link' else 'ok' end;
    if v_state <> 'ok' then
      v_ok := false;
      if v_first is null then v_first := (r->>'seq')::int; end if;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'seq', (r->>'seq')::int, 'event_type', r->>'event_type', 'label', public._event_label(r->>'event_type'),
      'link_ok', v_link and not v_after, 'hash_ok', v_hash, 'ok', v_state = 'ok', 'state', v_state,
      'stored_hash', r->>'hash', 'computed_hash', v_computed, 'payload', r->'payload', 'device_time', r->>'device_time'));
    v_expected_prev := r->>'hash';
  end loop;
  return jsonb_build_object('ok', v_ok, 'checked', v_idx, 'first_bad_seq', v_first, 'rows', v_out);
end $$;

-- ===== 011_demo_accounts.sql =====
-- Demo accounts: every fictional demo user is marked, so they can be found and removed in one step.
-- demo_key names the account in the demo file (nurse, lab, nurse.valpoi and so on).

alter table public.profiles add column if not exists is_demo boolean not null default false;
alter table public.profiles add column if not exists demo_key text;
create unique index if not exists profiles_demo_key_key on public.profiles (demo_key) where demo_key is not null;

-- Loads the demo from the stored file. Minutes ago become real times at the moment it runs.
create or replace function public._seed_demo()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_data jsonb; t timestamptz := now(); n uuid; k uuid; l uuid; s uuid;
  sp jsonb; ev jsonb; v_id uuid; v_code text; v_num int; v_max int := 1000; v_reg int; v_pick int; v_disp int;
  v_type text; v_role text; v_actor uuid; v_payload jsonb; v_res jsonb; v_trip uuid; v_origin uuid; v_lab uuid;
begin
  select data into v_data from public.demo_seed where id = 1;
  if v_data is null then
    perform public._fail('VT422', 'The demo data file is not loaded.', 'The seed reads sample-data/veritrail_sample_data.json.', 'Run npm run seed first.');
  end if;
  -- The four named role accounts act in the demo story, not the extra per facility accounts.
  select id into n from public.profiles where role = 'nurse' order by (demo_key = 'nurse') desc nulls last, full_name limit 1;
  select id into k from public.profiles where role = 'courier' order by (demo_key = 'courier') desc nulls last, full_name limit 1;
  select id into l from public.profiles where role = 'lab' order by (demo_key = 'lab') desc nulls last, full_name limit 1;
  select id into s from public.profiles where role = 'supervisor' order by (demo_key = 'supervisor') desc nulls last, full_name limit 1;
  if n is null or k is null or l is null or s is null then
    perform public._fail('VT422', 'Demo accounts are missing.', 'The seed needs one account for each role.', 'Run npm run seed first.');
  end if;

  update public.settings set
    handoff_limit_minutes = coalesce((v_data#>>'{settings,handoff_time_limit_minutes}')::int, handoff_limit_minutes),
    demo_handoff_limit_minutes = coalesce((v_data#>>'{settings,demo_time_limit_minutes}')::int, demo_handoff_limit_minutes),
    temp_min = coalesce((v_data#>>'{settings,temp_min_c}')::numeric, temp_min),
    temp_max = coalesce((v_data#>>'{settings,temp_max_c}')::numeric, temp_max),
    updated_at = now()
  where id = 1;

  -- Oldest registration first, so originals exist before their duplicates and recollections.
  for sp in
    select x from jsonb_array_elements(v_data->'specimens') x
    order by (select (e->>'minutes_ago')::int from jsonb_array_elements(x->'events') e where e->>'type' = 'REGISTERED' limit 1) desc nulls last
  loop
    v_code := sp->>'code';
    v_num := substring(v_code from '[0-9]+$')::int;
    v_max := greatest(v_max, v_num);
    v_reg := coalesce((select (e->>'minutes_ago')::int from jsonb_array_elements(sp->'events') e where e->>'type' = 'REGISTERED' limit 1), 0);
    v_origin := (select id from public.facilities where code = sp->>'origin');
    v_lab := (select id from public.facilities where code = sp->>'lab');
    -- The file fixes each code, so the counter is set just before each registration.
    perform setval('public.specimen_code_seq', v_num, false);
    v_res := public._register(n, 'nurse', v_origin, sp->>'patient_code', sp->>'test_type', t - make_interval(mins => v_reg + 2),
      v_lab, 3, (select id from public.specimens where code = sp->>'linked_to'), null, t - make_interval(mins => v_reg),
      'seed-' || gen_random_uuid());
    v_id := (v_res->>'specimen_id')::uuid;
    if (select code from public.specimens where id = v_id) is distinct from v_code then
      perform public._fail('VT422', format('Seed code mismatch for %s.', v_code), 'The code counter was not where the file expects.', 'Run the seed again.');
    end if;

    for ev in select e from jsonb_array_elements(sp->'events') e where e->>'type' <> 'REGISTERED' loop
      v_type := lower(ev->>'type');
      v_role := ev->>'by';
      v_actor := case v_role when 'nurse' then n when 'courier' then k when 'lab' then l else s end;
      v_payload := '{}'::jsonb;
      if ev ? 'temp_c' then v_payload := v_payload || jsonb_build_object('temp_c', (ev->>'temp_c')::numeric); end if;
      if v_type = 'rejected' then
        v_payload := v_payload || jsonb_build_object('reason', lower(replace(ev->>'reason', ' ', '_')), 'reason_label', ev->>'reason');
      end if;
      if v_type = 'result_recorded' and not ev ? 'state' then
        v_payload := v_payload || jsonb_build_object('result', ev->>'note');
      elsif ev ? 'note' then
        v_payload := v_payload || jsonb_build_object('note', ev->>'note');
      end if;
      if v_type = 'report_authorised' then
        v_payload := v_payload || jsonb_build_object('result',
          (select payload->>'result' from public.custody_events where specimen_id = v_id and event_type = 'result_recorded' order by seq desc limit 1));
        insert into public.reports (specimen_id, status, decided_by, chain_head)
        values (v_id, 'authorised', s, (select hash from public.custody_events where specimen_id = v_id order by seq desc limit 1));
      end if;
      perform public._seed_ev(v_id, v_type, v_actor, v_role,
        t - make_interval(mins => coalesce(ev->>'device_minutes_ago', ev->>'minutes_ago')::int), v_payload);
    end loop;

    -- A courier who went quiet: a real trip whose last location is old.
    if sp ? 'courier_last_seen' then
      v_disp := coalesce((select (e->>'minutes_ago')::int from jsonb_array_elements(sp->'events') e where e->>'type' = 'DISPATCHED' limit 1), v_reg);
      insert into public.trips (courier_id, simulated, status, origin_id, lab_id, started_at)
      values (k, false, 'active', v_origin, v_lab, t - make_interval(mins => v_disp)) returning id into v_trip;
      insert into public.courier_locations (trip_id, courier_id, lat, lng, recorded_at, idempotency_key)
      values (v_trip, k, (sp#>>'{courier_last_seen,0}')::double precision, (sp#>>'{courier_last_seen,1}')::double precision,
        t - make_interval(mins => coalesce((sp->>'courier_last_seen_minutes_ago')::int, 0)), 'seed-' || gen_random_uuid());
    end if;
    -- The healthy trip shown live on the map.
    if sp ? 'map_demo_route' then
      v_pick := coalesce((select (e->>'minutes_ago')::int from jsonb_array_elements(sp->'events') e where e->>'type' = 'PICKED_UP' limit 1), 0);
      insert into public.trips (courier_id, simulated, status, origin_id, lab_id, started_at)
      values (null, true, 'active', v_origin, v_lab, t - make_interval(mins => v_pick));
    end if;
  end loop;

  perform setval('public.specimen_code_seq', v_max + 1, false);
  perform public._scan_alerts();
  -- A rejected sample that was collected again is handled; its old alerts are closed.
  update public.exceptions set status = 'resolved', resolved_by = s, resolved_at = t, resolution_note = 'Handled by rejection and recollection.'
  where status = 'open' and specimen_id in (
    select id from public.specimens where code in (select x->>'code' from jsonb_array_elements(v_data->'specimens') x where x ? 'recollection_spec'));
  return jsonb_build_object('ok', true, 'specimens', (select count(*) from public.specimens), 'message', 'Demo data is ready.');
end $$;

-- ===== 012_supervisor_codes.sql =====
-- Real supervisors confirm every sign in with a 6 digit code from an authenticator app.
-- Demo accounts are exempt. Until the code is confirmed, a real supervisor has no supervisor powers.

-- Who confirmed a code, failed one, or set one up. Written only by the server.
create table if not exists public.auth_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  event text not null check (event in ('enrolled', 'code_ok', 'code_failed', 'locked')),
  at timestamptz not null default now()
);
create index if not exists auth_log_user_at on public.auth_log (user_id, at desc);
alter table public.auth_log enable row level security;
revoke all on public.auth_log from anon, authenticated;
grant all on public.auth_log to service_role;

-- True when this profile may use its role now: anyone but a real supervisor, or a real
-- supervisor whose session was confirmed with an authenticator code.
create or replace function public._code_ok(p public.profiles)
returns boolean language sql stable security definer set search_path = public as $$
  select p.role <> 'supervisor' or p.is_demo or coalesce(auth.jwt()->>'aal', '') = 'aal2'
$$;

create or replace function public.current_app_role()
returns text language sql stable security definer set search_path = public as $$
  select case when public._code_ok(p) then p.role end from public.profiles p where p.id = auth.uid()
$$;

create or replace function public._require_role(p_roles text[])
returns public.profiles language plpgsql stable security definer set search_path = public as $$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  if not found then
    perform public._fail('VT401', 'You are not signed in.', 'This action needs a signed in VeriTrail account.', 'Sign in again and retry.');
  end if;
  if not (v.role = any(p_roles)) then
    perform public._fail('VT403', 'This action is not allowed for your role.',
      format('You are signed in as %s. Only %s can do this.', v.role, array_to_string(p_roles, ' or ')),
      'Ask the right team member to do it, or sign in with the correct role.');
  end if;
  if not public._code_ok(v) then
    perform public._fail('VT403', 'Confirm your authenticator code first.',
      'Supervisors confirm every sign in with a 6 digit code.', 'Open the code screen and enter the code from your app.');
  end if;
  return v;
end $$;

create or replace function public.can_see_specimen(p_specimen uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.specimens s join public.profiles p on p.id = auth.uid()
    where s.id = p_specimen and (
      (p.role = 'supervisor' and public._code_ok(p))
      or (p.role = 'nurse' and s.origin_id = p.facility_id)
      or (p.role = 'lab' and s.lab_id = p.facility_id)
      or (p.role = 'courier' and (s.courier_id = p.id or s.stage in ('registered', 'in_transit')))
    ));
$$;

-- ===== 013_tamper_value.sql =====
-- The tamper demo changes the copied temperature to 6.4 C, so the before and after values read clearly.
-- It still runs on a copy and never changes the real record.

create or replace function public.tamper_demo(p_specimen uuid, p_seq int default null)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v_rows jsonb; v_seq int; v_idx int; v_row jsonb; v_field text; v_before text; v_after text;
begin
  perform public._require_role(array['nurse', 'courier', 'lab', 'supervisor']);
  v_rows := public._chain_rows(p_specimen);
  if jsonb_array_length(v_rows) < 2 then
    perform public._fail('VT422', 'This journey is too short for the demo.', 'The tamper demo needs at least two events.', 'Pick a specimen with more steps.');
  end if;
  v_seq := coalesce(p_seq, (select (x->>'seq')::int from jsonb_array_elements(v_rows) x where x->'payload' ? 'temp_c' order by (x->>'seq')::int limit 1), 2);
  v_idx := v_seq - 1;
  v_row := v_rows->v_idx;
  if v_row is null then
    perform public._fail('VT422', 'That entry does not exist.', 'The chosen step number is outside the journey.', 'Pick another step.');
  end if;
  if v_row->'payload' ? 'temp_c' then
    -- The copy reads 6.4 C, as in the design, or 7.4 C if the real value is already 6.4 C.
    v_field := 'temp_c'; v_before := v_row->'payload'->>'temp_c';
    v_after := case when (v_before)::numeric = 6.4 then '7.4' else '6.4' end;
    v_row := jsonb_set(v_row, '{payload,temp_c}', to_jsonb(v_after::numeric));
  else
    v_field := 'device_time'; v_before := v_row->>'device_time';
    v_after := ((v_row->>'device_time')::timestamptz - interval '45 minutes')::text;
    v_row := jsonb_set(v_row, '{device_time}', to_jsonb(v_after));
  end if;
  v_rows := jsonb_set(v_rows, array[v_idx::text], v_row);
  return public._verify_rows(v_rows) || jsonb_build_object(
    'tampered_seq', v_seq, 'field', v_field, 'before', v_before, 'after', v_after,
    'note', 'This check ran on a copy. The real record was not changed.');
end $$;
