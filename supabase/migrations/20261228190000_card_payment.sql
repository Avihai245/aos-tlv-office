-- Card payment for meeting-room bookings, through Cardcom's hosted payment page. The Edge Function `cardcom` opens the page and asks Cardcom
-- for the result; these functions keep the books. Only the service role may call them.
-- Off until the switch is turned on:  update private.switches set is_on = true where name = 'card_payment';
-- While it is off, only an administrator can pay, and always 5 ILS: a real trial payment before customers see the option.
insert into private.switches (name) values ('card_payment') on conflict do nothing;

-- One row per payment page opened. The id goes to Cardcom as ReturnValue and comes back with the result.
create table if not exists private.card_deals (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  amount numeric(10, 2) not null check (amount > 0),
  low_profile_id text unique,
  state text not null default 'open' check (state in ('open', 'paid', 'problem')),
  tran_id text unique,
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create index if not exists card_deals_booking on private.card_deals (booking_id);
revoke all on private.card_deals from public, anon, authenticated;

-- On for everyone, or a trial for this administrator.
create or replace function public.card_payment_on(p_user uuid default null) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce((select is_on from private.switches where name = 'card_payment'), false)
      or exists (select 1 from public.profiles where id = p_user and role = 'admin') $$;

-- The customer's booking and its payment pages that may have been paid without us hearing about it yet.
create or replace function public.card_booking(p_booking uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('ref', b.ref, 'status', b.status, 'pay', b.pay,
    'open', coalesce((select jsonb_agg(d.id order by d.created_at) from private.card_deals d
                       where d.booking_id = b.id and d.state = 'open' and d.low_profile_id is not null and d.created_at > now() - interval '2 days'), '[]'::jsonb))
    from public.bookings b where b.id = p_booking and b.user_id = p_user $$;

-- Starts a payment: checks that the booking can still be paid and keeps its time for at least 25 more minutes, so it is not lost while paying:
-- Cardcom's page closes 20 minutes after it is opened (their default), and a payment begun at the last moment needs a little longer.
create or replace function public.card_deal_open(p_booking uuid, p_user uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_b public.bookings; v_deal uuid;
begin
  if not public.card_payment_on(p_user) then return jsonb_build_object('err', 'off'); end if;
  perform private.sweep_expired();
  select * into v_b from public.bookings where id = p_booking and user_id = p_user for update;
  if not found then return jsonb_build_object('err', 'nf'); end if;
  if v_b.status not in ('hold', 'pending_payment') or v_b.starts_at <= now() then return jsonb_build_object('err', 'expired'); end if;
  if not (v_b.total > 0) then return jsonb_build_object('err', 'price'); end if;
  if (select count(*) from private.card_deals where booking_id = v_b.id) >= 6 then return jsonb_build_object('err', 'locked'); end if;
  if not public.card_payment_on() then
    v_b.total := 5; -- an administrator's trial
    update public.bookings set total = v_b.total where id = v_b.id;
  end if;
  update public.bookings set expires_at = greatest(expires_at, now() + interval '25 minutes') where id = v_b.id;
  insert into private.card_deals (booking_id, amount) values (v_b.id, v_b.total) returning id into v_deal;
  return jsonb_build_object('deal', v_deal, 'amount', v_b.total, 'ref', v_b.ref, 'name', v_b.name, 'email', v_b.email, 'phone', v_b.phone, 'company', v_b.company,
    'date', to_char(v_b.starts_at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY'),
    'start', to_char(v_b.starts_at at time zone 'Asia/Jerusalem', 'HH24:MI'), 'end', to_char(v_b.ends_at at time zone 'Asia/Jerusalem', 'HH24:MI'));
end $$;

create or replace function public.card_deal_link(p_deal uuid, p_low_profile text) returns void
language sql security definer set search_path = '' as $$
  update private.card_deals set low_profile_id = p_low_profile where id = p_deal and low_profile_id is null $$;

create or replace function public.card_deal(p_deal uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('low_profile_id', low_profile_id, 'state', state) from private.card_deals where id = p_deal $$;

-- Records a charge that Cardcom confirmed. Safe to repeat: only the first call for a deal changes anything ('first').
-- A charge that cannot become a confirmed booking is never dropped. It is recorded and left for the office to refund ('problem').
create or replace function public.card_deal_settle(p_deal uuid, p_tran text, p_amount numeric) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_d private.card_deals; v_b public.bookings; v_r jsonb; v_err text; v_ref text := 'CC-' || p_tran; v_state text := 'paid';
begin
  if coalesce(p_tran, '') = '' or p_amount is null then raise exception 'card_deal_settle: transaction and amount are required'; end if;
  select * into v_d from private.card_deals where id = p_deal for update;
  if not found then return jsonb_build_object('err', 'nf'); end if;
  if v_d.state <> 'open' then return jsonb_build_object('state', v_d.state, 'first', false); end if;
  select * into v_b from public.bookings where id = v_d.booking_id for update;

  if abs(p_amount - v_d.amount) > 0.009 then
    v_err := 'amount';
  else
    if v_b.pay <> 'paid' and v_b.status in ('hold', 'pending_payment', 'expired', 'released') then
      -- The price agreed when the page was opened stands. A hold dropped by picking another time while paying can still be confirmed if the time is free.
      update public.bookings set total = v_d.amount, status = case when status = 'released' then 'expired' else status end where id = v_b.id;
    end if;
    v_r := public.record_payment(v_b.id, v_d.amount, v_ref, 'cardcom');
    v_err := v_r ->> 'err';
  end if;

  if v_err is not null then
    v_state := 'problem';
    insert into public.payments (booking_id, user_id, amount, ref, method, status, by_email)
    values (v_b.id, v_b.user_id, p_amount, v_ref, 'cardcom', 'verified', 'webhook') on conflict (ref) do nothing;
    if v_b.pay = 'paid' or v_b.status = 'confirmed' then
      update public.bookings set note = left(note || case when note = '' then '' else ' · ' end || 'חיוב נוסף בקארדקום, יש לזכות: ' || p_tran || ' (' || p_amount || ' ₪)', 500) where id = v_b.id;
    else
      update public.bookings set status = 'cancelled', pay = 'refund_pending', total = p_amount, expires_at = null where id = v_b.id;
    end if;
    perform private.booking_event(v_b.id, (select status from public.bookings where id = v_b.id), 'webhook', 'charged, needs a refund (' || v_err || ') ' || v_ref);
    perform private.audit('payment.problem', v_b.id::text);
  end if;

  update private.card_deals set state = v_state, tran_id = p_tran, settled_at = now() where id = v_d.id;
  select * into v_b from public.bookings where id = v_b.id;
  return jsonb_build_object('state', v_state, 'first', true, 'booking', jsonb_build_object('ref', v_b.ref, 'name', v_b.name, 'email', v_b.email, 'phone', v_b.phone,
    'company', v_b.company, 'amount', p_amount, 'date', to_char(v_b.starts_at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY'),
    'start', to_char(v_b.starts_at at time zone 'Asia/Jerusalem', 'HH24:MI'), 'end', to_char(v_b.ends_at at time zone 'Asia/Jerusalem', 'HH24:MI')));
end $$;

revoke all on function public.card_payment_on(uuid), public.card_booking(uuid, uuid), public.card_deal_open(uuid, uuid), public.card_deal_link(uuid, text),
  public.card_deal(uuid), public.card_deal_settle(uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.card_payment_on(uuid), public.card_booking(uuid, uuid), public.card_deal_open(uuid, uuid), public.card_deal_link(uuid, text),
  public.card_deal(uuid), public.card_deal_settle(uuid, text, numeric) to service_role;
