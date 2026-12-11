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
