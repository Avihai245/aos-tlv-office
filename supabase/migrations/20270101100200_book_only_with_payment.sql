-- Customers book on the site only by paying: nothing can be held while card payment is off, and a booking can no longer be asked for
-- without paying. Turning card_payment on opens booking again. The office books in the calendar as before, and tenants use their hours.

CREATE OR REPLACE FUNCTION public.create_hold(p_room uuid, p_date date, p_start numeric, p_end numeric DEFAULT NULL::numeric, p_source text DEFAULT 'web'::text, p_utm text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid();
  v_user public.profiles; v_room public.rooms; v_set public.settings; v_pkg public.packages; v_hours public.room_hours;
  v_end numeric; v_from timestamptz; v_to timestamptz; v_member boolean; v_mine public.bookings; v_b public.bookings; v_q jsonb;
  v_now timestamp := now() at time zone 'Asia/Jerusalem'; v_today date; v_nowh numeric;
begin
  if v_uid is null then return jsonb_build_object('err', 'auth'); end if;
  select * into v_user from public.profiles where id = v_uid;
  if not found then return jsonb_build_object('err', 'auth'); end if;
  -- Hours are sold only against payment: while customers cannot pay by card they cannot book (an administrator still can, for a trial).
  if not public.card_payment_on() then return jsonb_build_object('err', 'closed'); end if;
  -- One at a time per person, so the limits below also count calls made at the same moment.
  perform pg_advisory_xact_lock(hashtextextended('holds:' || v_uid::text, 0));
  perform private.sweep_expired();
  if (select count(*) from public.bookings where user_id = v_uid and status = 'pending_payment' and not tenant
        and (expires_at is null or expires_at > now())) >= 2 then
    return jsonb_build_object('err', 'limit');
  end if;
  if (select count(*) from public.bookings where user_id = v_uid and created_at > now() - interval '1 hour') >= 12 then
    return jsonb_build_object('err', 'rate');
  end if;
  select * into v_room from public.rooms where id = p_room;
  if not found or v_room.status <> 'active' or not v_room.visible then return jsonb_build_object('err', 'room'); end if;
  if not (v_room.price > 0) then return jsonb_build_object('err', 'price'); end if;
  select * into v_set from public.settings where id = 1;
  v_today := v_now::date;
  v_nowh := extract(hour from v_now) + extract(minute from v_now) / 60.0;
  if p_date is null or p_start is null or p_date < v_today then return jsonb_build_object('err', 'slot'); end if;
  if p_date > v_today + v_set.window_days then return jsonb_build_object('err', 'window'); end if;
  v_member := private.is_member(v_uid);
  if p_date = v_today and not v_member then return jsonb_build_object('err', 'sameday'); end if;
  v_end := coalesce(p_end, p_start + 3);
  select * into v_pkg from public.packages where hours = v_end - p_start and p_start = any (starts) order by sort_order limit 1;
  if not found then return jsonb_build_object('err', 'slot'); end if;
  select * into v_hours from public.room_hours where room_id = p_room and dow = extract(dow from p_date)::int;
  if not found or p_start < v_hours.open_hour or v_end > v_hours.close_hour then return jsonb_build_object('err', 'slot'); end if;
  if p_date = v_today then
    if p_start <= v_nowh then return jsonb_build_object('err', 'slot'); end if;
    if p_start - v_nowh < v_set.sameday_lead_hours then return jsonb_build_object('err', 'lead'); end if;
  end if;
  v_from := private.at_local(p_date, p_start);
  v_to := private.at_local(p_date, v_end);
  v_q := private.quote(p_room, p_date, p_start, v_pkg.id, v_member);

  select * into v_mine from public.bookings where user_id = v_uid and status = 'hold' limit 1;
  if v_mine.id is not null and v_mine.room_id = p_room and v_mine.starts_at = v_from and v_mine.ends_at = v_to then
    update public.bookings
       set quote = v_q, -- asking again does not buy more time
            total = (v_q ->> 'total')::numeric
     where id = v_mine.id returning * into v_b;
    return jsonb_build_object('booking', private.booking_json(v_b));
  end if;
  -- Hours that were taken and not paid for, again and again, are not held for this person any more today.
  if v_user.role <> 'admin' and (select count(*) from public.bookings b where b.user_id = v_uid and b.room_id = p_room and b.created_at > now() - interval '24 hours'
        and b.status in ('hold', 'expired', 'released') and tstzrange(b.starts_at, b.ends_at, '[)') && tstzrange(v_from, v_to, '[)')) >= 4 then
    return jsonb_build_object('err', 'rate');
  end if;
  if private.slot_state(p_room, v_from, v_to, v_mine.id) <> 'free' then return jsonb_build_object('err', 'taken'); end if;

  begin
    if v_mine.id is not null then
      update public.bookings set status = 'released', expires_at = null where id = v_mine.id;
      perform private.booking_event(v_mine.id, 'released', 'customer', 'new selection');
    end if;
    insert into public.bookings (room_id, user_id, name, email, phone, company, starts_at, ends_at, package, status, pay,
                                 quote, total, source, utm, expires_at)
    values (p_room, v_uid, v_user.name, v_user.email, v_user.phone, v_user.company, v_from, v_to, v_pkg.id, 'hold', 'none',
            v_q, (v_q ->> 'total')::numeric, left(coalesce(nullif(trim(p_source), ''), 'web'), 40), left(coalesce(p_utm, ''), 160),
            now() + make_interval(mins => v_set.hold_minutes))
    returning * into v_b;
  exception when exclusion_violation then
    return jsonb_build_object('err', 'taken');
  end;
  perform private.booking_event(v_b.id, 'hold', v_user.email);
  perform private.audit('hold.create', v_b.id::text);
  return jsonb_build_object('booking', private.booking_json(v_b));
end $function$;
revoke execute on function public.request_booking(uuid) from public, anon, authenticated;
