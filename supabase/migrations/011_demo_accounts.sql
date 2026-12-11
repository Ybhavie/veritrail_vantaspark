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
