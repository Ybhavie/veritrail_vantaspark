-- Refused attempts. A refused action is rolled back, so it leaves no row of its own.
-- The app records the refusal in a second, separate request that is not rolled back.
-- The person is always the signed in user; nobody can log a refusal for someone else.

create table if not exists public.refusals (
  id bigint generated always as identity primary key,
  actor_id uuid not null references public.profiles(id),
  role text not null,
  action text not null check (length(action) between 2 and 60),
  code text not null check (code ~ '^VT[0-9]{3}$'),
  reason text not null check (length(reason) between 2 and 300),
  -- The specimen code as text, so the demo reset can clear specimens without touching this log.
  specimen_code text,
  created_at timestamptz not null default now()
);
create index if not exists refusals_created_idx on public.refusals (created_at desc);
alter table public.refusals enable row level security;
revoke all on public.refusals from anon, authenticated;
grant all on public.refusals to service_role;

create or replace function public.log_refusal(p_action text, p_code text, p_reason text, p_specimen uuid default null)
returns void language plpgsql security definer set search_path = public as $$
declare v public.profiles;
begin
  select * into v from public.profiles where id = auth.uid();
  if v.id is null then return; end if;
  -- Junk input is ignored quietly, so logging can never break the screen.
  if length(trim(coalesce(p_action, ''))) < 2 then return; end if;
  -- At most 30 refusals a minute per person, so the log cannot be flooded.
  if (select count(*) from public.refusals where actor_id = v.id and created_at > now() - interval '1 minute') >= 30 then return; end if;
  insert into public.refusals (actor_id, role, action, code, reason, specimen_code)
  values (v.id, v.role, left(trim(p_action), 60), case when p_code ~ '^VT[0-9]{3}$' then p_code else 'VT000' end,
    left(coalesce(nullif(trim(p_reason), ''), 'No reason given'), 300),
    (select code from public.specimens where id = p_specimen));
end $$;

-- Supervisors read refusals for the activity log.
create or replace function public.recent_refusals(p_limit int default 100)
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_role(array['supervisor']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'at', r.created_at, 'role', r.role, 'who', p.full_name,
      'action', r.action, 'code', r.code, 'reason', r.reason, 'specimen', r.specimen_code) order by r.created_at desc)
    from (select * from public.refusals order by created_at desc limit least(greatest(p_limit, 1), 200)) r
    join public.profiles p on p.id = r.actor_id), '[]'::jsonb);
end $$;

do $$
declare f text;
begin
  foreach f in array array['public.log_refusal(text, text, text, uuid)', 'public.recent_refusals(int)'] loop
    execute format('revoke all on function %s from public, anon, authenticated', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;
