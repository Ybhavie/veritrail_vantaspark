-- Patients. Every specimen belongs to one patient with a permanent code, like PID-000123.
-- The name is never a key: two patients with the same name have two codes. Phone numbers stay on
-- the server; no page reads this table directly. The report gate also checks that the result names
-- the patient confirmed at collection.

create sequence if not exists public.patient_code_seq;
create table if not exists public.patients (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('PID-' || lpad(nextval('public.patient_code_seq')::text, 6, '0')),
  legacy_code text unique,
  full_name text not null check (length(trim(full_name)) between 2 and 80),
  age int check (age between 0 and 120),
  sex text check (sex in ('female', 'male', 'other')),
  village text check (length(village) <= 60),
  phone text check (length(phone) <= 30),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
alter table public.patients enable row level security;
revoke all on public.patients from anon, authenticated;
grant all on public.patients to service_role;
grant usage on sequence public.patient_code_seq to service_role;

alter table public.specimens add column if not exists patient_id uuid references public.patients(id);

-- Results recorded before this change carry no patient code and cannot be edited, because the chain
-- hash covers them. Only those older results are matched by the sample's own patient.
alter table public.settings add column if not exists patients_since timestamptz;
update public.settings set patients_since = coalesce(patients_since, now()) where id = 1;

-- A result naming another patient becomes an alert.
alter table public.exceptions drop constraint if exists exceptions_kind_check;
alter table public.exceptions add constraint exceptions_kind_check check (kind in
  ('unconfirmed_handoff', 'delayed_transit', 'temperature', 'duplicate', 'location_silent', 'patient_mismatch'));

-- Existing samples: each register code becomes a patient, and the sample is confirmed for that patient.
insert into public.patients (legacy_code, full_name)
select distinct s.patient_code, 'Demo patient ' || s.patient_code from public.specimens s
where s.patient_id is null and s.patient_code !~ '^PID-[0-9]{6}$'
on conflict (legacy_code) do nothing;
update public.specimens s set patient_id = p.id, patient_code = p.code
from public.patients p where s.patient_id is null and p.legacy_code = s.patient_code;

create or replace function public._register(
  p_actor uuid, p_role text, p_origin uuid, p_patient text, p_test text, p_collected timestamptz,
  p_lab uuid, p_volume numeric, p_recollection_of uuid, p_reassign_from uuid, p_device timestamptz, p_key text
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_patient text;
  v_pat public.patients;
  v_window tstzrange;
  v_orig public.specimens;
  v_old public.specimens;
  v_new public.specimens;
  v_lab public.facilities;
  v_parent uuid := coalesce(p_recollection_of, p_reassign_from);
begin
  -- Every specimen needs a confirmed patient code. The name is never used as a key.
  select * into v_pat from public.patients
  where code = upper(trim(coalesce(p_patient, ''))) or legacy_code = upper(trim(coalesce(p_patient, ''))) limit 1;
  if v_pat.id is null then
    perform public._fail('VT422', 'Confirm the patient code first.',
      'No patient has this code. Find the patient by code or name, or create a new patient to get a code.', 'Pick or create the patient, then save again.');
  end if;
  v_patient := v_pat.code;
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
    insert into public.specimens (code, patient_code, patient_id, test_type, volume_ml, collected_at, collection_window, origin_id, lab_id,
      stage, duplicate_of, parent_id, link_kind, created_by)
    values ('VT-' || nextval('public.specimen_code_seq'), v_patient, v_pat.id, p_test, p_volume, p_collected, v_window, p_origin, p_lab,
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

  -- Patients from the demo file, matched by their register code. Rerunning keeps their PID codes.
  insert into public.patients (legacy_code, full_name, age, sex, village, phone)
  select p->>'code', p->>'name', (p->>'age')::int, p->>'sex', p->>'village', p->>'phone'
  from jsonb_array_elements(coalesce(v_data->'patients', '[]'::jsonb)) p
  on conflict (legacy_code) do update set full_name = excluded.full_name, age = excluded.age, sex = excluded.sex,
    village = excluded.village, phone = excluded.phone;
  insert into public.patients (legacy_code, full_name)
  select distinct x->>'patient_code', 'Demo patient ' || (x->>'patient_code')
  from jsonb_array_elements(v_data->'specimens') x
  on conflict (legacy_code) do nothing;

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
        v_payload := v_payload || jsonb_build_object('result', ev->>'note',
          'patient_code', coalesce(ev->>'patient_code_on_tube', (select patient_code from public.specimens where id = v_id)));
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

-- The old result function had no patient code. Replace it so there is only one.
drop function if exists public.record_result(uuid, text, text, int, timestamptz);
create or replace function public.record_result(
  p_specimen uuid, p_result text, p_idempotency_key text, p_expected_version int, p_device_time timestamptz default null,
  p_patient_code text default null
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; v_spec public.specimens; v_res jsonb; v_tube text; v_match boolean;
begin
  v_actor := public._require_role(array['lab']);
  if p_expected_version is null then
    perform public._fail('VT422', 'The page is out of date.', 'Results need the version you were looking at.', 'Refresh the page and try again.');
  end if;
  if length(trim(coalesce(p_result, ''))) < 2 or length(p_result) > 500 then
    perform public._fail('VT422', 'Write the result.', 'The result must be between 2 and 500 characters.', 'Type the result and save again.');
  end if;
  v_tube := upper(trim(coalesce(p_patient_code, '')));
  if v_tube = '' then
    perform public._fail('VT422', 'Enter the patient code on the tube.', 'Each result must name the patient it belongs to.', 'Read the code on the tube label and save again.');
  end if;
  v_prior := public._idem_begin(p_idempotency_key, 'result');
  if v_prior is not null then return v_prior; end if;
  v_spec := public._lock_specimen(p_specimen, p_expected_version);
  if v_spec.lab_id is distinct from v_actor.facility_id then
    perform public._fail('VT403', 'This specimen belongs to another lab.', 'Only the destination lab can record its result.', 'Check the code.');
  end if;
  v_res := public._ingest(p_specimen, 'result_recorded', v_actor.id, v_actor.role, coalesce(p_device_time, now()),
    jsonb_build_object('result', trim(p_result), 'patient_code', v_tube), p_idempotency_key);
  -- A result for another patient is kept in the record, raised as an alert and can never be reported.
  v_match := exists (select 1 from public.patients p where p.id = v_spec.patient_id and v_tube in (p.code, p.legacy_code));
  if not v_match then
    perform public._raise_alert(p_specimen, null, 'patient_mismatch', v_tube,
      format('%s result names patient %s', v_spec.code, v_tube),
      format('The sample was collected for %s. The result names %s. The report is blocked until a supervisor checks it.', v_spec.patient_code, v_tube));
  end if;
  select * into v_spec from public.specimens where id = p_specimen;
  return public._idem_put(p_idempotency_key, 'result', public._result_message(v_spec, v_res, 'Test result'));
end $$;

create or replace function public._report_gate(p_specimen uuid)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v public.specimens; h1 boolean; h2 boolean; acc boolean; rej public.custody_events; res boolean;
  n_exc int; n_conf int; v_chain boolean; v_checks jsonb := '[]'::jsonb; v_ok boolean := true; v_reasons text[] := '{}';
  v_auth boolean; v_res_ev public.custody_events; v_pmatch boolean;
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
  v_res_ev := public._applied(p_specimen, 'result_recorded');
  v_pmatch := v_res_ev.id is not null and (
    exists (select 1 from public.patients p
      where p.id = v.patient_id and upper(coalesce(v_res_ev.payload->>'patient_code', '')) in (p.code, p.legacy_code))
    or (not v_res_ev.payload ? 'patient_code'
      and v_res_ev.server_time < (select patients_since from public.settings where id = 1)));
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
    jsonb_build_object('key', 'patient', 'label', 'Result names the patient confirmed at collection', 'ok', v_pmatch,
      'detail', case when v_res_ev.id is null then 'No result to compare yet.'
        when not v_pmatch then format('The result names %s, but the sample was collected for %s.', coalesce(v_res_ev.payload->>'patient_code', 'no patient'), v.patient_code)
        else null end),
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

-- Every specimen now has a patient. New ones cannot be saved without one.
alter table public.specimens alter column patient_id set not null;

-- Find a patient by exact code, or by name. Never returns the phone number.
create or replace function public.find_patients(p_query text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_q text := trim(coalesce(p_query, ''));
begin
  perform public._require_role(array['nurse', 'supervisor']);
  if length(v_q) < 2 then
    perform public._fail('VT422', 'Type at least 2 letters or the full code.', 'Search needs a name or a patient code.', 'Type more and search again.');
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('code', p.code, 'name', p.full_name, 'age', p.age, 'sex', p.sex, 'village', p.village,
      'same_name', (select count(*) from public.patients q where lower(q.full_name) = lower(p.full_name))) order by p.full_name, p.code)
    from (select * from public.patients
      where upper(v_q) in (code, legacy_code) or full_name ilike '%' || replace(replace(v_q, '%', ''), '_', '') || '%'
      order by full_name, code limit 10) p), '[]'::jsonb);
end $$;

-- Create a patient and issue a new code. The nurse then confirms the specimen with that code.
create or replace function public.create_patient(p_full_name text, p_age int, p_sex text, p_village text, p_phone text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_actor public.profiles; v public.patients;
begin
  v_actor := public._require_role(array['nurse', 'supervisor']);
  if length(trim(coalesce(p_full_name, ''))) < 2 then
    perform public._fail('VT422', 'Enter the patient name.', 'A new patient needs a name of at least 2 letters.', 'Type the name and save again.');
  end if;
  if p_age is null or p_age not between 0 and 120 then
    perform public._fail('VT422', 'Enter the age in years.', 'Age helps tell apart patients with the same name.', 'Type the age and save again.');
  end if;
  if p_sex is null or p_sex not in ('female', 'male', 'other') then
    perform public._fail('VT422', 'Pick the sex.', 'Choose female, male or other.', 'Pick one and save again.');
  end if;
  if length(trim(coalesce(p_village, ''))) < 2 then
    perform public._fail('VT422', 'Enter the village.', 'The village helps tell apart patients with the same name.', 'Type the village and save again.');
  end if;
  insert into public.patients (full_name, age, sex, village, phone, created_by)
  values (trim(p_full_name), p_age, p_sex, trim(p_village), nullif(trim(coalesce(p_phone, '')), ''), v_actor.id)
  returning * into v;
  return jsonb_build_object('ok', true, 'code', v.code, 'name', v.full_name, 'age', v.age, 'sex', v.sex, 'village', v.village,
    'message', format('New patient %s created. Use this code for every sample.', v.code));
end $$;

-- The patient on a specimen, as each role may see it. Name only for the centre nurse and supervisor.
create or replace function public.specimen_patient(p_specimen uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare v_role text; p public.patients;
begin
  v_role := public.current_app_role();
  if v_role is null or not public.can_see_specimen(p_specimen) then return null; end if;
  select pt.* into p from public.patients pt join public.specimens s on s.patient_id = pt.id where s.id = p_specimen;
  if p.id is null then return null; end if;
  return jsonb_build_object('code', p.code,
    'name', case when v_role in ('nurse', 'supervisor') then p.full_name end,
    'age', case when v_role <> 'courier' then p.age end,
    'sex', case when v_role <> 'courier' then p.sex end,
    'village', case when v_role in ('nurse', 'supervisor') then p.village end);
end $$;

do $$
declare f text;
begin
  foreach f in array array[
    'public.find_patients(text)', 'public.create_patient(text, int, text, text, text)', 'public.specimen_patient(uuid)',
    'public.record_result(uuid, text, text, int, timestamptz, text)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
