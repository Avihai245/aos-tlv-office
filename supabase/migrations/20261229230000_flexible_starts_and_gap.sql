-- Meetings of 3 and 5 hours can start every half hour, and 15 minutes are always kept free between two meetings to prepare the room.

-- 1. The time a meeting really takes: itself and the 15 minutes after it. Two meetings whose times overlap this way are too close.
--    To change the length, replace this function and build the constraint below again.
create or replace function private.busy(p_from timestamptz, p_to timestamptz) returns tstzrange
language sql immutable parallel safe set search_path = '' as $$ select tstzrange(p_from, p_to + interval '15 minutes', '[)') $$;
revoke all on function private.busy(timestamptz, timestamptz) from public, anon, authenticated;
grant execute on function private.busy(timestamptz, timestamptz) to service_role;

-- 2. The rule itself, for every way a booking is made (site, back office, tenants, a late payment). Fails, and changes nothing, if two
--    active bookings are already closer than that.
alter table public.bookings
  drop constraint bookings_no_overlap,
  add constraint bookings_no_overlap exclude using gist (room_id with =, private.busy(starts_at, ends_at) with &&)
    where (status in ('hold', 'pending_payment', 'confirmed'));

-- 3. What the calendars show. Blocks set by the office are not meetings: a meeting may touch them.
create or replace function private.slot_state(p_room uuid, p_from timestamptz, p_to timestamptz, p_ignore uuid default null) returns text
language sql stable security definer set search_path = '' as $$
  select case
    when exists (select 1 from public.bookings b where b.room_id = p_room and b.id is distinct from p_ignore
                   and b.status = 'confirmed' and private.busy(b.starts_at, b.ends_at) && private.busy(p_from, p_to)) then 'booked'
    when exists (select 1 from public.bookings b where b.room_id = p_room and b.id is distinct from p_ignore
                   and b.status in ('hold', 'pending_payment') and (b.expires_at is null or b.expires_at > now())
                   and private.busy(b.starts_at, b.ends_at) && private.busy(p_from, p_to)) then 'held'
    when exists (select 1 from public.blocks k where k.room_id = p_room
                   and tstzrange(k.starts_at, k.ends_at, '[)') && tstzrange(p_from, p_to, '[)')) then 'blocked'
    else 'free' end $$;

-- 4. A block may touch a meeting too, so it no longer asks slot_state; the trigger blocks_vs_bookings refuses a real overlap.
create or replace function public.admin_add_block(p_room uuid, p_date date, p_start numeric, p_end numeric, p_reason text default '') returns jsonb
language plpgsql security definer set search_path = '' as $$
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
      insert into public.blocks (room_id, starts_at, ends_at, reason, created_by)
      values (v_r, v_from, v_to, left(coalesce(p_reason, ''), 200), auth.uid());
    end loop;
  exception when exclusion_violation then return jsonb_build_object('err', 'conflict');
  end;
  return jsonb_build_object('ok', true);
end $$;

-- 5. Every half hour of the day; the opening hours decide which of them are offered. A full day still starts at 09:00.
update public.packages set starts = (select array_agg(h) from generate_series(0, 23.5, 0.5) h) where id in ('p3', 'half');
