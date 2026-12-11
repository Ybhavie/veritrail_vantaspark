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
