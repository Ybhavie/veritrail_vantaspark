-- Patient record book. A nurse opens a returning patient by code plus a second check (age or village).
-- History from other centres needs the patient's consent to share. Every open and every refusal is logged.
-- Refusals return a message instead of raising, so the log entry is kept.

alter table public.patients add column if not exists consent boolean not null default false;
alter table public.patients add column if not exists consent_at timestamptz;
alter table public.patients add column if not exists consent_by uuid references public.profiles(id);

create table if not exists public.record_access (
  id bigint generated always as identity primary key,
  actor_id uuid references public.profiles(id),
  role text,
  facility_id uuid references public.facilities(id),
  patient_code text not null,
  method text not null,
  outcome text not null check (outcome in ('ok', 'refused')),
  reason text,
  at timestamptz not null default now()
);
create index if not exists record_access_actor_idx on public.record_access (actor_id, at desc);
alter table public.record_access enable row level security;
revoke all on public.record_access from anon, authenticated;
grant all on public.record_access to service_role;

create or replace function public.open_record_book(p_code text, p_check text, p_value text, p_consent boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare v_actor public.profiles; v_code text := upper(trim(coalesce(p_code, ''))); p public.patients;
  v_method text := coalesce(p_check, ''); v_own boolean; v_tries int; v_hide boolean;
begin
  select * into v_actor from public.profiles where id = auth.uid();
  if v_actor.id is null then return jsonb_build_object('ok', false, 'message', 'Sign in first.'); end if;
  if v_actor.role not in ('nurse', 'supervisor') then
    insert into public.record_access (actor_id, role, facility_id, patient_code, method, outcome, reason)
    values (v_actor.id, v_actor.role, v_actor.facility_id, left(v_code, 20), 'role', 'refused', 'Role cannot open record books');
    return jsonb_build_object('ok', false, 'message', 'Only nurses and supervisors can open a record book.');
  end if;
  -- At most 5 refused checks in 10 minutes per person.
  select count(*) into v_tries from public.record_access
  where actor_id = v_actor.id and outcome = 'refused' and at > now() - interval '10 minutes';
  if v_tries >= 5 then
    return jsonb_build_object('ok', false, 'message', 'Too many wrong checks. Wait 10 minutes and try again.');
  end if;
  select * into p from public.patients where code = v_code;
  if v_actor.role = 'supervisor' then
    v_method := 'supervisor';
  elsif p.id is null
     or (v_method = 'age' and p.age::text is distinct from trim(coalesce(p_value, '')))
     or (v_method = 'village' and lower(trim(coalesce(p.village, ''))) is distinct from lower(trim(coalesce(p_value, ''))))
     or v_method not in ('age', 'village') then
    insert into public.record_access (actor_id, role, facility_id, patient_code, method, outcome, reason)
    values (v_actor.id, v_actor.role, v_actor.facility_id, left(v_code, 20), left(v_method, 20), 'refused', 'Code or second check did not match');
    return jsonb_build_object('ok', false, 'message', 'The code and the check do not match a patient. Check both and try again.');
  end if;
  if p.id is null then
    return jsonb_build_object('ok', false, 'message', 'No patient has this code.');
  end if;
  if coalesce(p_consent, false) and not p.consent then
    update public.patients set consent = true, consent_at = now(), consent_by = v_actor.id where id = p.id returning * into p;
  end if;
  v_own := v_actor.role = 'supervisor' or exists (select 1 from public.specimens where patient_id = p.id and origin_id = v_actor.facility_id);
  v_hide := not v_own and not p.consent;
  insert into public.record_access (actor_id, role, facility_id, patient_code, method, outcome, reason)
  values (v_actor.id, v_actor.role, v_actor.facility_id, p.code, v_method, 'ok', case when v_hide then 'History hidden, no consent' end);
  return jsonb_build_object('ok', true, 'code', p.code, 'name', p.full_name, 'age', p.age, 'sex', p.sex, 'village', p.village,
    'consent', p.consent, 'history_hidden', v_hide,
    'specimens', case when v_hide then '[]'::jsonb else coalesce((
      select jsonb_agg(jsonb_build_object('code', s.code, 'test', s.test_type, 'centre', f.name, 'collected_at', s.collected_at,
        'status', b.status_label, 'authorised', r.status = 'authorised',
        'values', case when r.status = 'authorised' then (select e.payload->'values' from public.custody_events e
          where e.specimen_id = s.id and e.event_type = 'result_recorded' order by e.seq desc limit 1) end)
        order by s.collected_at desc)
      from public.specimens s join public.facilities f on f.id = s.origin_id
      left join public.specimen_board b on b.id = s.id left join public.reports r on r.specimen_id = s.id
      where s.patient_id = p.id), '[]'::jsonb) end);
end $$;

create or replace function public.list_record_access(p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_role(array['supervisor']);
  return coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'who', pr.full_name, 'staff_id', pr.staff_id, 'role', a.role,
      'centre', f.name, 'patient', a.patient_code, 'method', a.method, 'outcome', a.outcome, 'reason', a.reason) order by a.at desc)
    from (select * from public.record_access order by at desc limit least(greatest(p_limit, 1), 300)) a
    left join public.profiles pr on pr.id = a.actor_id left join public.facilities f on f.id = a.facility_id), '[]'::jsonb);
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.open_record_book(text, text, text, boolean)', 'public.list_record_access(int)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
