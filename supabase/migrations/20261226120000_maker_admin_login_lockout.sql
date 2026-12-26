-- Add an atomic lockout for the shared Maker Admin credential.
-- Five consecutive failures trigger a 15-minute lock. A successful login resets it.
create or replace function public.maker_register_admin_login_failure()
returns table(is_locked boolean, attempts integer)
language plpgsql
security definer
set search_path = pg_catalog, public
as $function$
declare
  v_attempts integer;
  v_locked_until timestamptz;
begin
  update public.maker_credentials
  set
    failed_attempts = case
      when locked_until is not null and locked_until <= now() then 1
      else failed_attempts + 1
    end,
    locked_until = case
      when (case
        when locked_until is not null and locked_until <= now() then 1
        else failed_attempts + 1
      end) >= 5 then now() + interval '15 minutes'
      else null
    end,
    credential_updated_at = now()
  where login_identifier = 'admin@internal.com'
  returning failed_attempts, locked_until into v_attempts, v_locked_until;

  if not found then
    raise exception 'Admin credential is not configured';
  end if;

  return query select coalesce(v_locked_until > now(), false), v_attempts;
end;
$function$;

create or replace function public.maker_clear_admin_login_failures()
returns void
language sql
security definer
set search_path = pg_catalog, public
as $function$
  update public.maker_credentials
  set failed_attempts = 0, locked_until = null, credential_updated_at = now()
  where login_identifier = 'admin@internal.com';
$function$;

revoke all on function public.maker_register_admin_login_failure() from public, anon, authenticated;
revoke all on function public.maker_clear_admin_login_failures() from public, anon, authenticated;
grant execute on function public.maker_register_admin_login_failure() to service_role;
grant execute on function public.maker_clear_admin_login_failures() to service_role;
