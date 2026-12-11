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
