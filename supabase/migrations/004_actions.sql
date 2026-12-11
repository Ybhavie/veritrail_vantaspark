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
