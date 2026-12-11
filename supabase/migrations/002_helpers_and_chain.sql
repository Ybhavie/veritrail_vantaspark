-- Helpers, hash chain, immutability and stage transition guards

insert into public.settings (id) values (1) on conflict (id) do nothing;

insert into public.facilities (code, name, kind, town, lat, lng) values
  ('CEN-PERNEM', 'Pernem Rural Health Centre', 'centre', 'Pernem', 15.7186, 73.7975),
  ('CEN-SATTARI', 'Valpoi Primary Health Centre', 'centre', 'Valpoi', 15.532, 74.138),
  ('CEN-CANACONA', 'Canacona Community Clinic', 'centre', 'Canacona', 15.0105, 74.048),
  ('LAB-PANAJI', 'Panaji Regional Diagnostic Lab', 'lab', 'Panaji', 15.4989, 73.8278),
  ('LAB-MARGAO', 'Margao District Lab', 'lab', 'Margao', 15.275, 73.958)
on conflict (code) do nothing;

-- Allowed stage changes, written out explicitly.
insert into public.stage_transitions (from_stage, to_stage) values
  ('registered', 'in_transit'), ('registered', 'at_lab'), ('registered', 'accepted'), ('registered', 'tested'),
  ('registered', 'rejected'), ('registered', 'reassigned'),
  ('in_transit', 'at_lab'), ('in_transit', 'accepted'), ('in_transit', 'tested'),
  ('in_transit', 'rejected'), ('in_transit', 'reassigned'),
  ('at_lab', 'accepted'), ('at_lab', 'tested'), ('at_lab', 'rejected'), ('at_lab', 'reassigned'),
  ('accepted', 'tested'), ('accepted', 'rejected'),
  ('tested', 'authorised'), ('tested', 'rejected')
on conflict do nothing;

-- Error helper: what happened, why, what to do next.
create or replace function public._fail(p_code text, p_what text, p_why text, p_next text)
returns void language plpgsql as $$
begin
  raise exception using errcode = p_code, message = p_what, detail = p_why, hint = p_next;
end $$;

create or replace function public._ts(p timestamptz)
returns text language sql stable as $$
  select to_char(p at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')
$$;

create or replace function public._local_time(p timestamptz)
returns text language sql stable as $$
  select to_char(p at time zone 'Asia/Kolkata', 'DD Mon HH24:MI')
$$;

create or replace function public._event_hash(
  p_prev text, p_specimen uuid, p_seq int, p_type text, p_actor uuid, p_role text,
  p_device timestamptz, p_server timestamptz, p_payload jsonb
) returns text language sql stable set search_path = public, extensions as $$
  select encode(extensions.digest(concat_ws('|',
    p_prev, p_specimen::text, p_seq::text, p_type, coalesce(p_actor::text, '-'), p_role,
    public._ts(p_device), public._ts(p_server), p_payload::text), 'sha256'), 'hex')
$$;

create or replace function public._step_of(p_type text)
returns int language sql immutable as $$
  select case p_type
    when 'registered' then 1 when 'dispatched' then 2 when 'picked_up' then 3
    when 'delivered' then 4 when 'received' then 5 when 'accepted' then 6
    when 'rejected' then 6 when 'result_recorded' then 7 when 'report_authorised' then 8
    else null end
$$;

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
    else p_type end
$$;

-- Caller identity
create or replace function public.current_app_role()
returns text language sql stable security definer set search_path = public as $$
  select role from public.profiles where id = auth.uid()
$$;

create or replace function public.current_facility()
returns uuid language sql stable security definer set search_path = public as $$
  select facility_id from public.profiles where id = auth.uid()
$$;

create or replace function public._require_role(p_roles text[])
returns public.profiles language plpgsql stable security definer set search_path = public as $$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  if not found then
    perform public._fail('VT401', 'You are not signed in.', 'This action needs a signed in VeriTrail account.', 'Sign in again and retry.');
  end if;
  if not (v.role = any(p_roles)) then
    perform public._fail('VT403', 'This action is not allowed for your role.',
      format('You are signed in as %s. Only %s can do this.', v.role, array_to_string(p_roles, ' or ')),
      'Ask the right team member to do it, or sign in with the correct role.');
  end if;
  return v;
end $$;

-- Idempotency: lock the key, return the stored result if it was already used.
create or replace function public._idem_begin(p_key text, p_action text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v public.action_keys;
begin
  if p_key is null or length(p_key) < 8 then
    perform public._fail('VT422', 'The request id is missing.', 'Every action needs a unique request id so a double tap is not counted twice.', 'Refresh the page and try again.');
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_key, 7));
  select * into v from public.action_keys where key = p_key;
  if found then
    if v.action <> p_action then
      perform public._fail('VT422', 'This request id was already used for a different action.', 'Request ids cannot be reused.', 'Refresh the page and try again.');
    end if;
    return v.result || jsonb_build_object('replay', true);
  end if;
  return null;
end $$;

create or replace function public._idem_put(p_key text, p_action text, p_result jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
begin
  insert into public.action_keys (key, actor_id, action, result) values (p_key, auth.uid(), p_action, p_result);
  return p_result || jsonb_build_object('replay', false);
end $$;

-- Lock a specimen row and check the version the caller saw.
create or replace function public._lock_specimen(p_id uuid, p_expected_version int)
returns public.specimens language plpgsql security definer set search_path = public as $$
declare v public.specimens;
begin
  select * into v from public.specimens where id = p_id for update;
  if not found then
    perform public._fail('VT404', 'Specimen not found.', 'No specimen matches this link or code.', 'Check the code and try again.');
  end if;
  if p_expected_version is not null and v.version <> p_expected_version then
    perform public._fail('VT409', format('%s was updated by someone else a moment ago.', v.code),
      format('You were looking at version %s. It is now version %s.', p_expected_version, v.version),
      'Refresh to see the latest details, then try again.');
  end if;
  return v;
end $$;

-- Append one event to the specimen chain. Caller must hold the specimen row lock.
create or replace function public._append_event(
  p_specimen uuid, p_type text, p_actor uuid, p_role text,
  p_device timestamptz, p_payload jsonb, p_key text
) returns public.custody_events language plpgsql security definer set search_path = public, extensions as $$
declare
  v_last record;
  v_seq int;
  v_prev text;
  v_server timestamptz := clock_timestamp();
  v_row public.custody_events;
begin
  select seq, hash into v_last from public.custody_events where specimen_id = p_specimen order by seq desc limit 1;
  v_seq := coalesce(v_last.seq, 0) + 1;
  v_prev := coalesce(v_last.hash, repeat('0', 64));
  insert into public.custody_events (specimen_id, seq, event_type, step, actor_id, actor_role, device_time, server_time, payload, idempotency_key, prev_hash, hash)
  values (p_specimen, v_seq, p_type, public._step_of(p_type), p_actor, p_role, p_device, v_server, coalesce(p_payload, '{}'::jsonb), p_key, v_prev,
          public._event_hash(v_prev, p_specimen, v_seq, p_type, p_actor, p_role, p_device, v_server, coalesce(p_payload, '{}'::jsonb)))
  returning * into v_row;
  return v_row;
end $$;

-- The custody log can never be edited or removed, except by the demo reset.
create or replace function public._block_event_changes()
returns trigger language plpgsql as $$
begin
  if coalesce(current_setting('veritrail.reset', true), '') = 'on' then
    return coalesce(old, new);
  end if;
  raise exception using errcode = 'VT403', message = 'The custody log cannot be changed.',
    detail = 'Custody events are append only. Corrections are added as new events.',
    hint = 'Record a new event instead.';
end $$;

drop trigger if exists custody_events_no_update on public.custody_events;
create trigger custody_events_no_update before update or delete on public.custody_events
  for each row execute function public._block_event_changes();
drop trigger if exists custody_events_no_truncate on public.custody_events;
create trigger custody_events_no_truncate before truncate on public.custody_events
  for each statement execute function public._block_event_changes();

-- Stage changes must follow the transition table, and a rejected specimen can never move to tested or authorised.
create or replace function public._guard_stage()
returns trigger language plpgsql as $$
begin
  if new.stage is distinct from old.stage then
    if not exists (select 1 from public.stage_transitions where from_stage = old.stage and to_stage = new.stage) then
      raise exception using errcode = 'VT422',
        message = format('%s cannot move from %s to %s.', new.code, old.stage, new.stage),
        detail = 'This change is not an allowed step in the specimen journey.',
        hint = 'Check the journey timeline for what is missing.';
    end if;
  end if;
  if new.stage in ('tested', 'authorised') and exists (
    select 1 from public.custody_events e join public.event_state s on s.event_id = e.id
    where e.specimen_id = new.id and e.event_type = 'rejected' and s.state = 'applied'
  ) then
    raise exception using errcode = 'VT423', message = format('%s was rejected by the lab.', new.code),
      detail = 'A rejected specimen can never be shown as tested or authorised.',
      hint = 'Request a recollection or reassign the specimen.';
  end if;
  if new.stage = 'authorised' and not exists (
    select 1 from public.reports r where r.specimen_id = new.id and r.status = 'authorised'
  ) then
    raise exception using errcode = 'VT423', message = 'No authorised report exists.',
      detail = 'A specimen can only be authorised through the report gate.', hint = 'Use Authorise report.';
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists specimens_guard_stage on public.specimens;
create trigger specimens_guard_stage before update on public.specimens
  for each row execute function public._guard_stage();
