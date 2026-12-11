-- The tamper demo changes the copied temperature to 6.4 C, so the before and after values read clearly.
-- It still runs on a copy and never changes the real record.

create or replace function public.tamper_demo(p_specimen uuid, p_seq int default null)
returns jsonb language plpgsql stable security definer set search_path = public, extensions as $$
declare
  v_rows jsonb; v_seq int; v_idx int; v_row jsonb; v_field text; v_before text; v_after text;
begin
  perform public._require_role(array['nurse', 'courier', 'lab', 'supervisor']);
  v_rows := public._chain_rows(p_specimen);
  if jsonb_array_length(v_rows) < 2 then
    perform public._fail('VT422', 'This journey is too short for the demo.', 'The tamper demo needs at least two events.', 'Pick a specimen with more steps.');
  end if;
  v_seq := coalesce(p_seq, (select (x->>'seq')::int from jsonb_array_elements(v_rows) x where x->'payload' ? 'temp_c' order by (x->>'seq')::int limit 1), 2);
  v_idx := v_seq - 1;
  v_row := v_rows->v_idx;
  if v_row is null then
    perform public._fail('VT422', 'That entry does not exist.', 'The chosen step number is outside the journey.', 'Pick another step.');
  end if;
  if v_row->'payload' ? 'temp_c' then
    -- The copy reads 6.4 C, as in the design, or 7.4 C if the real value is already 6.4 C.
    v_field := 'temp_c'; v_before := v_row->'payload'->>'temp_c';
    v_after := case when (v_before)::numeric = 6.4 then '7.4' else '6.4' end;
    v_row := jsonb_set(v_row, '{payload,temp_c}', to_jsonb(v_after::numeric));
  else
    v_field := 'device_time'; v_before := v_row->>'device_time';
    v_after := ((v_row->>'device_time')::timestamptz - interval '45 minutes')::text;
    v_row := jsonb_set(v_row, '{device_time}', to_jsonb(v_after));
  end if;
  v_rows := jsonb_set(v_rows, array[v_idx::text], v_row);
  return public._verify_rows(v_rows) || jsonb_build_object(
    'tampered_seq', v_seq, 'field', v_field, 'before', v_before, 'after', v_after,
    'note', 'This check ran on a copy. The real record was not changed.');
end $$;
