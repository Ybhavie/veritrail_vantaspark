-- Tamper evidence: once an entry fails, every later entry is reported as a broken link,
-- because each hash includes the one before it. Used by the real check and the tamper demo copy.

create or replace function public._verify_rows(p_rows jsonb)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare
  r jsonb; v_idx int := 0; v_expected_prev text := repeat('0', 64); v_computed text;
  v_link boolean; v_hash boolean; v_after boolean; v_state text; v_ok boolean := true; v_first int; v_out jsonb := '[]'::jsonb;
begin
  for r in select value from jsonb_array_elements(coalesce(p_rows, '[]'::jsonb)) loop
    v_idx := v_idx + 1;
    v_computed := public._event_hash(r->>'prev_hash', (r->>'specimen_id')::uuid, (r->>'seq')::int, r->>'event_type',
      (r->>'actor_id')::uuid, r->>'actor_role', (r->>'device_time')::timestamptz, (r->>'server_time')::timestamptz, r->'payload');
    v_link := (r->>'prev_hash') = v_expected_prev and (r->>'seq')::int = v_idx;
    v_hash := v_computed = (r->>'hash');
    -- Each hash covers the one before it, so nothing after the first bad entry can be trusted.
    v_after := v_first is not null;
    v_state := case when not v_hash then 'changed' when not v_link or v_after then 'broken_link' else 'ok' end;
    if v_state <> 'ok' then
      v_ok := false;
      if v_first is null then v_first := (r->>'seq')::int; end if;
    end if;
    v_out := v_out || jsonb_build_array(jsonb_build_object(
      'seq', (r->>'seq')::int, 'event_type', r->>'event_type', 'label', public._event_label(r->>'event_type'),
      'link_ok', v_link and not v_after, 'hash_ok', v_hash, 'ok', v_state = 'ok', 'state', v_state,
      'stored_hash', r->>'hash', 'computed_hash', v_computed, 'payload', r->'payload', 'device_time', r->>'device_time'));
    v_expected_prev := r->>'hash';
  end loop;
  return jsonb_build_object('ok', v_ok, 'checked', v_idx, 'first_bad_seq', v_first, 'rows', v_out);
end $$;
