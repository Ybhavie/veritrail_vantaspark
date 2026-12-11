-- Bundles: a nurse packs several tubes into one bundle with one code. The courier scans it once,
-- couriers can relay it to each other with both sides confirming, and the lab ticks off each tube.
-- Every tube keeps its own chain entries. Missing or extra tubes raise alerts.

create sequence if not exists public.bundle_code_seq start 1001;
create table if not exists public.bundles (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('BN-' || nextval('public.bundle_code_seq')::text),
  origin_id uuid not null references public.facilities(id),
  lab_id uuid not null references public.facilities(id),
  status text not null default 'packed' check (status in ('packed', 'in_transit', 'at_lab', 'checked')),
  holder_id uuid references public.profiles(id),
  temp_c numeric,
  created_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create table if not exists public.bundle_items (
  bundle_id uuid not null references public.bundles(id) on delete cascade,
  specimen_id uuid not null unique references public.specimens(id) on delete cascade,
  status text not null default 'packed' check (status in ('packed', 'received', 'missing')),
  primary key (bundle_id, specimen_id)
);
create table if not exists public.bundle_relays (
  id uuid primary key default gen_random_uuid(),
  bundle_id uuid not null references public.bundles(id) on delete cascade,
  from_courier uuid references public.profiles(id),
  to_courier uuid not null references public.profiles(id),
  place text not null check (length(trim(place)) between 2 and 80),
  status text not null check (status in ('offered', 'waiting', 'done')),
  handed_at timestamptz,
  taken_at timestamptz,
  created_at timestamptz not null default now()
);
do $$
declare t text;
begin
  foreach t in array array['bundles', 'bundle_items', 'bundle_relays'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
grant usage on sequence public.bundle_code_seq to service_role;

-- Relay steps are chain entries on every tube.
alter table public.custody_events drop constraint if exists custody_events_event_type_check;
alter table public.custody_events add constraint custody_events_event_type_check check (event_type in (
  'registered', 'dispatched', 'picked_up', 'delivered', 'received',
  'accepted', 'rejected', 'result_recorded', 'report_authorised', 'report_blocked',
  'conflict_resolved', 'exception_resolved', 'reassigned', 'duplicate_linked', 'recollection_requested', 'recollected',
  'relay_handed', 'relay_taken'));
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
    when 'relay_handed' then 'Handed to another courier' when 'relay_taken' then 'Taken over by another courier'
    else p_type end
$$;

alter table public.exceptions drop constraint if exists exceptions_kind_check;
alter table public.exceptions add constraint exceptions_kind_check check (kind in
  ('unconfirmed_handoff', 'delayed_transit', 'temperature', 'duplicate', 'location_silent', 'patient_mismatch',
   'late_sample', 'same_day', 'tube_mismatch', 'missing_tube', 'extra_tube'));

-- The demo reset also clears bundles.
create or replace function public.reset_demo()
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    perform public._require_role(array['supervisor']);
  end if;
  perform set_config('veritrail.reset', 'on', true);
  truncate public.bundle_relays, public.bundle_items, public.bundles,
    public.courier_locations, public.trips, public.action_keys, public.reports, public.recollections,
    public.conflicts, public.exceptions, public.handoffs, public.event_state, public.custody_events, public.specimens;
  perform setval('public.specimen_code_seq', 1001, false);
  update public.settings set demo_mode = true, updated_at = now() where id = 1;
  v := public._seed_demo();
  perform set_config('veritrail.reset', 'off', true);
  return v || jsonb_build_object('message', 'Demo data was reset. Everyone sees the fresh data now.');
end $$;

create or replace function public._bundle(p_code text)
returns public.bundles language plpgsql stable security definer set search_path = public as $$
declare b public.bundles;
begin
  select * into b from public.bundles where code = upper(trim(coalesce(p_code, '')));
  if b.id is null then
    perform public._fail('VT404', 'No bundle has this code.', 'The code may be mistyped.', 'Read the code on the bundle label again.');
  end if;
  return b;
end $$;

-- The nurse packs registered tubes for one lab. Each tube is sent with the same cool box reading.
create or replace function public.pack_bundle(p_specimens uuid[], p_lab uuid, p_temp_c numeric, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; b public.bundles; s uuid; v public.specimens; v_res jsonb;
begin
  v_actor := public._require_role(array['nurse']);
  v_prior := public._idem_begin(p_idempotency_key, 'pack');
  if v_prior is not null then return v_prior; end if;
  if coalesce(array_length(p_specimens, 1), 0) = 0 then
    perform public._fail('VT422', 'Pick at least one tube.', 'A bundle needs tubes.', 'Tick the tubes to pack.');
  end if;
  if p_temp_c is null then
    perform public._fail('VT422', 'Enter the cool box temperature.', 'The bundle is sent with one reading.', 'Read the thermometer and try again.');
  end if;
  foreach s in array p_specimens loop
    select * into v from public.specimens where id = s;
    if v.id is null or v.origin_id is distinct from v_actor.facility_id or v.lab_id is distinct from p_lab or v.stage <> 'registered' then
      perform public._fail('VT422', format('%s cannot go in this bundle.', coalesce(v.code, 'A tube')),
        'Every tube must be registered at your centre, not sent yet, and going to the same lab.', 'Untick it and try again.');
    end if;
    if exists (select 1 from public.bundle_items where specimen_id = s) then
      perform public._fail('VT409', format('%s is already in a bundle.', v.code), 'A tube goes in one bundle only.', 'Untick it and try again.');
    end if;
  end loop;
  insert into public.bundles (origin_id, lab_id, temp_c, created_by) values (v_actor.facility_id, p_lab, p_temp_c, v_actor.id) returning * into b;
  foreach s in array p_specimens loop
    insert into public.bundle_items (bundle_id, specimen_id) values (b.id, s);
    v_res := public.record_handoff(s, 'dispatched', p_idempotency_key || ':' || s::text, null, p_temp_c, format('Packed in bundle %s', b.code));
  end loop;
  return public._idem_put(p_idempotency_key, 'pack', jsonb_build_object('ok', true, 'code', b.code, 'bundle_id', b.id,
    'message', format('Bundle %s packed with %s tubes. Print the bundle label.', b.code, array_length(p_specimens, 1))));
end $$;

-- One scan picks up every tube in the bundle. A second scan changes nothing.
create or replace function public.pickup_bundle(p_code text, p_temp_c numeric, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; b public.bundles; i record; n int := 0; v_res jsonb;
begin
  v_actor := public._require_role(array['courier']);
  v_prior := public._idem_begin(p_idempotency_key, 'pickup_bundle');
  if v_prior is not null then return v_prior; end if;
  b := public._bundle(p_code);
  select * into b from public.bundles where id = b.id for update;
  if b.status <> 'packed' then
    return public._idem_put(p_idempotency_key, 'pickup_bundle', jsonb_build_object('ok', true, 'code', b.code,
      'message', format('Bundle %s was already picked up. Nothing changed.', b.code)));
  end if;
  if p_temp_c is null then
    perform public._fail('VT422', 'Enter the cool box temperature.', 'Pick up needs one reading for the bundle.', 'Read the thermometer and try again.');
  end if;
  for i in select specimen_id from public.bundle_items where bundle_id = b.id loop
    v_res := public.record_handoff(i.specimen_id, 'picked_up', p_idempotency_key || ':' || i.specimen_id::text, null, p_temp_c, format('Bundle %s', b.code));
    n := n + 1;
  end loop;
  update public.bundles set status = 'in_transit', holder_id = v_actor.id, temp_c = p_temp_c where id = b.id;
  return public._idem_put(p_idempotency_key, 'pickup_bundle', jsonb_build_object('ok', true, 'code', b.code,
    'message', format('Picked up bundle %s with %s tubes.', b.code, n)));
end $$;

-- A relay completes only when both couriers have confirmed, in either order.
create or replace function public._complete_relay(p_relay uuid)
returns void language plpgsql security definer set search_path = public as $$
declare r public.bundle_relays; b public.bundles; i record;
begin
  select * into r from public.bundle_relays where id = p_relay for update;
  select * into b from public.bundles where id = r.bundle_id for update;
  update public.bundle_relays set status = 'done' where id = r.id;
  update public.bundles set holder_id = r.to_courier where id = b.id;
  for i in select specimen_id from public.bundle_items where bundle_id = b.id loop
    perform 1 from public.specimens where id = i.specimen_id for update;
    perform public._ingest(i.specimen_id, 'relay_handed', r.from_courier, 'courier', r.handed_at,
      jsonb_build_object('bundle', b.code, 'place', r.place, 'to', (select full_name from public.profiles where id = r.to_courier)), null);
    perform public._ingest(i.specimen_id, 'relay_taken', r.to_courier, 'courier', r.taken_at,
      jsonb_build_object('bundle', b.code, 'place', r.place, 'from', (select full_name from public.profiles where id = r.from_courier)), null);
    update public.specimens set courier_id = r.to_courier where id = i.specimen_id;
  end loop;
end $$;

create or replace function public.relay_bundle(p_code text, p_to uuid, p_place text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; b public.bundles; r public.bundle_relays;
begin
  v_actor := public._require_role(array['courier']);
  v_prior := public._idem_begin(p_idempotency_key, 'relay');
  if v_prior is not null then return v_prior; end if;
  b := public._bundle(p_code);
  if b.status <> 'in_transit' or b.holder_id is distinct from v_actor.id then
    perform public._fail('VT403', 'You are not carrying this bundle.', 'Only the courier holding a bundle can hand it on.', 'Check the bundle code.');
  end if;
  if p_to = v_actor.id or not exists (select 1 from public.profiles where id = p_to and role = 'courier') then
    perform public._fail('VT422', 'Pick another courier.', 'A relay goes to a different courier.', 'Choose who takes the bundle.');
  end if;
  if length(trim(coalesce(p_place, ''))) < 2 then
    perform public._fail('VT422', 'Name the meeting point.', 'Every relay records where it happened.', 'Type the place and try again.');
  end if;
  select * into r from public.bundle_relays where bundle_id = b.id and status = 'waiting' and to_courier = p_to order by created_at desc limit 1;
  if r.id is not null then
    update public.bundle_relays set from_courier = v_actor.id, handed_at = now() where id = r.id;
    perform public._complete_relay(r.id);
    return public._idem_put(p_idempotency_key, 'relay', jsonb_build_object('ok', true,
      'message', format('Bundle %s handed over. Both of you have confirmed.', b.code)));
  end if;
  insert into public.bundle_relays (bundle_id, from_courier, to_courier, place, status, handed_at)
  values (b.id, v_actor.id, p_to, trim(p_place), 'offered', now());
  return public._idem_put(p_idempotency_key, 'relay', jsonb_build_object('ok', true,
    'message', format('Waiting for the other courier to confirm they took bundle %s.', b.code)));
end $$;

create or replace function public.take_bundle(p_code text, p_place text, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; b public.bundles; r public.bundle_relays;
begin
  v_actor := public._require_role(array['courier']);
  v_prior := public._idem_begin(p_idempotency_key, 'take');
  if v_prior is not null then return v_prior; end if;
  b := public._bundle(p_code);
  if b.status <> 'in_transit' or b.holder_id = v_actor.id then
    perform public._fail('VT422', 'This bundle cannot be taken over.', 'It is not on the road, or you already carry it.', 'Check the bundle code.');
  end if;
  select * into r from public.bundle_relays where bundle_id = b.id and status = 'offered' and to_courier = v_actor.id order by created_at desc limit 1;
  if r.id is not null then
    update public.bundle_relays set taken_at = now() where id = r.id;
    perform public._complete_relay(r.id);
    return public._idem_put(p_idempotency_key, 'take', jsonb_build_object('ok', true,
      'message', format('You now carry bundle %s. Both of you have confirmed.', b.code)));
  end if;
  -- The other courier has not confirmed yet. Held as waiting; nothing moves until they do.
  if not exists (select 1 from public.bundle_relays where bundle_id = b.id and status = 'waiting' and to_courier = v_actor.id) then
    insert into public.bundle_relays (bundle_id, to_courier, place, status, taken_at)
    values (b.id, v_actor.id, coalesce(nullif(trim(p_place), ''), 'Not named'), 'waiting', now());
  end if;
  return public._idem_put(p_idempotency_key, 'take', jsonb_build_object('ok', true,
    'message', format('Waiting for the courier carrying bundle %s to confirm the handover.', b.code)));
end $$;

create or replace function public.deliver_bundle(p_code text, p_temp_c numeric, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; b public.bundles; i record; v_res jsonb;
begin
  v_actor := public._require_role(array['courier']);
  v_prior := public._idem_begin(p_idempotency_key, 'deliver_bundle');
  if v_prior is not null then return v_prior; end if;
  b := public._bundle(p_code);
  if b.status <> 'in_transit' or b.holder_id is distinct from v_actor.id then
    perform public._fail('VT403', 'You are not carrying this bundle.', 'Only the courier holding it can hand it to the lab.', 'Check the bundle code.');
  end if;
  for i in select specimen_id from public.bundle_items where bundle_id = b.id loop
    v_res := public.record_handoff(i.specimen_id, 'delivered', p_idempotency_key || ':' || i.specimen_id::text, null, p_temp_c, format('Bundle %s', b.code));
  end loop;
  update public.bundles set status = 'at_lab', temp_c = coalesce(p_temp_c, temp_c) where id = b.id;
  return public._idem_put(p_idempotency_key, 'deliver_bundle', jsonb_build_object('ok', true, 'message', format('Bundle %s handed to the lab.', b.code)));
end $$;

-- The lab ticks the tubes it holds. Tubes not ticked are missing; codes not in the bundle are extra.
create or replace function public.check_bundle(p_code text, p_received uuid[], p_extra text[], p_temp_c numeric, p_idempotency_key text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; b public.bundles; i record; n_exp int; n_got int := 0; v_missing text[] := '{}';
  v_x text; v_xs public.specimens; v_res jsonb;
begin
  v_actor := public._require_role(array['lab']);
  v_prior := public._idem_begin(p_idempotency_key, 'check_bundle');
  if v_prior is not null then return v_prior; end if;
  b := public._bundle(p_code);
  if b.lab_id is distinct from v_actor.facility_id then
    perform public._fail('VT403', 'This bundle is going to another lab.', 'Only the destination lab can check it.', 'Check the bundle code.');
  end if;
  if b.status = 'checked' then
    return public._idem_put(p_idempotency_key, 'check_bundle', jsonb_build_object('ok', true, 'message', format('Bundle %s was already checked. Nothing changed.', b.code)));
  end if;
  select count(*) into n_exp from public.bundle_items where bundle_id = b.id;
  for i in select bi.specimen_id, s.code from public.bundle_items bi join public.specimens s on s.id = bi.specimen_id where bi.bundle_id = b.id order by s.code loop
    if i.specimen_id = any(coalesce(p_received, '{}')) then
      v_res := public.record_handoff(i.specimen_id, 'received', p_idempotency_key || ':' || i.specimen_id::text, null, p_temp_c, format('Bundle %s', b.code));
      update public.bundle_items set status = 'received' where bundle_id = b.id and specimen_id = i.specimen_id;
      n_got := n_got + 1;
    else
      update public.bundle_items set status = 'missing' where bundle_id = b.id and specimen_id = i.specimen_id;
      v_missing := v_missing || i.code;
    end if;
  end loop;
  if array_length(v_missing, 1) > 0 then
    for i in select bi.specimen_id from public.bundle_items bi where bi.bundle_id = b.id and bi.status = 'missing' loop
      perform public._raise_alert(i.specimen_id, b.holder_id, 'missing_tube', b.code,
        format('Bundle %s: expected %s, received %s, %s missing', b.code, n_exp, n_got, array_to_string(v_missing, ', ')),
        format('The lab did not find %s in bundle %s. Find the tube before anything else happens to it.', array_to_string(v_missing, ', '), b.code));
    end loop;
  end if;
  foreach v_x in array coalesce(p_extra, '{}') loop
    select * into v_xs from public.specimens where code = upper(trim(v_x));
    if v_xs.id is not null then
      perform public._raise_alert(v_xs.id, b.holder_id, 'extra_tube', b.code,
        format('Bundle %s had an extra tube, %s', b.code, v_xs.code), format('%s was not packed in bundle %s.', v_xs.code, b.code));
    end if;
  end loop;
  update public.bundles set status = 'checked' where id = b.id;
  return public._idem_put(p_idempotency_key, 'check_bundle', jsonb_build_object('ok', array_length(v_missing, 1) is null,
    'message', case when array_length(v_missing, 1) is null then format('All %s tubes in bundle %s received.', n_exp, b.code)
      else format('Expected %s, received %s, %s missing. An alert was raised.', n_exp, n_got, array_to_string(v_missing, ', ')) end));
end $$;

-- What each role may see of bundles. Couriers and labs get tube codes only, never patient details.
create or replace function public.my_bundles()
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  if v.id is null then return '[]'::jsonb; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'code', b.code, 'status', b.status, 'temp_c', b.temp_c,
      'origin', o.name, 'lab', l.name, 'holder', h.full_name, 'holder_id', b.holder_id, 'created_at', b.created_at,
      'tubes', (select jsonb_agg(jsonb_build_object('id', s.id, 'code', s.code, 'test', s.test_type, 'status', bi.status) order by s.code)
        from public.bundle_items bi join public.specimens s on s.id = bi.specimen_id where bi.bundle_id = b.id),
      'relay', (select jsonb_build_object('id', r.id, 'status', r.status, 'place', r.place, 'to', t.full_name, 'to_id', r.to_courier, 'from_id', r.from_courier)
        from public.bundle_relays r join public.profiles t on t.id = r.to_courier where r.bundle_id = b.id and r.status <> 'done' order by r.created_at desc limit 1))
      order by b.created_at desc)
    from public.bundles b join public.facilities o on o.id = b.origin_id join public.facilities l on l.id = b.lab_id
    left join public.profiles h on h.id = b.holder_id
    where v.role = 'supervisor' or v.role = 'courier'
      or (v.role = 'nurse' and b.origin_id = v.facility_id) or (v.role = 'lab' and b.lab_id = v.facility_id)), '[]'::jsonb);
end $$;

create or replace function public.list_couriers()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', full_name) order by full_name), '[]'::jsonb)
  from public.profiles where role = 'courier' and public.current_app_role() is not null
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.pack_bundle(uuid[], uuid, numeric, text)', 'public.pickup_bundle(text, numeric, text)',
    'public.relay_bundle(text, uuid, text, text)', 'public.take_bundle(text, text, text)',
    'public.deliver_bundle(text, numeric, text)', 'public.check_bundle(text, uuid[], text[], numeric, text)',
    'public.my_bundles()', 'public.list_couriers()'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
  foreach f in array array['public._bundle(text)', 'public._complete_relay(uuid)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
  end loop;
end $$;
