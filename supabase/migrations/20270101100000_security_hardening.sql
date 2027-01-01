-- Closes what the security review of 2027-01-01 found. Nothing here changes how a customer books and pays.

-- 1. Public availability: a start date in the past, or '-infinity', is read as today.
CREATE OR REPLACE FUNCTION public.get_day_slots(p_room uuid, p_from date DEFAULT NULL::date, p_days integer DEFAULT 14, p_pkg text DEFAULT 'p3'::text)
 RETURNS TABLE(day date, start_hour numeric, end_hour numeric, pkg text, state text, price numeric, total numeric)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_room public.rooms; v_pkg public.packages; v_set public.settings; v_hours public.room_hours;
  v_uid uuid := auth.uid(); v_member boolean := false;
  v_now timestamp := now() at time zone 'Asia/Jerusalem'; v_today date; v_nowh numeric;
  v_d date; v_last date; v_s numeric; v_state text; v_q jsonb;
begin
  select * into v_room from public.rooms where id = p_room and visible;
  if not found then return; end if;
  select * into v_pkg from public.packages where id = coalesce(p_pkg, 'p3');
  if not found then return; end if;
  select * into v_set from public.settings where id = 1;
  if v_uid is not null then v_member := private.is_member(v_uid); end if;
  v_today := v_now::date;
  v_nowh := extract(hour from v_now) + extract(minute from v_now) / 60.0;
  v_d := greatest(coalesce(p_from, v_today), v_today); -- also keeps out '-infinity', which would never end
  v_last := least(v_d + (greatest(1, least(coalesce(p_days, 14), 62)) - 1), v_today + v_set.window_days);
  while v_d <= v_last loop
    select * into v_hours from public.room_hours where room_id = p_room and dow = extract(dow from v_d)::int;
    if found then
      foreach v_s in array v_pkg.starts loop
        if v_s >= v_hours.open_hour and v_s + v_pkg.hours <= v_hours.close_hour then
          v_state := private.slot_state(p_room, private.at_local(v_d, v_s), private.at_local(v_d, v_s + v_pkg.hours));
          if v_state = 'free' then
            if v_d < v_today or (v_d = v_today and v_s <= v_nowh) then v_state := 'past';
            elsif v_d = v_today and not v_member then v_state := 'members_only';
            elsif v_d = v_today and v_s - v_nowh < v_set.sameday_lead_hours then v_state := 'past';
            end if;
          end if;
          v_q := private.quote(p_room, v_d, v_s, v_pkg.id, v_member);
          day := v_d; start_hour := v_s; end_hour := v_s + v_pkg.hours; pkg := v_pkg.id; state := v_state;
          price := (v_q ->> 'unit')::numeric; total := (v_q ->> 'total')::numeric;
          return next;
        end if;
      end loop;
    end if;
    v_d := v_d + 1;
  end loop;
end $function$;

-- 2. Holding time without paying: no renewing, and a limit on taking the same hours over and over.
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

CREATE OR REPLACE FUNCTION public.card_deal_open(p_booking uuid, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_b public.bookings; v_deal uuid;
begin
  if not public.card_payment_on(p_user) then return jsonb_build_object('err', 'off'); end if;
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

-- 3. An account becomes an administrator or a tenant only after its owner has proved the email address is theirs.
CREATE OR REPLACE FUNCTION public.admin_set_role(p_user uuid, p_role text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_p public.profiles;
begin
  if not private.is_admin() then return jsonb_build_object('err', 'auth'); end if;
  if p_role not in ('admin', 'customer') then return jsonb_build_object('err', 'role'); end if;
  if p_user = auth.uid() then return jsonb_build_object('err', 'self'); end if;
  if p_role = 'admin' and not exists (select 1 from auth.users where id = p_user and email_confirmed_at is not null) then return jsonb_build_object('err', 'unconfirmed'); end if;
  update public.profiles set role = p_role where id = p_user returning * into v_p;
  if not found then return jsonb_build_object('err', 'nf'); end if;
  if p_role = 'admin' then delete from public.office_tenants where user_id = p_user; end if;
  perform private.audit('role.' || p_role, p_user::text);
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_link_tenant(p_office uuid, p_user uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_o public.offices; v_p public.profiles;
begin
  if not private.is_admin() then return jsonb_build_object('err', 'auth'); end if;
  select * into v_o from public.offices where id = p_office;
  if not found then return jsonb_build_object('err', 'nf'); end if;
  select * into v_p from public.profiles where id = p_user and role = 'customer';
  if not found then return jsonb_build_object('err', 'taken'); end if;
  if not exists (select 1 from auth.users where id = p_user and email_confirmed_at is not null) then return jsonb_build_object('err', 'unconfirmed'); end if;
  delete from public.office_tenants where user_id = p_user and office_id <> p_office;
  insert into public.office_tenants (office_id, user_id, created_by) values (p_office, p_user, auth.uid()) on conflict do nothing;
  update public.profiles set type = 'tenant' where id = p_user;
  update public.offices set status = 'occupied' where id = p_office and status in ('available', 'unset');
  insert into public.office_admin (office_id, tenant_name, tenant_email, tenant_phone, tenant_since)
  values (p_office, coalesce(nullif(v_p.company, ''), v_p.name), v_p.email, v_p.phone, private.local_date(now()))
  on conflict (office_id) do update
    set tenant_name = coalesce(nullif(public.office_admin.tenant_name, ''), excluded.tenant_name),
        tenant_email = coalesce(nullif(public.office_admin.tenant_email, ''), excluded.tenant_email),
        tenant_phone = coalesce(nullif(public.office_admin.tenant_phone, ''), excluded.tenant_phone),
        tenant_since = coalesce(public.office_admin.tenant_since, excluded.tenant_since);
  perform private.audit('tenant.create', p_office::text || ':' || v_p.email);
  return jsonb_build_object('ok', true);
end $function$;

-- 4. Pictures in a service ticket are opened by the office, so only plain https addresses are kept.
CREATE OR REPLACE FUNCTION public.open_ticket(p_kind text, p_subject text, p_msg text DEFAULT ''::text, p_images text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_uid uuid := auth.uid(); v_user public.profiles; v_office uuid; v_t public.tickets; v_subject text := left(trim(coalesce(p_subject, '')), 120); v_msg text := left(trim(coalesce(p_msg, '')), 3000);
begin
  if v_uid is null then return jsonb_build_object('err', 'auth'); end if;
  select * into v_user from public.profiles where id = v_uid;
  if not found then return jsonb_build_object('err', 'auth'); end if;
  select office_id into v_office from public.office_tenants where user_id = v_uid;
  if v_office is null then return jsonb_build_object('err', 'tenant'); end if;
  if v_subject = '' then return jsonb_build_object('err', 'subject'); end if;
  insert into public.tickets (office_id, user_id, kind, subject, images)
  values (v_office, v_uid, case when p_kind = 'request' then 'request' else 'fault' end, v_subject, array(select u from unnest(coalesce(p_images, '{}')) u where length(u) <= 500 and u ~ '^https://[^[:space:]"<>]+$' limit 3))
  returning * into v_t;
  if v_msg <> '' then
    insert into public.ticket_messages (ticket_id, author_id, by, name, text) values (v_t.id, v_uid, 'tenant', coalesce(nullif(v_user.name, ''), v_user.email), v_msg);
  end if;
  perform private.audit('ticket.open', v_t.id::text);
  return jsonb_build_object('ticket', to_jsonb(v_t));
end $function$;

-- 5. A tenant books without paying only within the hours included in the rent.
CREATE OR REPLACE FUNCTION public.tenant_book(p_date date, p_start numeric, p_hours integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_uid uuid := auth.uid(); v_user public.profiles; v_o public.offices; v_room public.rooms; v_set public.settings; v_hours public.room_hours;
  v_start numeric := floor(coalesce(p_start, -1)); v_from timestamptz; v_to timestamptz; v_used numeric; v_free numeric; v_paid numeric;
  v_rate numeric; v_base numeric; v_tax numeric := 0; v_total numeric; v_q jsonb; v_b public.bookings;
  v_now timestamp := now() at time zone 'Asia/Jerusalem'; v_today date; v_nowh numeric;
begin
  if v_uid is null then return jsonb_build_object('err', 'auth'); end if;
  select * into v_user from public.profiles where id = v_uid;
  if not found then return jsonb_build_object('err', 'auth'); end if;
  select o.* into v_o from public.offices o join public.office_tenants t on t.office_id = o.id where t.user_id = v_uid;
  if not found then return jsonb_build_object('err', 'tenant'); end if;
  select * into v_room from public.rooms where status = 'active' order by sort_order limit 1;
  if not found then return jsonb_build_object('err', 'room'); end if;
  if p_date is null or v_start < 0 or p_hours is null or p_hours < 1 then return jsonb_build_object('err', 'slot'); end if;
  select * into v_set from public.settings where id = 1;
  v_today := v_now::date;
  v_nowh := extract(hour from v_now) + extract(minute from v_now) / 60.0;
  if p_date < v_today or (p_date = v_today and v_start < v_nowh) then return jsonb_build_object('err', 'slot'); end if;
  if p_date > v_today + v_set.window_days then return jsonb_build_object('err', 'window'); end if;
  select * into v_hours from public.room_hours where room_id = v_room.id and dow = extract(dow from p_date)::int;
  if not found or v_start < v_hours.open_hour or v_start + p_hours > v_hours.close_hour then return jsonb_build_object('err', 'slot'); end if;
  perform private.sweep_expired();
  v_from := private.at_local(p_date, v_start);
  v_to := private.at_local(p_date, v_start + p_hours);
  if private.slot_state(v_room.id, v_from, v_to) <> 'free' then return jsonb_build_object('err', 'taken'); end if;

  perform pg_advisory_xact_lock(hashtextextended('office:' || v_o.id::text, 0));
  select coalesce(sum(free_hours), 0) into v_used from public.bookings
   where office_id = v_o.id and tenant and status = 'confirmed' and to_char(private.local_date(starts_at), 'YYYY-MM') = to_char(p_date, 'YYYY-MM');
  v_free := least(p_hours, greatest(0, v_o.free_hours - v_used));
  v_paid := p_hours - v_free;
  if v_paid > 0 then return jsonb_build_object('err', 'hours'); end if; -- more than the hours included in the rent: booked and paid like any customer
  v_rate := coalesce(v_o.hour_rate, round(v_room.price / 3));
  v_base := v_paid * v_rate;
  v_total := v_base;
  if v_set.tax_mode = 'added' then v_tax := round(v_base * v_set.tax_pct / 100, 2); v_total := v_base + v_tax;
  elsif v_set.tax_mode = 'included' then v_tax := round(v_base - v_base / (1 + v_set.tax_pct / 100), 2);
  end if;
  v_q := jsonb_build_object('base', v_base, 'unit', v_rate, 'blocks', 1, 'disc', 0, 'extras', '[]'::jsonb, 'sub', v_base, 'tax', v_tax,
                            'taxMode', v_set.tax_mode, 'taxPct', v_set.tax_pct, 'total', round(v_total, 2), 'tenant', true,
                            'hours', p_hours, 'freeHours', v_free, 'paidHours', v_paid);
  begin
    insert into public.bookings (room_id, user_id, name, email, phone, company, starts_at, ends_at, status, pay, quote, total, source,
                                 tenant, office_id, free_hours, paid_hours)
    values (v_room.id, v_uid, v_user.name, v_user.email, v_user.phone, v_user.company, v_from, v_to, 'confirmed',
            case when v_paid > 0 then 'unpaid' else 'none' end, v_q, round(v_total, 2), 'tenant', true, v_o.id, v_free, v_paid)
    returning * into v_b;
  exception when exclusion_violation then return jsonb_build_object('err', 'taken');
  end;
  perform private.booking_event(v_b.id, 'confirmed', v_user.email, 'tenant booking · ' || v_o.code);
  perform private.audit('tenant.book', v_b.id::text);
  return jsonb_build_object('booking', private.booking_json(v_b));
end $function$;

-- 6. The office always comes first: a block or a manual booking takes over hours that someone holds but is not paying for right now.
--    Someone who is already on the payment page keeps the time until it runs out.
create or replace function private.drop_unpaid_holds(p_room uuid, p_from timestamptz, p_to timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  for v_id in
    update public.bookings b set status = 'released', expires_at = null
     where b.room_id = p_room and b.status = 'hold' and private.busy(b.starts_at, b.ends_at) && tstzrange(p_from, p_to, '[)')
       and not exists (select 1 from private.card_deals d where d.booking_id = b.id and d.state = 'open')
    returning b.id
  loop
    perform private.booking_event(v_id, 'released', private.actor_email(), 'taken by the office');
  end loop;
end $$;
revoke all on function private.drop_unpaid_holds(uuid, timestamptz, timestamptz) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.admin_add_block(p_room uuid, p_date date, p_start numeric, p_end numeric, p_reason text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_from timestamptz; v_to timestamptz; v_r uuid; v_ids uuid[];
begin
  if not private.is_admin() then return jsonb_build_object('err', 'auth'); end if;
  if p_date is null or p_start is null or p_end is null or not (p_end > p_start) then return jsonb_build_object('err', 'range'); end if;
  v_from := private.at_local(p_date, p_start);
  v_to := private.at_local(p_date, p_end);
  select array_agg(id) into v_ids from public.rooms where p_room is null or id = p_room;
  if v_ids is null then return jsonb_build_object('err', 'nf'); end if;
  perform private.sweep_expired();
  begin
    foreach v_r in array v_ids loop
      perform private.drop_unpaid_holds(v_r, v_from, v_to);
      insert into public.blocks (room_id, starts_at, ends_at, reason, created_by)
      values (v_r, v_from, v_to, left(coalesce(p_reason, ''), 200), auth.uid());
    end loop;
  exception when exclusion_violation then return jsonb_build_object('err', 'conflict');
  end;
  return jsonb_build_object('ok', true);
end $function$;

CREATE OR REPLACE FUNCTION public.admin_create_booking(p_room uuid, p_date date, p_start numeric, p_end numeric, p_name text, p_email text DEFAULT ''::text, p_phone text DEFAULT ''::text, p_paid boolean DEFAULT false, p_note text DEFAULT ''::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_name text := left(trim(coalesce(p_name, '')), 80); v_email text := lower(left(trim(coalesce(p_email, '')), 120));
  v_room public.rooms; v_pkg public.packages; v_hours public.room_hours; v_uid uuid; v_prof public.profiles;
  v_from timestamptz; v_to timestamptz; v_q jsonb; v_b public.bookings; v_who text;
  v_now timestamp := now() at time zone 'Asia/Jerusalem'; v_nowh numeric;
begin
  if not private.is_admin() then return jsonb_build_object('err', 'auth'); end if;
  if v_name = '' then return jsonb_build_object('err', 'name'); end if;
  if v_email <> '' and not private.email_ok(v_email) then return jsonb_build_object('err', 'email'); end if;
  select * into v_room from public.rooms where id = p_room;
  if not found then return jsonb_build_object('err', 'room'); end if;
  perform private.sweep_expired();
  select * into v_pkg from public.packages where hours = coalesce(p_end, p_start + 3) - p_start and p_start = any (starts) order by sort_order limit 1;
  if not found then select * into v_pkg from public.packages order by sort_order limit 1; end if;
  select * into v_hours from public.room_hours where room_id = p_room and dow = extract(dow from p_date)::int;
  if not found or p_start < v_hours.open_hour or p_start + v_pkg.hours > v_hours.close_hour or not (p_start = any (v_pkg.starts)) then
    return jsonb_build_object('err', 'slot');
  end if;
  v_nowh := extract(hour from v_now) + extract(minute from v_now) / 60.0;
  if p_date < v_now::date or (p_date = v_now::date and p_start <= v_nowh) then return jsonb_build_object('err', 'slot'); end if;
  v_from := private.at_local(p_date, p_start);
  v_to := private.at_local(p_date, p_start + v_pkg.hours);
  if private.slot_state(p_room, v_from, v_to) = 'held' then perform private.drop_unpaid_holds(p_room, v_from, v_to + interval '15 minutes'); end if;
  if private.slot_state(p_room, v_from, v_to) <> 'free' then return jsonb_build_object('err', 'taken'); end if;
  if v_email <> '' then select * into v_prof from public.profiles where lower(email) = v_email; v_uid := v_prof.id; end if;
  v_q := private.quote(p_room, p_date, p_start, v_pkg.id, false);
  v_who := private.actor_email();
  begin
    insert into public.bookings (room_id, user_id, name, email, phone, company, starts_at, ends_at, package, status, pay, quote, total, source, note)
    values (p_room, v_uid, v_name, v_email, left(trim(coalesce(p_phone, '')), 30), coalesce(v_prof.company, ''), v_from, v_to, v_pkg.id,
            'confirmed', 'unpaid', v_q, (v_q ->> 'total')::numeric, 'admin', left(coalesce(p_note, ''), 500))
    returning * into v_b;
  exception when exclusion_violation then return jsonb_build_object('err', 'taken');
  end;
  perform private.booking_event(v_b.id, 'confirmed', v_who, 'manual booking');
  if p_paid then
    insert into public.payments (booking_id, user_id, amount, ref, method, status, by_email)
    values (v_b.id, v_uid, v_b.total, 'OFF-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 7)), 'offline', 'verified', v_who);
    update public.bookings set pay = 'paid' where id = v_b.id returning * into v_b;
  end if;
  perform private.audit('booking.manual', v_b.id::text);
  return jsonb_build_object('booking', private.booking_json(v_b));
end $function$;

CREATE OR REPLACE FUNCTION public.confirm_unpaid(p_booking uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare v_b public.bookings;
begin
  if not private.is_admin() then return jsonb_build_object('err', 'auth'); end if;
  select * into v_b from public.bookings where id = p_booking and status in ('hold', 'pending_payment') for update;
  if not found then return jsonb_build_object('err', 'status'); end if;
  begin
  update public.bookings set status = 'confirmed', pay = 'unpaid', expires_at = null where id = v_b.id returning * into v_b;
  exception when exclusion_violation then return jsonb_build_object('err', 'conflict');
  end;
  perform private.booking_event(v_b.id, 'confirmed', private.actor_email(), 'manual, unpaid');
  perform private.audit('booking.confirm', v_b.id::text);
  return jsonb_build_object('booking', private.booking_json(v_b));
end $function$;
