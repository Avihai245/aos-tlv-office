import { RoomRules } from "@/components/admin/room-rules";
import { RoomPage } from "@/components/admin/room-tabs";
import { getSiteLive } from "@/lib/data";

export default async function RoomRulesPage() {
  const { settings: s } = await getSiteLive();
  return (
    <RoomPage tab="/admin/room/rules">
      <RoomRules
        rules={{
          windowDays: s.windowDays,
          cancelHours: s.cancelHours,
          samedayLeadHours: s.samedayLeadHours,
          holdMinutes: s.holdMinutes,
          requestHours: s.requestHours,
          memberPrice: s.memberPrice,
          memberPct: Math.round(s.memberDiscount * 100),
          taxPct: s.taxPct,
          taxMode: s.taxMode,
        }}
      />
    </RoomPage>
  );
}
