-- Connects Amazon SES without anyone copying keys: a one-time setup command, run in AWS CloudShell, creates a key that may only send as
-- office@aostlv.com and hands it to the Edge Function ses-setup, which stores it in Vault here. Only a hash of the one-time token is kept.
create table if not exists private.ses_setup (
  token_hash text primary key,
  expires_at timestamptz not null,
  used_at timestamptz,
  report jsonb
);
revoke all on private.ses_setup from public, anon, authenticated;

create or replace function public.ses_setup_valid(p_token text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.ses_setup
    where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and used_at is null and expires_at > now()) $$;

create or replace function public.ses_setup_save(p_token text, p_key text, p_secret text, p_region text, p_report jsonb) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v record; v_id uuid;
begin
  if p_key !~ '^[A-Z0-9]{16,128}$' or p_secret !~ '^[A-Za-z0-9/+=]{30,128}$' or p_region !~ '^[a-z]{2}-[a-z]+-[0-9]$' then return false; end if;
  update private.ses_setup set used_at = now(), report = p_report
   where token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex') and used_at is null and expires_at > now();
  if not found then return false; end if;
  for v in select * from (values ('ses_access_key_id', p_key), ('ses_secret_access_key', p_secret), ('ses_region', p_region)) x(n, s) loop
    select id into v_id from vault.secrets where name = v.n;
    if v_id is null then perform vault.create_secret(v.s, v.n, 'Amazon SES, used by the Edge Function notify-office');
    else perform vault.update_secret(v_id, v.s); end if;
  end loop;
  return true;
end $$;

create or replace function public.ses_config() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(name, decrypted_secret), '{}'::jsonb) from vault.decrypted_secrets
   where name in ('ses_access_key_id', 'ses_secret_access_key', 'ses_region') $$;

revoke all on function public.ses_setup_valid(text), public.ses_setup_save(text, text, text, text, jsonb), public.ses_config() from public, anon, authenticated;
grant execute on function public.ses_setup_valid(text), public.ses_setup_save(text, text, text, text, jsonb), public.ses_config() to service_role;
