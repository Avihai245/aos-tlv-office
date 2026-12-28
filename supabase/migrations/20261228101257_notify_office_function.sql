-- Request alerts move to the Edge Function notify-office (Amazon SES). The function accepts a call only with the secret kept in Vault as
-- 'notify_secret'; the database sends it only to the project's own Edge Functions, never to another address.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'notify_secret') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'notify_secret', 'Proves to the Edge Function notify-office that the database is calling');
  end if;
end $$;

create or replace function public.notify_secret_ok(p_secret text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from vault.decrypted_secrets where name = 'notify_secret' and decrypted_secret = p_secret) $$;
revoke all on function public.notify_secret_ok(text) from public, anon, authenticated;
grant execute on function public.notify_secret_ok(text) to service_role;

create or replace function private.notify_request(p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_headers jsonb := '{"Content-Type": "application/json"}'; v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'notify_webhook_url' limit 1;
  if coalesce(v_url, '') = '' then return; end if;
  if v_url ~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/' then
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'notify_secret' limit 1;
    v_headers := v_headers || jsonb_build_object('x-notify-secret', coalesce(v_secret, ''));
  end if;
  perform net.http_post(url := v_url, body := p_payload, headers := v_headers, timeout_milliseconds := 10000);
exception when others then
  raise warning 'notify_request failed: %', sqlerrm;
end $$;
