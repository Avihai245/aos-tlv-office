-- Hours are reserved only once they are paid for (Avihai, 2027-01-01). A booking request without payment is kept for the office, but does not take its hours:
-- they stay open to everyone, and the first booking that is paid, or confirmed by the office, gets them. Only a hold, for the minutes of paying, and a
-- confirmed booking close the calendar.
alter table public.bookings
  drop constraint bookings_no_overlap,
  add constraint bookings_no_overlap exclude using gist (room_id with =, private.busy(starts_at, ends_at) with &&)
    where (status in ('hold', 'confirmed'));

CREATE OR REPLACE FUNCTION private.slot_state(p_room uuid, p_from timestamp with time zone, p_to timestamp with time zone, p_ignore uuid DEFAULT NULL::uuid)
 RETURNS text
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select case
    when exists (select 1 from public.bookings b where b.room_id = p_room and b.id is distinct from p_ignore
                   and b.status = 'confirmed' and private.busy(b.starts_at, b.ends_at) && private.busy(p_from, p_to)) then 'booked'
    when exists (select 1 from public.bookings b where b.room_id = p_room and b.id is distinct from p_ignore
                   and b.status = 'hold' and (b.expires_at is null or b.expires_at > now())
                   and private.busy(b.starts_at, b.ends_at) && private.busy(p_from, p_to)) then 'held'
    when exists (select 1 from public.blocks k where k.room_id = p_room
                   and tstzrange(k.starts_at, k.ends_at, '[)') && tstzrange(p_from, p_to, '[)')) then 'blocked'
    else 'free' end $function$;

CREATE OR REPLACE FUNCTION private.bookings_vs_blocks()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  if new.status in ('hold', 'confirmed') then
    perform pg_advisory_xact_lock(hashtextextended(new.room_id::text, 0));
    if exists (select 1 from public.blocks k where k.room_id = new.room_id
               and tstzrange(k.starts_at, k.ends_at, '[)') && tstzrange(new.starts_at, new.ends_at, '[)')) then
      raise exception 'slot is blocked' using errcode = '23P01';
    end if;
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION private.blocks_vs_bookings()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.room_id::text, 0));
  if exists (select 1 from public.bookings b where b.room_id = new.room_id
             and b.status in ('hold', 'confirmed')
             and (b.status = 'confirmed' or b.expires_at is null or b.expires_at > now())
             and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(new.starts_at, new.ends_at, '[)')) then
    raise exception 'slot is booked' using errcode = '23P01';
  end if;
  return new;
end $function$;

CREATE OR REPLACE FUNCTION public.card_deal_open(p_booking uuid, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_b public.bookings; v_deal uuid;
begin
  if not public.card_payment_on(p_user) then return jsonb_build_object('err', 'off'); end if;
  perform pg_advisory_xact_lock(hashtextextended('holds:' || p_user::text, 0));
  perform private.sweep_expired();
  select * into v_b from public.bookings where id = p_booking and user_id = p_user for update;
  if not found then return jsonb_build_object('err', 'nf'); end if;
  if v_b.status not in ('hold', 'pending_payment') or v_b.starts_at <= now() then return jsonb_build_object('err', 'expired'); end if;
  if not (v_b.total > 0) then return jsonb_build_object('err', 'price'); end if;
  -- Opening the payment page again and again must not keep the time without paying.
  if v_b.status = 'hold' and coalesce((select max(e.at) from public.booking_events e where e.booking_id = v_b.id and e.status = 'hold'), v_b.created_at) < now() - interval '30 minutes' then
    return jsonb_build_object('err', 'expired');
  end if;
  if (select count(*) from private.card_deals where booking_id = v_b.id) >= 6 then return jsonb_build_object('err', 'locked'); end if;
  -- A request does not hold its time, so paying for it takes the time first, if it is still free.
  if v_b.status = 'pending_payment' then
    begin
      update public.bookings set status = 'released', expires_at = null where user_id = p_user and status = 'hold';
      update public.bookings set status = 'hold', pay = 'none', expires_at = now() + interval '25 minutes' where id = v_b.id;
    exception when exclusion_violation then return jsonb_build_object('err', 'taken');
    end;
    perform private.booking_event(v_b.id, 'hold', v_b.email, 'paying for a request');
  end if;
  if not public.card_payment_on() then
    v_b.total := 5; -- an administrator's trial
    update public.bookings set total = v_b.total where id = v_b.id;
  end if;
  update public.bookings set expires_at = greatest(expires_at, now() + interval '25 minutes') where id = v_b.id;
  insert into private.card_deals (booking_id, amount) values (v_b.id, v_b.total) returning id into v_deal;
  return jsonb_build_object('deal', v_deal, 'amount', v_b.total, 'ref', v_b.ref, 'name', v_b.name, 'email', v_b.email, 'phone', v_b.phone, 'company', v_b.company,
    'date', to_char(v_b.starts_at at time zone 'Asia/Jerusalem', 'DD.MM.YYYY'),
    'start', to_char(v_b.starts_at at time zone 'Asia/Jerusalem', 'HH24:MI'), 'end', to_char(v_b.ends_at at time zone 'Asia/Jerusalem', 'HH24:MI'));
end $function$;
