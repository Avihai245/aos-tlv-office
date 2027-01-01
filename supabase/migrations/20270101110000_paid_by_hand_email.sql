-- A booking the office marks as paid sends the customer the same confirmation as one paid by card. Card payments are emailed by the Edge Function
-- `cardcom` itself, which also knows about the invoice. Here the database only says which payment; the function reads the booking and its address itself,
-- so a call can never choose who gets an email. A failure here never stops the payment from being recorded.

-- What the email needs, or null when none should be sent: the room is not confirmed and paid, the meeting has started, there is no address,
-- or it is the office booking for itself (an administrator's address). 'account' says whether the customer can see the booking on the site.
create or replace function public.paid_by_hand(p_payment uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ref', b.ref, 'name', b.name, 'email', b.email, 'phone', b.phone, 'company', b.company, 'amount', p.amount, 'account', b.user_id is not null,
    'date', to_char(b.starts_at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY'),
    'start', to_char(b.starts_at at time zone 'Asia/Jerusalem', 'HH24:MI'), 'end', to_char(b.ends_at at time zone 'Asia/Jerusalem', 'HH24:MI'))
    from public.payments p join public.bookings b on b.id = p.booking_id
   where p.id = p_payment and p.status = 'verified' and p.method <> 'cardcom'
     and b.status = 'confirmed' and b.pay = 'paid' and b.starts_at > now() and b.email <> ''
     and not exists (select 1 from public.profiles a where a.role = 'admin' and (a.id = b.user_id or lower(a.email) = lower(b.email))) $$;
revoke all on function public.paid_by_hand(uuid) from public, anon, authenticated;
grant execute on function public.paid_by_hand(uuid) to service_role;

create or replace function private.paid_by_hand_notify() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_url text; v_secret text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'notify_webhook_url' limit 1;
  select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'notify_secret' limit 1;
  -- Only ever to this project's own functions.
  if v_secret is null or v_url !~ '^https://[a-z0-9]+\.supabase\.co/functions/v1/' then return null; end if;
  perform net.http_post(url := substring(v_url from '^https://[a-z0-9]+\.supabase\.co/functions/v1/') || 'cardcom?paid=' || new.id, body := '{}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-notify-secret', v_secret), timeout_milliseconds := 15000);
  return null;
exception when others then
  raise warning 'paid_by_hand_notify failed: %', sqlerrm;
  return null;
end $$;
revoke all on function private.paid_by_hand_notify() from public, anon, authenticated;

drop trigger if exists payments_paid_by_hand on public.payments;
create trigger payments_paid_by_hand after insert on public.payments
  for each row when (new.status = 'verified' and new.method <> 'cardcom') execute function private.paid_by_hand_notify();
