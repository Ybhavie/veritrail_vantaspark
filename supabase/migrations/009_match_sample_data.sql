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
