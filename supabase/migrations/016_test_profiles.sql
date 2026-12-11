-- Test profiles: one row per test type with its tube, cap colour, limits and result parameters.
-- The values are plausible demo values only. A clinician must validate real values before use.
-- Alerts use each test's own temperature range and hour limit. A result must match its sample.

create table if not exists public.test_profiles (
  test_type text primary key,
  tube_type text not null,
  cap_colour text not null,
  min_volume_ml numeric not null check (min_volume_ml >= 0),
  temp_min numeric not null,
  temp_max numeric not null check (temp_max > temp_min),
  cold_store boolean not null default true,
  max_hours int not null check (max_hours between 1 and 168),
  same_day boolean not null default false,
  fasting boolean not null default false,
  params jsonb not null default '[]'::jsonb,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);
alter table public.test_profiles enable row level security;
revoke all on public.test_profiles from anon, authenticated;
grant select on public.test_profiles to authenticated;
grant all on public.test_profiles to service_role;
drop policy if exists test_profiles_read on public.test_profiles;
create policy test_profiles_read on public.test_profiles for select to authenticated using (true);

insert into public.test_profiles (test_type, tube_type, cap_colour, min_volume_ml, temp_min, temp_max, cold_store, max_hours, same_day, fasting, params) values
  ('Complete blood count', 'EDTA tube', 'Lavender', 2, 2, 8, true, 24, false, false,
    '[{"name":"Haemoglobin","unit":"g/dL"},{"name":"White cell count","unit":"x10^9/L"},{"name":"Platelets","unit":"x10^9/L"}]'),
  ('Malaria smear', 'EDTA tube', 'Lavender', 1, 2, 25, false, 24, false, false, '[{"name":"Malaria parasites","unit":"seen or not seen"}]'),
  ('Fasting blood sugar', 'Fluoride tube', 'Grey', 2, 2, 8, true, 6, true, true, '[{"name":"Glucose","unit":"mg/dL"}]'),
  ('HIV screening', 'Serum gel tube', 'Gold', 3, 2, 8, true, 48, false, false, '[{"name":"HIV antibodies","unit":"reactive or non reactive"}]'),
  ('Widal test', 'Plain tube', 'Red', 3, 2, 8, true, 48, false, false, '[{"name":"O antigen titre","unit":"titre"},{"name":"H antigen titre","unit":"titre"}]'),
  ('TB sputum test', 'Sterile sputum container', 'White', 2, 2, 8, true, 72, false, false, '[{"name":"Acid fast bacilli","unit":"seen or not seen"}]'),
  ('Haemoglobin', 'EDTA tube', 'Lavender', 1, 2, 8, true, 24, false, false, '[{"name":"Haemoglobin","unit":"g/dL"}]'),
  ('Dengue NS1', 'Serum gel tube', 'Gold', 3, 2, 8, true, 48, false, false, '[{"name":"NS1 antigen","unit":"positive or negative"}]')
on conflict (test_type) do nothing;

-- Results recorded before this change, and the demo seed, carry no parameter values.
alter table public.settings add column if not exists profiles_since timestamptz;
update public.settings set profiles_since = coalesce(profiles_since, now()) where id = 1;

alter table public.exceptions drop constraint if exists exceptions_kind_check;
alter table public.exceptions add constraint exceptions_kind_check check (kind in
  ('unconfirmed_handoff', 'delayed_transit', 'temperature', 'duplicate', 'location_silent', 'patient_mismatch',
   'late_sample', 'same_day', 'tube_mismatch'));

-- A supervisor edits a profile. Every change keeps who and when.
create or replace function public.update_test_profile(p_test text, p_changes jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_actor public.profiles; v public.test_profiles;
begin
  v_actor := public._require_role(array['supervisor']);
  select * into v from public.test_profiles where test_type = p_test for update;
  if v.test_type is null then
    perform public._fail('VT404', 'This test has no profile.', 'The test type was not found.', 'Refresh the page.');
  end if;
  begin
    update public.test_profiles set
      tube_type = coalesce(nullif(trim(p_changes->>'tube_type'), ''), tube_type),
      cap_colour = coalesce(nullif(trim(p_changes->>'cap_colour'), ''), cap_colour),
      min_volume_ml = coalesce((p_changes->>'min_volume_ml')::numeric, min_volume_ml),
      temp_min = coalesce((p_changes->>'temp_min')::numeric, temp_min),
      temp_max = coalesce((p_changes->>'temp_max')::numeric, temp_max),
      cold_store = coalesce((p_changes->>'cold_store')::boolean, cold_store),
      max_hours = coalesce((p_changes->>'max_hours')::int, max_hours),
      same_day = coalesce((p_changes->>'same_day')::boolean, same_day),
      fasting = coalesce((p_changes->>'fasting')::boolean, fasting),
      updated_by = v_actor.id, updated_at = now()
    where test_type = p_test returning * into v;
  exception when others then
    perform public._fail('VT422', 'Check the values.', 'A number is missing or out of range, or the lowest temperature is not below the highest.', 'Correct the values and save again.');
  end;
  return jsonb_build_object('ok', true, 'message', format('%s profile saved.', p_test));
end $$;

-- The lab confirms the cap colour and tube it sees. A mismatch is kept as an alert.
create or replace function public.confirm_tube(p_specimen uuid, p_cap text, p_tube text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_actor public.profiles; v_spec public.specimens; v_p public.test_profiles; v_ok boolean;
begin
  v_actor := public._require_role(array['lab']);
  select * into v_spec from public.specimens where id = p_specimen;
  if v_spec.id is null or v_spec.lab_id is distinct from v_actor.facility_id then
    perform public._fail('VT403', 'This specimen belongs to another lab.', 'Only the destination lab can check its tube.', 'Check the code.');
  end if;
  select * into v_p from public.test_profiles where test_type = v_spec.test_type;
  v_ok := lower(trim(coalesce(p_cap, ''))) = lower(v_p.cap_colour) and lower(trim(coalesce(p_tube, ''))) = lower(v_p.tube_type);
  if not v_ok then
    perform public._raise_alert(p_specimen, null, 'tube_mismatch', 'tube',
      format('%s arrived in the wrong tube', v_spec.code),
      format('%s needs a %s with a %s cap. The lab saw a %s with a %s cap.', v_spec.test_type, v_p.tube_type, v_p.cap_colour,
        coalesce(nullif(trim(p_tube), ''), 'tube not named'), coalesce(nullif(trim(p_cap), ''), 'cap not named')));
    return jsonb_build_object('ok', false, 'message', 'Tube or cap does not match the test. An alert was raised for the supervisor.',
      'next', 'Do not test this sample until a supervisor has checked it.');
  end if;
  return jsonb_build_object('ok', true, 'message', format('%s cap and %s confirmed.', v_p.cap_colour, v_p.tube_type));
end $$;

-- Alerts from each test's own limits: temperature range, hours from collection to lab, same day only.
create or replace function public._profile_scan()
returns int language plpgsql security definer set search_path = public as $$
declare n int := 0; r record;
begin
  for r in
    select s.id, s.code, s.test_type, e.id as ev, (e.payload->>'temp_c')::numeric as t, p.temp_min, p.temp_max
    from public.specimens s join public.test_profiles p on p.test_type = s.test_type
    join public.custody_events e on e.specimen_id = s.id join public.event_state st on st.event_id = e.id and st.state = 'applied'
    where s.stage not in ('authorised', 'rejected', 'reassigned', 'duplicate') and e.payload ? 'temp_c'
      and ((e.payload->>'temp_c')::numeric < p.temp_min or (e.payload->>'temp_c')::numeric > p.temp_max)
      and not exists (select 1 from public.exceptions x where x.specimen_id = s.id and x.kind = 'temperature' and x.ref = e.id::text)
  loop
    perform public._raise_alert(r.id, null, 'temperature', r.ev::text, format('%s left its safe range', r.code),
      format('%s must stay between %s and %s C. A reading of %s C was recorded.', r.test_type, r.temp_min, r.temp_max, r.t));
    n := n + 1;
  end loop;
  for r in
    select s.id, s.code, s.test_type, s.collected_at, p.max_hours, p.same_day, rc.device_time as recv
    from public.specimens s join public.test_profiles p on p.test_type = s.test_type
    left join lateral (select e.device_time from public.custody_events e join public.event_state st on st.event_id = e.id and st.state = 'applied'
      where e.specimen_id = s.id and e.event_type = 'received' order by e.seq limit 1) rc on true
    where s.stage not in ('authorised', 'rejected', 'reassigned', 'duplicate')
  loop
    if coalesce(r.recv, now()) - r.collected_at > make_interval(hours => r.max_hours) then
      perform public._raise_alert(r.id, null, 'late_sample', 'hours', format('%s is past its time limit', r.code),
        format('%s must reach the lab within %s hours of collection. %s', r.test_type, r.max_hours,
          case when r.recv is null then 'It has not arrived yet.' else 'It arrived late.' end));
      n := n + 1;
    end if;
    if r.same_day and r.recv is not null
       and (r.recv at time zone 'Asia/Kolkata')::date <> (r.collected_at at time zone 'Asia/Kolkata')::date then
      perform public._raise_alert(r.id, null, 'same_day', 'day', format('%s was not received the same day', r.code),
        format('%s must be received on the day it was collected.', r.test_type));
      n := n + 1;
    end if;
  end loop;
  return n;
end $$;

create or replace function public.scan_alerts()
returns jsonb language plpgsql security definer set search_path = public as $$
declare v jsonb;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    perform public._require_role(array['nurse', 'courier', 'lab', 'supervisor']);
  end if;
  v := public._scan_alerts();
  return v || jsonb_build_object('profile_alerts', public._profile_scan());
end $$;

-- Results are entered per parameter, with the profile's units, for the right test and patient.
drop function if exists public.record_result(uuid, text, text, int, timestamptz, text);
create or replace function public.record_result(
  p_specimen uuid, p_result text, p_idempotency_key text, p_expected_version int, p_device_time timestamptz default null,
  p_patient_code text default null, p_test_type text default null, p_values jsonb default null
) returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare v_actor public.profiles; v_prior jsonb; v_spec public.specimens; v_res jsonb; v_tube text; v_match boolean;
  v_p public.test_profiles; prm jsonb; v_val jsonb; v_missing text[] := '{}'; v_units text[] := '{}'; v_summary text;
begin
  v_actor := public._require_role(array['lab']);
  if p_expected_version is null then
    perform public._fail('VT422', 'The page is out of date.', 'Results need the version you were looking at.', 'Refresh the page and try again.');
  end if;
  v_tube := upper(trim(coalesce(p_patient_code, '')));
  if v_tube = '' then
    perform public._fail('VT422', 'Enter the patient code on the tube.', 'Each result must name the patient it belongs to.', 'Read the code on the tube label and save again.');
  end if;
  select * into v_spec from public.specimens where id = p_specimen;
  if v_spec.id is null then
    perform public._fail('VT404', 'Specimen not found.', 'The code may be wrong.', 'Check the code.');
  end if;
  if p_test_type is null or p_test_type <> v_spec.test_type then
    perform public._fail('VT422', 'The result is for a different test.', format('%s was collected for %s.', v_spec.code, v_spec.test_type), 'Open the right sample and enter its result.');
  end if;
  select * into v_p from public.test_profiles where test_type = v_spec.test_type;
  for prm in select x from jsonb_array_elements(v_p.params) x loop
    v_val := coalesce(p_values, '{}'::jsonb)->(prm->>'name');
    if v_val is null or length(trim(coalesce(v_val->>'value', ''))) = 0 then v_missing := v_missing || (prm->>'name');
    elsif coalesce(v_val->>'unit', '') <> prm->>'unit' then v_units := v_units || format('%s must be in %s', prm->>'name', prm->>'unit');
    end if;
  end loop;
  if array_length(v_missing, 1) > 0 then
    perform public._fail('VT422', 'Enter every result value.', format('Missing: %s.', array_to_string(v_missing, ', ')), 'Fill in every value and save again.');
  end if;
  if array_length(v_units, 1) > 0 then
    perform public._fail('VT422', 'A unit does not match the test.', array_to_string(v_units, '. ') || '.', 'Use the unit shown on the form.');
  end if;
  select string_agg(format('%s %s %s', x->>'name', p_values->(x->>'name')->>'value', p_values->(x->>'name')->>'unit'), ', ')
    into v_summary from jsonb_array_elements(v_p.params) x;
  if length(trim(coalesce(p_result, ''))) > 0 then v_summary := v_summary || '. ' || left(trim(p_result), 300); end if;
  v_prior := public._idem_begin(p_idempotency_key, 'result');
  if v_prior is not null then return v_prior; end if;
  v_spec := public._lock_specimen(p_specimen, p_expected_version);
  if v_spec.lab_id is distinct from v_actor.facility_id then
    perform public._fail('VT403', 'This specimen belongs to another lab.', 'Only the destination lab can record its result.', 'Check the code.');
  end if;
  v_res := public._ingest(p_specimen, 'result_recorded', v_actor.id, v_actor.role, coalesce(p_device_time, now()),
    jsonb_build_object('result', v_summary, 'patient_code', v_tube, 'test_type', v_spec.test_type, 'values', p_values), p_idempotency_key);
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
  v_auth boolean; v_res_ev public.custody_events; v_pmatch boolean; v_rmatch boolean; v_prof public.test_profiles;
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
  -- The result must be for this sample's test, with every parameter of its profile. Results from before
  -- profiles existed, and the demo seed, carry a plain text result and are accepted as they are.
  select * into v_prof from public.test_profiles where test_type = v.test_type;
  v_rmatch := v_res_ev.id is not null and (
    (v_res_ev.payload ? 'values' and v_res_ev.payload->>'test_type' = v.test_type
      and not exists (select 1 from jsonb_array_elements(coalesce(v_prof.params, '[]'::jsonb)) x
        where length(trim(coalesce(v_res_ev.payload->'values'->(x->>'name')->>'value', ''))) = 0))
    or (not v_res_ev.payload ? 'values' and (v_res_ev.idempotency_key like 'seed-%'
      or v_res_ev.server_time < (select profiles_since from public.settings where id = 1))));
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
    jsonb_build_object('key', 'match', 'label', 'Result matches the sample', 'ok', v_rmatch,
      'detail', case when v_res_ev.id is null then 'No result to compare yet.'
        when not v_rmatch then format('The result does not match %s for %s, or a value is missing.', v.code, v.test_type)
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

do $$
declare f text;
begin
  foreach f in array array[
    'public.update_test_profile(text, jsonb)', 'public.confirm_tube(uuid, text, text)',
    'public.record_result(uuid, text, text, int, timestamptz, text, text, jsonb)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
revoke all on function public._profile_scan() from public, anon, authenticated;
