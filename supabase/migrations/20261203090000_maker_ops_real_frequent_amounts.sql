create or replace function public.maker_ops_real_frequent_amounts(
  p_kitchen_id uuid,
  p_min_frequency integer default 5
)
returns table (amount bigint, frequency bigint)
language sql
stable
security definer
set search_path = public
as $$
  select t.amount, count(*)::bigint as frequency
  from public.transactions as t
  where t.kitchen_id = p_kitchen_id
    and t.flow_type = 'ops_disbursement_real'
    and t.category = 'OPS'
  group by t.amount
  having count(*) >= greatest(coalesce(p_min_frequency, 5), 5)
  order by count(*) desc, t.amount desc
  limit 10;
$$;

revoke all on function public.maker_ops_real_frequent_amounts(uuid, integer) from public, anon, authenticated;
grant execute on function public.maker_ops_real_frequent_amounts(uuid, integer) to service_role;
