create table if not exists public.maker_kpm_daily (
  id uuid primary key default gen_random_uuid(),
  kitchen_id uuid not null references public.kitchens(id) on delete cascade,
  transaction_date date not null,
  jumlah_kpm integer not null check (jumlah_kpm >= 0 and jumlah_kpm <= 999999999),
  created_by uuid not null references public.maker_profiles(user_id),
  created_role text not null check (created_role in ('admin', 'accountant')),
  edited_by uuid references public.maker_profiles(user_id),
  edited_role text check (edited_role is null or edited_role in ('admin', 'accountant')),
  version bigint not null default 1 check (version > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kitchen_id, transaction_date)
);
create index if not exists maker_kpm_daily_kitchen_date_idx on public.maker_kpm_daily (kitchen_id, transaction_date desc);
alter table public.maker_kpm_daily enable row level security;
revoke all on table public.maker_kpm_daily from public, anon, authenticated;
grant all on table public.maker_kpm_daily to service_role;
create or replace function public.maker_kpm_frequent_amounts(p_kitchen_id uuid, p_min_frequency integer default 5)
returns table (jumlah_kpm integer, frequency bigint)
language sql stable security invoker set search_path = public
as $$
  select k.jumlah_kpm, count(*)::bigint
  from public.maker_kpm_daily as k
  where k.kitchen_id = p_kitchen_id
  group by k.jumlah_kpm
  having count(*) >= greatest(coalesce(p_min_frequency, 5), 5)
  order by count(*) desc, k.jumlah_kpm desc
  limit 10;
$$;
revoke all on function public.maker_kpm_frequent_amounts(uuid, integer) from public, anon, authenticated;
grant execute on function public.maker_kpm_frequent_amounts(uuid, integer) to service_role;
create or replace function public.maker_kpm_batch_update_atomic(p_kitchen_id uuid, p_actor_user_id uuid, p_actor_role text, p_items jsonb)
returns jsonb
language plpgsql security invoker set search_path = public
as $$
declare
  item jsonb;
  updated_rows jsonb := '[]'::jsonb;
  updated_row public.maker_kpm_daily%rowtype;
  item_count integer;
begin
  if p_actor_role not in ('admin', 'accountant') or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) < 1 or jsonb_array_length(p_items) > 100 then
    raise exception 'invalid_batch';
  end if;
  item_count := jsonb_array_length(p_items);
  if exists (select 1 from jsonb_array_elements(p_items) as x(item) group by (x.item->>'id') having count(*) > 1)
     or exists (select 1 from jsonb_array_elements(p_items) as x(item) group by (x.item->>'transaction_date') having count(*) > 1) then
    raise exception 'duplicate_batch_item';
  end if;
  for item in select value from jsonb_array_elements(p_items)
  loop
    if (item->>'id') is null
       or (item->>'transaction_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$'
       or coalesce(item->>'jumlah_kpm', '') !~ '^[0-9]{1,9}$'
       or (item->>'expected_version') !~ '^[0-9]+$' then
      raise exception 'invalid_batch_item';
    end if;
    update public.maker_kpm_daily
    set transaction_date = (item->>'transaction_date')::date,
        jumlah_kpm = (item->>'jumlah_kpm')::integer,
        edited_by = p_actor_user_id, edited_role = p_actor_role,
        version = version + 1, updated_at = now()
    where id = (item->>'id')::uuid and kitchen_id = p_kitchen_id
      and version = (item->>'expected_version')::bigint
    returning * into updated_row;
    if not found then raise exception 'version_conflict_or_not_found'; end if;
    updated_rows := updated_rows || jsonb_build_array(jsonb_build_object(
      'id', updated_row.id, 'transaction_date', updated_row.transaction_date,
      'jumlah_kpm', updated_row.jumlah_kpm, 'version', updated_row.version
    ));
  end loop;
  return jsonb_build_object('ok', true, 'updated_count', item_count, 'records', updated_rows);
end;
$$;
revoke all on function public.maker_kpm_batch_update_atomic(uuid, uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.maker_kpm_batch_update_atomic(uuid, uuid, text, jsonb) to service_role;
