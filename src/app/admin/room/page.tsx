import { RoomPrices, type RuleData } from "@/components/admin/room-prices";
import { NoRoom, RoomPage } from "@/components/admin/room-tabs";
import { getAdminRoom } from "@/lib/admin";
import { createClient } from "@/lib/supabase/server";

const num = (v: unknown) => (v === null ? null : Number(v));

export default async function RoomPricesPage() {
  const supabase = await createClient();
  const [x, { data: ruleRows }, { data: s }] = await Promise.all([
    getAdminRoom(),
    supabase.from("price_rules").select("*").order("created_at"),
    supabase.from("settings").select("member_discount,tax_mode,tax_pct").eq("id", 1).maybeSingle(),
  ]);
  if (!x) return <RoomPage tab="/admin/room"><NoRoom /></RoomPage>;
  const rules = (ruleRows ?? [])
    .filter((r) => r.room_id === x.id)
    .map((r) => ({ ...r, price: num(r.price), start_hour: num(r.start_hour), end_hour: num(r.end_hour), pct: num(r.pct), days: r.days ?? [] })) as RuleData[];
  return (
    <RoomPage tab="/admin/room">
      <RoomPrices
        room={{ id: x.id, price: Number(x.price), priceHalf: Number(x.price_half), priceDay: Number(x.price_day) }}
        rules={rules}
        member={Number(s?.member_discount ?? 0.2)}
        tax={{ mode: s?.tax_mode ?? "none", pct: Number(s?.tax_pct ?? 0) }}
      />
    </RoomPage>
  );
}
