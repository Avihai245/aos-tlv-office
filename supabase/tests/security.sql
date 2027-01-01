-- Attacks on the booking and account rules. Everything happens in one transaction that is rolled back; the first hole stops it with an error.
-- Run: psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f supabase/tests/security.sql
begin;
create function pg_temp.login(p_email text) returns void language sql as $$
  select set_config('request.jwt.claims', coalesce((select jsonb_build_object('sub', id, 'role', 'authenticated') from auth.users where email = p_email), '{"role":"anon"}')::text, true) $$;
create function pg_temp.want(p_what text, p_ok boolean) returns void language plpgsql as $$
begin if p_ok is not true then raise exception 'FAILED: %', p_what; end if; raise notice 'ok: %', p_what; end $$;
-- Runs a statement as a browser role; true when the database refuses it.
create function pg_temp.refused(p_role text, p_sql text) returns boolean language plpgsql as $$
begin
  execute format('set local role %I', p_role);
  begin execute p_sql; exception when insufficient_privilege then reset role; return true; end;
  reset role; return false;
end $$;
create function pg_temp.seen(p_role text, p_table text) returns bigint language plpgsql as $$
declare n bigint; begin execute format('set local role %I', p_role); execute 'select count(*) from ' || p_table into n; reset role; return n; end $$;

insert into auth.users (id, email, email_confirmed_at)
  select gen_random_uuid(), x || '@sec.test', case when x <> 'ghost' then now() end from unnest(array['anna', 'ben', 'boss', 'ghost', 'tenant']) x;
update public.profiles set role = 'admin' where email = 'boss@sec.test';
create temp table k as select (select id from public.rooms where status = 'active' and visible order by sort_order limit 1) as room,
  (select d::date from generate_series(current_date + 20, current_date + 27, interval '1 day') d where extract(dow from d) = 1 limit 1) as d, null::uuid as b;
delete from public.bookings where starts_at > now(); delete from public.blocks;

do $$
declare room uuid := (select k.room from k); d date := (select k.d from k); b uuid; r jsonb; t timestamptz; u uuid; x text; i int;
  free text := 'select state from public.get_day_slots(%L, %L, 1, ''p3'') where start_hour = %s';
begin
  -- Nobody signed in
  foreach x in array array['bookings', 'profiles', 'payments', 'payment_methods', 'memberships', 'inquiries', 'audit_log', 'blocks', 'price_rules', 'office_admin', 'office_tenants', 'tickets', 'customers_v'] loop
    perform pg_temp.want('a visitor cannot read ' || x, pg_temp.refused('anon', 'select * from public.' || x));
  end loop;
  perform pg_temp.want('a visitor cannot hold', pg_temp.refused('anon', format('select public.create_hold(%L, %L, 9, 12)', room, d)));
  perform pg_temp.want('nobody can ask for a booking without paying', pg_temp.refused('authenticated', 'select public.request_booking(gen_random_uuid())'));
  perform pg_temp.want('a visitor cannot block', pg_temp.refused('anon', format('select public.admin_add_block(%L, %L, 9, 12)', room, d)));
  perform pg_temp.want('availability from minus infinity ends', (select count(*) from public.get_day_slots(room, '-infinity', 14, 'p3')) > 0);

  -- A customer
  perform pg_temp.login('anna@sec.test');
  foreach x in array array['update public.profiles set role = ''admin''', 'update public.bookings set status = ''confirmed''', 'update public.payments set amount = 0',
                           'insert into public.payments (amount) values (1)', 'select token from public.payment_methods', 'select public.card_deal_settle(gen_random_uuid(), ''1'', 1)', 'select public.card_payment_on()'] loop
    perform pg_temp.want('a customer cannot: ' || x, pg_temp.refused('authenticated', x));
  end loop;
  update private.switches set is_on = false where name = 'card_payment';
  perform pg_temp.want('nothing can be held while customers cannot pay', public.create_hold(room, d, 9, 12) ->> 'err' = 'closed' and not exists (select 1 from public.bookings where email = 'anna@sec.test'));
  update private.switches set is_on = true where name = 'card_payment';
  b := public.create_hold(room, d, 9, 12) -> 'booking' ->> 'id';
  perform pg_temp.want('a customer can hold', b is not null);
  perform pg_temp.want('a customer cannot record a payment', public.record_payment(b, 350) ->> 'err' = 'auth');
  perform pg_temp.want('a customer cannot confirm', public.confirm_unpaid(b) ->> 'err' = 'auth');
  perform pg_temp.want('a customer cannot book as the office', public.admin_create_booking(room, d, 14, 17, 'x') ->> 'err' = 'auth');
  perform pg_temp.want('a customer cannot become admin', public.admin_set_role((select id from auth.users where email = 'anna@sec.test'), 'admin') ->> 'err' = 'auth');
  perform pg_temp.want('a customer cannot start a membership without the office', public.admin_set_membership((select id from auth.users where email = 'anna@sec.test'), 'active') ->> 'err' = 'auth');
  update public.bookings set expires_at = now() + interval '1 minute' where id = b;
  perform public.create_hold(room, d, 9, 12);
  perform pg_temp.want('holding again does not buy time', (select expires_at from public.bookings where id = b) <= now() + interval '1 minute');

  -- Somebody else's
  perform pg_temp.login('ben@sec.test');
  perform pg_temp.want('others'' bookings are not seen', pg_temp.seen('authenticated', 'public.bookings') = 0 and pg_temp.seen('authenticated', 'public.booking_events') = 0);
  perform pg_temp.want('only one''s own profile is seen', pg_temp.seen('authenticated', 'public.profiles') = 1);
  perform pg_temp.want('others'' bookings are not touched', public.cancel_booking(b) ->> 'err' = 'auth' and public.release_hold(b) ->> 'err' = 'nf' and public.request_booking(b) ->> 'err' = 'nf');
  perform pg_temp.want('held hours cannot be taken', public.create_hold(room, d, 10, 13) ->> 'err' = 'taken');

  -- A request without payment does not take the hours
  perform pg_temp.login('anna@sec.test');
  perform pg_temp.want('a request is accepted', public.request_booking(b) -> 'booking' ->> 'status' = 'pending_payment');
  execute format(free, room, d, 9) into x;
  perform pg_temp.want('hours of an unpaid request stay open', x = 'free');
  perform pg_temp.login('ben@sec.test');
  u := public.create_hold(room, d, 10, 13) -> 'booking' ->> 'id';
  perform pg_temp.want('someone else can go on to pay for them', u is not null);

  -- Paid hours are closed to everyone
  perform pg_temp.login('boss@sec.test');
  perform pg_temp.want('a wrong amount is refused', public.record_payment(u, 1) ->> 'err' = 'amount');
  perform pg_temp.want('the first payment gets the hours', public.record_payment(u, (select total from public.bookings where id = u)) -> 'booking' ->> 'status' = 'confirmed');
  perform pg_temp.want('the second does not', public.record_payment(b, (select total from public.bookings where id = b)) ->> 'err' = 'conflict' and public.confirm_unpaid(b) ->> 'err' = 'conflict');
  perform pg_temp.want('the office cannot double-book either', public.admin_create_booking(room, d, 9, 12, 'x') ->> 'err' = 'taken' and public.admin_add_block(room, d, 12, 14) ->> 'err' = 'conflict');
  perform pg_temp.login(null);
  perform pg_temp.want('paid hours are not offered', not exists (select 1 from public.get_day_slots(room, d, 1, 'p3') where state = 'free' and start_hour < 13.25 and end_hour > 9.75));
  perform pg_temp.login('ben@sec.test');
  perform pg_temp.want('a payment is seen by the one who paid', pg_temp.seen('authenticated', 'public.payments') = 1);
  perform pg_temp.login('anna@sec.test');
  perform pg_temp.want('and by nobody else', pg_temp.seen('authenticated', 'public.payments') = 0);

  -- The office comes first
  b := public.create_hold(room, d, 15, 18) -> 'booking' ->> 'id';
  perform pg_temp.login('boss@sec.test');
  perform pg_temp.want('the office blocks over an unpaid hold', public.admin_add_block(room, d, 15, 16.5, 'x') ->> 'ok' = 'true');
  perform pg_temp.want('and the hold is released', (select status from public.bookings where id = b) = 'released');
  perform pg_temp.login('anna@sec.test');
  perform pg_temp.want('blocked hours cannot be held', public.create_hold(room, d, 15, 18) ->> 'err' = 'taken');

  -- Holding the same hours over and over
  for i in 1..4 loop
    r := public.create_hold(room, d + 1, 9, 12);
    update public.bookings set expires_at = now() - interval '1 second' where id = (r -> 'booking' ->> 'id')::uuid;
  end loop;
  perform pg_temp.want('the same hours are not held over and over', public.create_hold(room, d + 1, 9, 12) ->> 'err' = 'rate' and public.create_hold(room, d + 1, 11, 14) ->> 'err' = 'rate');

  -- Card payment
  perform pg_temp.login('ben@sec.test');
  select id into u from auth.users where email = 'ben@sec.test';
  b := public.create_hold(room, d + 2, 9, 12) -> 'booking' ->> 'id';
  perform public.request_booking(b);
  perform pg_temp.want('a request can be paid by card', public.card_deal_open(b, u) ->> 'deal' is not null);
  perform pg_temp.want('and takes its hours while paying', (select status from public.bookings where id = b) = 'hold');
  perform pg_temp.want('someone else cannot pay for it', public.card_deal_open(b, (select id from auth.users where email = 'anna@sec.test')) ->> 'err' = 'nf');
  update public.booking_events set at = now() - interval '31 minutes' where booking_id = b;
  perform pg_temp.want('opening the payment page does not hold the time forever', public.card_deal_open(b, u) ->> 'err' = 'expired');
  perform pg_temp.login('boss@sec.test');
  perform pg_temp.want('the office does not take hours from someone who is paying', public.admin_add_block(room, d + 2, 9, 12) ->> 'err' = 'conflict');
  r := public.card_deal_settle((select id from private.card_deals where booking_id = b), 'sec-1', 1);
  perform pg_temp.want('a card payment of another amount confirms nothing', r ->> 'state' = 'problem' and (select status from public.bookings where id = b) <> 'confirmed');
  perform pg_temp.login('ben@sec.test');
  b := public.create_hold(room, d + 3, 9, 12) -> 'booking' ->> 'id';
  perform public.request_booking(b);
  perform pg_temp.login('boss@sec.test');
  perform public.admin_create_booking(room, d + 3, 9, 12, 'x');
  perform pg_temp.want('a request whose hours went cannot be paid', public.card_deal_open(b, u) ->> 'err' = 'taken');

  -- Accounts and tenants
  perform pg_temp.want('an unproved address does not become admin', public.admin_set_role((select id from auth.users where email = 'ghost@sec.test'), 'admin') ->> 'err' = 'unconfirmed');
  select id into u from auth.users where email = 'tenant@sec.test';
  perform pg_temp.want('a tenant is linked', public.admin_link_tenant((select id from public.offices where free_hours >= 3 and free_hours < 9 order by sort_order limit 1), u) ->> 'ok' = 'true');
  perform pg_temp.login('tenant@sec.test');
  r := public.tenant_book(d + 3, 13, 4);
  perform pg_temp.want('a tenant cannot go over the included hours: ' || (r ->> 'err'), r ->> 'err' = 'hours');
  perform pg_temp.want('a tenant books the included hours', public.tenant_book(d + 3, 13, 3) -> 'booking' ->> 'status' = 'confirmed');
  perform pg_temp.want('a ticket keeps only https pictures', public.open_ticket('fault', 's', '', array['javascript:alert(1)', 'https://a.b/c.png']) -> 'ticket' -> 'images' = '["https://a.b/c.png"]');
end $$;
rollback;
