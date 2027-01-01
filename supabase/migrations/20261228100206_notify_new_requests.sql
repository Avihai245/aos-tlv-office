-- Tells the office about every new enquiry (contact form, office, tour, membership) and every room booking request.
-- The database posts the details to a webhook, which sends the email. The webhook address is a secret and lives in Vault under the
-- name 'notify_webhook_url'; without it nothing is sent. A failure here never blocks the visitor's request.
create extension if not exists pg_net;

create or replace function private.notify_request(p_payload jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_url text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'notify_webhook_url' limit 1;
  if coalesce(v_url, '') = '' then return; end if;
  perform net.http_post(url := v_url, body := p_payload, headers := '{"Content-Type": "application/json"}'::jsonb, timeout_milliseconds := 10000);
exception when others then
  raise warning 'notify_request failed: %', sqlerrm;
end $$;
revoke all on function private.notify_request(jsonb) from public, anon, authenticated;

create or replace function private.inquiry_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify_request(jsonb_build_object(
    'type', 'inquiry', 'id', new.id, 'kind', new.kind, 'interest', new.interest, 'name', new.name, 'phone', new.phone,
    'email', new.email, 'msg', new.msg, 'source', new.source,
    'office', (select o.name_he from public.offices o where o.id = new.office_id)));
  return null;
exception when others then
  raise warning 'inquiry_notify failed: %', sqlerrm;
  return null;
end $$;
revoke all on function private.inquiry_notify() from public, anon, authenticated;

create or replace function private.booking_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform private.notify_request(jsonb_build_object(
    'type', 'booking', 'id', new.id, 'ref', new.ref, 'name', new.name, 'phone', new.phone, 'email', new.email, 'company', new.company,
    'date', to_char(new.starts_at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY'),
    'start', to_char(new.starts_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
    'end', to_char(new.ends_at at time zone 'Asia/Jerusalem', 'HH24:MI'),
    'total', new.total,
    'expires', to_char(new.expires_at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY HH24:MI')));
  return null;
exception when others then
  raise warning 'booking_notify failed: %', sqlerrm;
  return null;
end $$;
revoke all on function private.booking_notify() from public, anon, authenticated;

create trigger inquiries_notify after insert on public.inquiries
  for each row execute function private.inquiry_notify();
create trigger bookings_notify after update of status on public.bookings
  for each row when (new.status = 'pending_payment' and old.status is distinct from new.status)
  execute function private.booking_notify();
