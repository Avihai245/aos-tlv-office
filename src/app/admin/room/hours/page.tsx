import { RoomBlocks, type BlockRow } from "@/components/admin/room-blocks";
import { RoomHours } from "@/components/admin/room-hours";
import { NoRoom, RoomPage } from "@/components/admin/room-tabs";
import { getAdminRoom } from "@/lib/admin";
import { localParts, nowIL, nowMs } from "@/lib/format";
import { createClient } from "@/lib/supabase/server";

export default async function RoomHoursPage() {
  const supabase = await createClient();
  const x = await getAdminRoom();
  if (!x) return <RoomPage tab="/admin/room/hours"><NoRoom /></RoomPage>;
  const [{ data: hoursRows }, { data: pkgs }, { data: blocks }] = await Promise.all([
    supabase.from("room_hours").select("dow,open_hour,close_hour").eq("room_id", x.id),
    supabase.from("packages").select("name_he,hours,starts").order("sort_order"),
    supabase.from("blocks").select("id,starts_at,ends_at,reason").eq("room_id", x.id).gte("ends_at", new Date(nowMs()).toISOString()).order("starts_at"),
  ]);
  const hours = Object.fromEntries((hoursRows ?? []).map((h) => [h.dow, { open: Number(h.open_hour), close: Number(h.close_hour) }]));
  const rows: BlockRow[] = (blocks ?? []).map((b) => {
    const from = localParts(b.starts_at);
    return { id: b.id, date: from.date, start: from.hour, end: localParts(b.ends_at).hour || 24, reason: b.reason };
  });
  return (
    <RoomPage tab="/admin/room/hours">
      <div className="stack">
        <RoomHours roomId={x.id} hours={hours} packages={(pkgs ?? []).map((p) => ({ name: p.name_he, hours: Number(p.hours), starts: (p.starts ?? []).map(Number) }))} />
        <RoomBlocks roomId={x.id} hours={hours} blocks={rows} today={nowIL().key} />
      </div>
    </RoomPage>
  );
}
