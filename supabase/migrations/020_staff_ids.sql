-- Staff IDs. Every staff profile gets a permanent ID such as NUR-0001, shown beside the name.
-- New profiles get the next ID for their role automatically.

alter table public.profiles add column if not exists staff_id text unique;

create or replace function public._next_staff_id(p_role text)
returns text language plpgsql security definer set search_path = public as $$
declare v_prefix text := case p_role when 'nurse' then 'NUR' when 'courier' then 'COU' when 'lab' then 'LAB' else 'SUP' end;
  v_n int;
begin
  perform pg_advisory_xact_lock(hashtext('staff_id_' || v_prefix));
  select coalesce(max(substring(staff_id from 5)::int), 0) + 1 into v_n
  from public.profiles where staff_id like v_prefix || '-%';
  return v_prefix || '-' || lpad(v_n::text, 4, '0');
end $$;
revoke all on function public._next_staff_id(text) from public, anon, authenticated;

create or replace function public._profile_staff_id()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.staff_id is null then new.staff_id := public._next_staff_id(new.role); end if;
  return new;
end $$;
drop trigger if exists profile_staff_id on public.profiles;
create trigger profile_staff_id before insert or update of role on public.profiles
  for each row when (new.staff_id is null) execute function public._profile_staff_id();
revoke all on function public._profile_staff_id() from public, anon, authenticated;

-- Existing staff, numbered per role in name order.
do $$
declare r record;
begin
  for r in select id, role from public.profiles where staff_id is null order by role, full_name loop
    update public.profiles set staff_id = public._next_staff_id(r.role) where id = r.id;
  end loop;
end $$;

-- The supervisor's staff list.
create or replace function public.list_staff()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  perform public._require_role(array['supervisor']);
  return coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'staff_id', p.staff_id, 'name', p.full_name,
      'role', p.role, 'centre', f.name, 'demo', coalesce(p.is_demo, false)) order by p.staff_id)
    from public.profiles p left join public.facilities f on f.id = p.facility_id), '[]'::jsonb);
end $$;
revoke all on function public.list_staff() from public, anon, authenticated;
grant execute on function public.list_staff() to authenticated;
