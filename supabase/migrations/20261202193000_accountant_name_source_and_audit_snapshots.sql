-- Accountant identity source and immutable actor-name snapshots for Maker audit.
-- SIM-SPPG remains the current-name source only; Maker-Pencairan owns audit history.

alter table public.maker_profiles
  add column if not exists accountant_name_source text;

update public.maker_profiles
set accountant_name_source = case
  when nullif(btrim(accountant_name), '') is not null then 'manual'
  else 'sim_sppg'
end
where accountant_name_source is null;

alter table public.maker_profiles
  alter column accountant_name_source set default 'sim_sppg',
  alter column accountant_name_source set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.maker_profiles'::regclass
      and conname = 'maker_profiles_accountant_name_source_check'
  ) then
    alter table public.maker_profiles
      add constraint maker_profiles_accountant_name_source_check
      check (accountant_name_source in ('sim_sppg', 'manual'));
  end if;
end
$$;

alter table public.maker_history
  add column if not exists actor_name text;

alter table public.transactions
  add column if not exists source_created_name text,
  add column if not exists edited_name text;

alter table public.ops_real_audit
  add column if not exists actor_name text;

create or replace function private.resolve_maker_actor_name(p_actor_user_id uuid)
returns text
language plpgsql
stable
security definer
set search_path to 'pg_catalog'
as $function$
declare
  v_role text;
  v_display_name text;
  v_source text;
  v_manual_name text;
  v_kitchen_id uuid;
  v_source_name text;
begin
  if p_actor_user_id is null then
    return null;
  end if;

  select role, display_name, accountant_name_source, accountant_name
    into v_role, v_display_name, v_source, v_manual_name
  from public.maker_profiles
  where user_id = p_actor_user_id
    and is_active = true;

  if not found then
    return null;
  end if;

  if v_role = 'admin' then
    return coalesce(nullif(btrim(v_display_name), ''), 'Admin');
  end if;

  if v_role <> 'accountant' then
    return nullif(btrim(v_display_name), '');
  end if;

  if v_source = 'manual' then
    return nullif(btrim(v_manual_name), '');
  end if;

  select kitchen_id
    into v_kitchen_id
  from public.maker_assignments
  where maker_user_id = p_actor_user_id
  order by created_at desc
  limit 1;

  if v_kitchen_id is null then
    return null;
  end if;

  -- Deliberately does not filter mapping_status: a blocked payment mapping
  -- still contains the current Data Rekening owner name.
  select nullif(btrim(owner_name), '')
    into v_source_name
  from public.kitchen_operational_account_rules
  where kitchen_id = v_kitchen_id
    and rule_type = 'gaji_akuntan'
    and is_active = true
  order by updated_at desc, created_at desc
  limit 1;

  return v_source_name;
end;
$function$;

revoke all on function private.resolve_maker_actor_name(uuid) from public;
revoke all on function private.resolve_maker_actor_name(uuid) from anon;
revoke all on function private.resolve_maker_actor_name(uuid) from authenticated;

create or replace function private.snapshot_maker_history_actor_name()
returns trigger
language plpgsql
security definer
set search_path to 'pg_catalog'
as $function$
begin
  if new.actor_name is null or btrim(new.actor_name) = '' then
    new.actor_name := private.resolve_maker_actor_name(new.actor_user_id);
  end if;
  return new;
end;
$function$;

drop trigger if exists maker_history_snapshot_actor_name on public.maker_history;
create trigger maker_history_snapshot_actor_name
before insert on public.maker_history
for each row execute function private.snapshot_maker_history_actor_name();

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
    v_actor_name := coalesce(
      nullif(btrim(new.edited_name), ''),
      nullif(btrim(new.source_created_name), ''),
      private.resolve_maker_actor_name(v_actor_id)
    );

    if new.source_created_name is null then
      new.source_created_name := v_actor_name;
    end if;
    if new.edited_name is null then
      new.edited_name := v_actor_name;
    end if;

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
    v_actor_name := coalesce(
      nullif(btrim(new.edited_name), ''),
      private.resolve_maker_actor_name(v_actor_id)
    );
    new.edited_name := v_actor_name;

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
    v_actor_name := coalesce(
      nullif(btrim(old.edited_name), ''),
      private.resolve_maker_actor_name(v_actor_id)
    );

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
