-- Public verify page. Every sample gets an unguessable random token, separate from its code.
-- Anyone with the token sees only proof facts: chain intact or broken, entry count, handoffs
-- confirmed by both sides, current status and the final fingerprint. Never patient data.
-- Tamper evident, not tamper proof: a change to history is detectable, not impossible.

alter table public.specimens add column if not exists verify_token text unique
  default encode(extensions.gen_random_bytes(16), 'hex');
update public.specimens set verify_token = encode(extensions.gen_random_bytes(16), 'hex') where verify_token is null;

create table if not exists public.verify_hits (
  id bigint generated always as identity primary key,
  caller text not null,
  token_hash text not null,
  at timestamptz not null default now()
);
create index if not exists verify_hits_at_idx on public.verify_hits (at desc);
alter table public.verify_hits enable row level security;
revoke all on public.verify_hits from anon, authenticated;
grant all on public.verify_hits to service_role;

create or replace function public.verify_public(p_token text)
returns jsonb language plpgsql security definer set search_path = public, extensions as $$
declare
  v_caller text := coalesce(nullif(split_part(coalesce(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1), ''), 'unknown');
  v_hash text := encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
  s public.specimens; v_ver jsonb; v_n int; v_legs int; v_head text; v_label text;
begin
  -- Rate limit: 60 checks a minute per caller and 20 a minute per token. Old rows are trimmed.
  delete from public.verify_hits where at < now() - interval '10 minutes';
  if (select count(*) from public.verify_hits where caller = v_caller and at > now() - interval '1 minute') >= 60
     or (select count(*) from public.verify_hits where token_hash = v_hash and at > now() - interval '1 minute') >= 20 then
    return jsonb_build_object('found', false, 'limited', true);
  end if;
  insert into public.verify_hits (caller, token_hash) values (v_caller, v_hash);
  if coalesce(p_token, '') !~ '^[0-9a-f]{32}$' then return jsonb_build_object('found', false); end if;
  select * into s from public.specimens where verify_token = p_token;
  if s.id is null then return jsonb_build_object('found', false); end if;
  v_ver := public._verify_rows(public._chain_rows(s.id));
  select count(*), (array_agg(hash order by seq desc))[1] into v_n, v_head from public.custody_events where specimen_id = s.id;
  select count(*) into v_legs from public.handoffs where specimen_id = s.id and confirmed;
  select status_label into v_label from public.specimen_board where id = s.id;
  return jsonb_build_object('found', true, 'chain_ok', (v_ver->>'ok')::boolean, 'entries', v_n,
    'handoffs_confirmed', v_legs, 'handoffs_total', 2, 'status', coalesce(v_label, s.stage),
    'authorised', exists (select 1 from public.reports where specimen_id = s.id and status = 'authorised'),
    'fingerprint', v_head, 'checked_on', to_char(now() at time zone 'Asia/Kolkata', 'YYYY-MM-DD'));
end $$;
revoke all on function public.verify_public(text) from public;
grant execute on function public.verify_public(text) to anon, authenticated;

-- Staff who can see a sample read its token for the label and report QR.
create or replace function public.specimen_verify_token(p_specimen uuid)
returns text language plpgsql stable security definer set search_path = public as $$
begin
  if public.current_app_role() is null or not public.can_see_specimen(p_specimen) then return null; end if;
  return (select verify_token from public.specimens where id = p_specimen);
end $$;
revoke all on function public.specimen_verify_token(uuid) from public, anon, authenticated;
grant execute on function public.specimen_verify_token(uuid) to authenticated;
