-- Keep accountant actor snapshots in Maker-owned ops_real_audit only.
-- public.transactions is shared with SIM-SPPG and must not gain Maker-only name columns.

alter table public.transactions
  drop column if exists source_created_name,
  drop column if exists edited_name;

create or replace function private.capture_ops_real_audit()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog'
as $function$
declare
  v_actor_id uuid;
  v_actor_name text;
begin
  if tg_op = 'INSERT' then
    if new.flow_type <> 'ops_disbursement_real' or new.category <> 'OPS' then
      return new;
    end if;

    v_actor_id := coalesce(new.edited_by, new.created_by, new.source_created_by);
    v_actor_name := private.resolve_maker_actor_name(v_actor_id);

    insert into public.ops_real_audit (
      transaction_id, action, actor_id, actor_role, actor_source, actor_name,
      transaction_version, old_data, new_data
    ) values (
      new.id, 'INSERT', v_actor_id,
      coalesce(new.edited_role, new.source_created_role, 'unknown'),
      coalesce(new.edited_source, new.source_system, 'system'),
      v_actor_name, new.version, null, to_jsonb(new)
    );
    return new;

  elsif tg_op = 'UPDATE' then
    if (old.flow_type <> 'ops_disbursement_real' or old.category <> 'OPS')
       and (new.flow_type <> 'ops_disbursement_real' or new.category <> 'OPS') then
      return new;
    end if;

    new.version := old.version + 1;
    new.edited_at := now();
    v_actor_id := new.edited_by;
    v_actor_name := private.resolve_maker_actor_name(v_actor_id);

    insert into public.ops_real_audit (
      transaction_id, action, actor_id, actor_role, actor_source, actor_name,
      transaction_version, old_data, new_data
    ) values (
      new.id, 'UPDATE', v_actor_id,
      coalesce(new.edited_role, 'unknown'),
      coalesce(new.edited_source, new.source_system, 'system'),
      v_actor_name, new.version, to_jsonb(old), to_jsonb(new)
    );
    return new;

  elsif tg_op = 'DELETE' then
    if old.flow_type <> 'ops_disbursement_real' or old.category <> 'OPS' then
      return old;
    end if;

    v_actor_id := old.edited_by;
    v_actor_name := private.resolve_maker_actor_name(v_actor_id);

    insert into public.ops_real_audit (
      transaction_id, action, actor_id, actor_role, actor_source, actor_name,
      transaction_version, old_data, new_data
    ) values (
      old.id, 'DELETE', v_actor_id, old.edited_role,
      coalesce(old.edited_source, old.source_system, 'system'),
      v_actor_name, old.version, to_jsonb(old), null
    );
    return old;
  end if;

  return null;
end;
$function$;
