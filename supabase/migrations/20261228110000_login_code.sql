-- Sign-in with a code sent by email. The Edge Function login-code asks Supabase Auth for a one-time code and sends it through Amazon SES,
-- from office@aostlv.com. Needs public.ses_config() and the SES key in Vault (migration ses_setup).
-- It stays off until the switch below is turned on:  update private.switches set is_on = true where name = 'login_code';
create table if not exists private.switches (name text primary key, is_on boolean not null default false);
revoke all on private.switches from public, anon, authenticated;
insert into private.switches (name) values ('login_code') on conflict do nothing;

-- One row per code sent, only to limit how many can be sent. Kept for a day.
create table if not exists private.login_code_log (
  id bigint generated always as identity primary key,
  email text not null,
  ip text not null,
  created_at timestamptz not null default now()
);
create index if not exists login_code_log_email on private.login_code_log (email, created_at);
create index if not exists login_code_log_created on private.login_code_log (created_at);
revoke all on private.login_code_log from public, anon, authenticated;

create or replace function public.login_code_ready() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select is_on from private.switches where name = 'login_code'), false)
     and (select count(*) from vault.secrets where name in ('ses_access_key_id', 'ses_secret_access_key', 'ses_region')) = 3 $$;

-- Counts this request and says whether a code may be sent: one a minute and 6 an hour per address, 20 an hour per visitor, 300 a day in all.
-- 'unconfirmed' is the account of an address nobody has proved to own yet; see the function for why it matters.
create or replace function public.login_code_begin(p_email text, p_ip text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_email text := lower(trim(p_email)); v_unconfirmed uuid;
begin
  perform pg_advisory_xact_lock(hashtext('login_code'));
  delete from private.login_code_log where created_at < now() - interval '1 day';
  if exists (select 1 from private.login_code_log where email = v_email and created_at > now() - interval '55 seconds') then
    return jsonb_build_object('err', 'wait');
  end if;
  if (select count(*) from private.login_code_log where email = v_email and created_at > now() - interval '1 hour') >= 6
     or (p_ip <> '' and (select count(*) from private.login_code_log where ip = p_ip and created_at > now() - interval '1 hour') >= 20)
     or (select count(*) from private.login_code_log) >= 300 then
    return jsonb_build_object('err', 'locked');
  end if;
  insert into private.login_code_log (email, ip) values (v_email, left(coalesce(p_ip, ''), 60));
  select id into v_unconfirmed from auth.users where email = v_email and email_confirmed_at is null and not is_sso_user limit 1;
  return jsonb_build_object('ok', true, 'unconfirmed', v_unconfirmed);
end $$;

revoke all on function public.login_code_ready(), public.login_code_begin(text, text) from public, anon, authenticated;
grant execute on function public.login_code_ready(), public.login_code_begin(text, text) to service_role;
