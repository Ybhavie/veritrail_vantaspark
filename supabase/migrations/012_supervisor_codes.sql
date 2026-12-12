-- Real supervisors confirm every sign in with a 6 digit code from an authenticator app.
-- Demo accounts are exempt. Until the code is confirmed, a real supervisor has no supervisor powers.

-- Who confirmed a code, failed one, or set one up. Written only by the server.
create table if not exists public.auth_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  event text not null check (event in ('enrolled', 'code_ok', 'code_failed', 'locked')),
  at timestamptz not null default now()
);
create index if not exists auth_log_user_at on public.auth_log (user_id, at desc);
alter table public.auth_log enable row level security;
revoke all on public.auth_log from anon, authenticated;
grant all on public.auth_log to service_role;

-- True when this profile may use its role now: anyone but a real supervisor, or a real
-- supervisor whose session was confirmed with an authenticator code.
create or replace function public._code_ok(p public.profiles)
returns boolean language sql stable security definer set search_path = public as $$
  select p.role <> 'supervisor' or p.is_demo or coalesce(auth.jwt()->>'aal', '') = 'aal2'
$$;

create or replace function public.current_app_role()
returns text language sql stable security definer set search_path = public as $$
  select case when public._code_ok(p) then p.role end from public.profiles p where p.id = auth.uid()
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
  if not public._code_ok(v) then
    perform public._fail('VT403', 'Confirm your authenticator code first.',
      'Supervisors confirm every sign in with a 6 digit code.', 'Open the code screen and enter the code from your app.');
  end if;
  return v;
end $$;

create or replace function public.can_see_specimen(p_specimen uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.specimens s join public.profiles p on p.id = auth.uid()
    where s.id = p_specimen and (
      (p.role = 'supervisor' and public._code_ok(p))
      or (p.role = 'nurse' and s.origin_id = p.facility_id)
      or (p.role = 'lab' and s.lab_id = p.facility_id)
      or (p.role = 'courier' and (s.courier_id = p.id or s.stage in ('registered', 'in_transit')))
    ));
$$;
