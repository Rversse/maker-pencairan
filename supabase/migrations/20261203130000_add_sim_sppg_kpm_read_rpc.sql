create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

create or replace function private.sim_sppg_kpm_daily(
  p_kitchen_id uuid default null,
  p_date_from date default null,
  p_date_to date default null
)
returns table (
  kitchen_id uuid,
  kitchen_name text,
  transaction_date date,
  jumlah_kpm bigint,
  updated_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  if auth.uid() is null then
    raise exception 'Authentication required' using errcode = '42501';
  end if;

  select p.role into v_role
  from public.profiles p
  where p.id = auth.uid();

  if v_role is null or v_role not in ('admin', 'operator', 'viewer') then
    raise exception 'Insufficient role to read KPM data' using errcode = '42501';
  end if;

  if p_date_from is not null and p_date_to is not null and p_date_from > p_date_to then
    raise exception 'Invalid date range' using errcode = '22023';
  end if;

  return query
  select d.kitchen_id, k.name::text, d.transaction_date,
    case when coalesce(d.payload->'transaction'->>'kpm', '') ~ '^[0-9]{1,9}$'
      then (d.payload->'transaction'->>'kpm')::bigint else null end,
    d.updated_at
  from public.maker_drafts d
  join public.kitchens k on k.id = d.kitchen_id
  where d.deleted_at is null
    and d.status = 'ready'
    and d.transaction_date is not null
    and (p_kitchen_id is null or d.kitchen_id = p_kitchen_id)
    and (p_date_from is null or d.transaction_date >= p_date_from)
    and (p_date_to is null or d.transaction_date <= p_date_to)
  order by d.transaction_date desc, k.name asc;
end;
$$;

revoke all on function private.sim_sppg_kpm_daily(uuid,date,date) from public, anon;
grant execute on function private.sim_sppg_kpm_daily(uuid,date,date) to authenticated;

create or replace function public.sim_sppg_kpm_daily(
  p_kitchen_id uuid default null,
  p_date_from date default null,
  p_date_to date default null
)
returns table (
  kitchen_id uuid,
  kitchen_name text,
  transaction_date date,
  jumlah_kpm bigint,
  updated_at timestamptz
)
language sql
stable
security invoker
set search_path = public, private
as $$
  select * from private.sim_sppg_kpm_daily(p_kitchen_id, p_date_from, p_date_to);
$$;

revoke all on function public.sim_sppg_kpm_daily(uuid,date,date) from public, anon;
grant execute on function public.sim_sppg_kpm_daily(uuid,date,date) to authenticated;
notify pgrst, 'reload schema';
