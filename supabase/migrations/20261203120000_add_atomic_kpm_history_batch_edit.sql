create or replace function public.maker_history_kpm_batch_change_atomic(
  p_kitchen_id uuid,
  p_actor_user_id uuid,
  p_is_admin boolean,
  p_items jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  item jsonb;
  draft_row public.maker_drafts%rowtype;
  next_payload jsonb;
  next_transaction jsonb;
  next_version integer;
  changed_ids jsonb := '[]'::jsonb;
  item_count integer;
begin
  if jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1
     or jsonb_array_length(p_items) > 100 then
    return jsonb_build_object('ok', false, 'reason', 'invalid_batch');
  end if;
  item_count := jsonb_array_length(p_items);
  if exists (
    select 1 from jsonb_array_elements(p_items) as x(item)
    group by (x.item->>'draft_id') having count(*) > 1
  ) then
    return jsonb_build_object('ok', false, 'reason', 'duplicate_batch_item');
  end if;

  -- Validate and lock every draft before making any changes.
  for item in select value from jsonb_array_elements(p_items)
  loop
    if coalesce(item->>'draft_id','') = ''
       or coalesce(item->>'expected_version','') !~ '^[0-9]+$'
       or coalesce(item->>'kpm','') !~ '^[0-9]{1,9}$' then
      return jsonb_build_object('ok', false, 'reason', 'invalid_batch_item');
    end if;
    select * into draft_row
    from public.maker_drafts
    where id = (item->>'draft_id')::uuid
      and kitchen_id = p_kitchen_id
      and deleted_at is null
    for update;
    if not found then return jsonb_build_object('ok', false, 'reason', 'not_found'); end if;
    if draft_row.version <> (item->>'expected_version')::integer then
      return jsonb_build_object('ok', false, 'reason', 'version_conflict');
    end if;
    if not coalesce(p_is_admin, false)
       and now() >= draft_row.created_at + interval '24 hours' then
      return jsonb_build_object('ok', false, 'reason', 'locked');
    end if;
  end loop;

  -- All rows passed validation; apply every revision in this transaction.
  for item in select value from jsonb_array_elements(p_items)
  loop
    select * into draft_row
    from public.maker_drafts
    where id = (item->>'draft_id')::uuid
      and kitchen_id = p_kitchen_id
      and deleted_at is null;
    next_payload := draft_row.payload;
    next_transaction := coalesce(next_payload->'transaction', '{}'::jsonb);
    next_transaction := jsonb_set(next_transaction, '{kpm}', to_jsonb(item->>'kpm'), true);
    next_payload := jsonb_set(next_payload, '{transaction}', next_transaction, true);
    next_version := draft_row.version + 1;

    insert into public.maker_history (
      kitchen_id, actor_user_id, draft_id, event_type, summary, snapshot
    ) values (
      draft_row.kitchen_id, p_actor_user_id, draft_row.id, 'REVISI',
      'Batch edit jumlah KPM',
      jsonb_build_object(
        'version', next_version,
        'delta', jsonb_build_object('transaction', jsonb_build_object('kpm', item->>'kpm')),
        'payload', next_payload
      )
    );
    update public.maker_drafts
    set payload = next_payload, version = next_version, last_event_at = now(), updated_at = now()
    where id = draft_row.id;
    changed_ids := changed_ids || jsonb_build_array(draft_row.id);
  end loop;
  return jsonb_build_object('ok', true, 'updated_count', item_count, 'draft_ids', changed_ids);
end;
$$;
revoke all on function public.maker_history_kpm_batch_change_atomic(uuid, uuid, boolean, jsonb) from public, anon, authenticated;
grant execute on function public.maker_history_kpm_batch_change_atomic(uuid, uuid, boolean, jsonb) to service_role;
