-- Keep existing OPS Real history intact while preventing additional
-- records for the same kitchen and transaction date.
-- The advisory transaction lock makes the check safe under concurrent inserts.

create or replace function public.enforce_one_ops_real_per_kitchen_date()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.flow_type is distinct from 'ops_disbursement_real'
     or new.category is distinct from 'OPS' then
    return new;
  end if;

  perform pg_advisory_xact_lock(
    hashtextextended(new.kitchen_id::text || ':' || new.transaction_date::text, 0)
  );

  if exists (
    select 1
    from public.transactions existing
    where existing.flow_type = 'ops_disbursement_real'
      and existing.category = 'OPS'
      and existing.kitchen_id = new.kitchen_id
      and existing.transaction_date = new.transaction_date
      and existing.id is distinct from new.id
  ) then
    raise exception using
      errcode = '23505',
      message = 'Sudah ada catatan OPS Real untuk dapur dan tanggal ini. Satu tanggal hanya boleh memiliki satu catatan.';
  end if;

  return new;
end;
$$;

drop trigger if exists trg_one_ops_real_per_kitchen_date on public.transactions;

create trigger trg_one_ops_real_per_kitchen_date
before insert or update of transaction_date, kitchen_id, flow_type, category
on public.transactions
for each row
execute function public.enforce_one_ops_real_per_kitchen_date();
