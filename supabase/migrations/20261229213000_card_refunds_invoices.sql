-- Refunding a card payment from the back office, and the invoice of each payment in the customer's account.
-- The Edge Function `cardcom` talks to Cardcom; these functions keep the books. Only the service role may call them, and each takes the person it acts for.

-- Which document Cardcom issued. The customer reads their own payments, so the account page knows there is an invoice; its address is asked for on opening.
alter table public.payments add column if not exists doc_type text, add column if not exists doc_number bigint;
alter table private.card_deals add column if not exists doc_url text;

-- One row per attempt. 'sent' without an answer, and 'unknown', may have gone through: they block another attempt until someone has looked in Cardcom.
create table if not exists private.card_refunds (
  id uuid primary key default gen_random_uuid(),
  deal_id uuid not null references private.card_deals (id) on delete cascade,
  amount numeric(10, 2) not null check (amount > 0),
  cancel boolean not null default true,
  state text not null default 'sent' check (state in ('sent', 'done', 'failed', 'unknown')),
  error text not null default '',
  by_email text not null default '',
  created_at timestamptz not null default now(),
  settled_at timestamptz
);
create unique index if not exists card_refunds_once on private.card_refunds (deal_id) where state <> 'failed';
create index if not exists card_refunds_deal on private.card_refunds (deal_id);
revoke all on private.card_refunds from public, anon, authenticated;

create or replace function private.is_admin_user(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = p_user and role = 'admin') $$;

create or replace function public.card_payment_admin(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select private.is_admin_user(p_user) $$;

-- The card payments of a booking, for the back office. null when the person asking is not an administrator.
create or replace function public.card_charges(p_booking uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when private.is_admin_user(p_user) then coalesce((
    select jsonb_agg(jsonb_build_object('deal', d.id, 'payment', p.id, 'amount', p.amount, 'tran', d.tran_id, 'at', d.settled_at, 'extra', d.state = 'problem',
             'doc_type', p.doc_type, 'doc_number', p.doc_number, 'refund_payment', rp.id, 'refund_doc', rp.doc_number,
             'by_hand', exists (select 1 from public.payments m where m.booking_id = d.booking_id and m.method = 'refund'),
             'refund', (select jsonb_build_object('id', r.id, 'state', case when r.state = 'sent' and r.created_at < now() - interval '2 minutes' then 'unknown' else r.state end,
                                                  'error', r.error, 'at', coalesce(r.settled_at, r.created_at))
                          from private.card_refunds r where r.deal_id = d.id order by r.created_at desc limit 1)) order by d.settled_at)
      from private.card_deals d
      join public.payments p on p.ref = 'CC-' || d.tran_id
      left join public.payments rp on rp.ref = 'CR-' || d.tran_id
     where d.booking_id = p_booking and d.state in ('paid', 'problem')), '[]'::jsonb) end $$;

-- Reserves the refund before Cardcom is asked, so two presses or two administrators cannot refund the same payment twice.
create or replace function public.card_refund_open(p_deal uuid, p_user uuid, p_cancel boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_d private.card_deals; v_p public.payments; v_id uuid;
begin
  if not private.is_admin_user(p_user) then return jsonb_build_object('err', 'auth'); end if;
  select * into v_d from private.card_deals where id = p_deal and state in ('paid', 'problem') for update;
  if not found then return jsonb_build_object('err', 'nf'); end if;
  select * into v_p from public.payments where ref = 'CC-' || v_d.tran_id;
  if not found then return jsonb_build_object('err', 'nf'); end if;
  if exists (select 1 from private.card_refunds where deal_id = v_d.id and state <> 'failed')
     or exists (select 1 from public.payments where booking_id = v_d.booking_id and method = 'refund') then
    return jsonb_build_object('err', 'refunded');
  end if;
  insert into private.card_refunds (deal_id, amount, cancel, by_email)
  values (v_d.id, v_p.amount, coalesce(p_cancel, true), coalesce((select email from public.profiles where id = p_user), '')) returning id into v_id;
  return jsonb_build_object('refund', v_id, 'tran', v_d.tran_id, 'amount', v_p.amount, 'doc_type', v_p.doc_type, 'doc_number', v_p.doc_number);
end $$;

-- Records how it ended. 'done' books the refund once, marks the booking and, if asked, cancels it and frees the time.
create or replace function public.card_refund_close(p_refund uuid, p_state text, p_error text default '', p_doc_type text default null, p_doc_number bigint default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare v_r private.card_refunds; v_d private.card_deals; v_b public.bookings; v_main boolean;
begin
  if p_state not in ('done', 'failed', 'unknown') then raise exception 'card_refund_close: bad state'; end if;
  select * into v_r from private.card_refunds where id = p_refund for update;
  if not found then return jsonb_build_object('err', 'nf'); end if;
  if v_r.state in ('done', 'failed') then return jsonb_build_object('state', v_r.state, 'first', false); end if;
  update private.card_refunds set state = p_state, error = left(coalesce(p_error, ''), 300), settled_at = now() where id = v_r.id;
  select * into v_d from private.card_deals where id = v_r.deal_id;
  select * into v_b from public.bookings where id = v_d.booking_id for update;
  if p_state = 'done' then
    insert into public.payments (booking_id, user_id, amount, ref, method, status, by_email, doc_type, doc_number)
    values (v_b.id, v_b.user_id, -v_r.amount, 'CR-' || v_d.tran_id, 'cardcom', 'refund', v_r.by_email, p_doc_type, p_doc_number) on conflict (ref) do nothing;
    -- Paid twice: refunding the extra charge leaves the booking paid, as long as another payment for it still stands.
    v_main := v_d.state = 'paid' or not exists (
      select 1 from public.payments p where p.booking_id = v_b.id and p.status = 'verified' and p.ref <> 'CC-' || v_d.tran_id
         and not exists (select 1 from public.payments x where x.ref = 'CR-' || substr(p.ref, 4)));
    if v_main then
      update public.bookings set pay = 'refunded', status = case when v_r.cancel and status = 'confirmed' then 'cancelled' else status end
       where id = v_b.id returning * into v_b;
    end if;
    perform private.booking_event(v_b.id, v_b.status, v_r.by_email, 'refund ' || v_r.amount || ' CC-' || v_d.tran_id);
  end if;
  insert into public.audit_log (actor_id, actor_email, action, ref)
  values ((select id from public.profiles where email = v_r.by_email limit 1), v_r.by_email, 'payment.refund.' || p_state, v_b.id::text);
  return jsonb_build_object('state', p_state, 'first', true, 'booking', jsonb_build_object('ref', v_b.ref, 'name', v_b.name, 'email', v_b.email, 'phone', v_b.phone,
    'company', v_b.company, 'amount', v_r.amount, 'cancelled', v_b.status = 'cancelled', 'date', to_char(v_b.starts_at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY'),
    'start', to_char(v_b.starts_at at time zone 'Asia/Jerusalem', 'HH24:MI'), 'end', to_char(v_b.ends_at at time zone 'Asia/Jerusalem', 'HH24:MI')));
end $$;

-- After looking in Cardcom: whether a refund that got no answer went through.
create or replace function public.card_refund_resolve(p_refund uuid, p_user uuid, p_done boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if not private.is_admin_user(p_user) then return jsonb_build_object('err', 'auth'); end if;
  if not exists (select 1 from private.card_refunds where id = p_refund and (state = 'unknown' or (state = 'sent' and created_at < now() - interval '2 minutes'))) then
    return jsonb_build_object('err', 'status');
  end if;
  return public.card_refund_close(p_refund, case when p_done then 'done' else 'failed' end, 'checked by hand');
end $$;

-- The phone number the customer gave on Cardcom's page: kept for the booking and the account when they have none. A number already there is not replaced.
create or replace function public.card_phone_set(p_deal uuid, p_phone text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_phone text := left(trim(coalesce(p_phone, '')), 30); v_booking uuid; v_user uuid;
begin
  if length(regexp_replace(v_phone, '\D', '', 'g')) < 9 then return; end if;
  select b.id, b.user_id into v_booking, v_user from private.card_deals d join public.bookings b on b.id = d.booking_id where d.id = p_deal;
  update public.bookings set phone = v_phone where id = v_booking and coalesce(phone, '') = '';
  update public.profiles set phone = v_phone where id = v_user and coalesce(phone, '') = '';
end $$;

create or replace function public.card_doc_set(p_deal uuid, p_type text, p_number bigint, p_url text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_tran text;
begin
  update private.card_deals set doc_url = coalesce(p_url, doc_url) where id = p_deal returning tran_id into v_tran;
  update public.payments set doc_type = p_type, doc_number = p_number where ref = 'CC-' || v_tran and doc_number is null;
end $$;

-- What is needed to open the document of a payment, for the person who paid or an administrator.
create or replace function public.card_doc(p_payment uuid, p_user uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('refund', p.status = 'refund', 'type', p.doc_type, 'number', p.doc_number, 'low_profile_id', d.low_profile_id, 'url', case when p.status = 'verified' then d.doc_url end)
    from public.payments p join private.card_deals d on d.tran_id = substr(p.ref, 4)
   where p.id = p_payment and p.method = 'cardcom' and p.doc_number is not null and (p.user_id = p_user or private.is_admin_user(p_user)) $$;

revoke all on function private.is_admin_user(uuid), public.card_payment_admin(uuid), public.card_charges(uuid, uuid), public.card_refund_open(uuid, uuid, boolean), public.card_refund_close(uuid, text, text, text, bigint),
  public.card_refund_resolve(uuid, uuid, boolean), public.card_phone_set(uuid, text), public.card_doc_set(uuid, text, bigint, text), public.card_doc(uuid, uuid) from public, anon, authenticated;
grant execute on function public.card_payment_admin(uuid), public.card_charges(uuid, uuid), public.card_refund_open(uuid, uuid, boolean), public.card_refund_close(uuid, text, text, text, bigint),
  public.card_refund_resolve(uuid, uuid, boolean), public.card_phone_set(uuid, text), public.card_doc_set(uuid, text, bigint, text), public.card_doc(uuid, uuid) to service_role;
