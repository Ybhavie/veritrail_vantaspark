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
declare
  v_lim record; v_raised int := 0; v_resolved int := 0; n int;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    perform public._require_role(array['nurse', 'courier', 'lab', 'supervisor']);
  end if;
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

-- Functions: only the public actions are callable. Internal helpers start with an underscore.
do $$
declare f record;
begin
  for f in select p.oid::regprocedure as sig, p.proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
           where n.nspname = 'public' and p.prokind = 'f' loop
    execute format('revoke all on function %s from public, anon, authenticated', f.sig);
    if f.proname not like '\_%' then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
  end loop;
end $$;
