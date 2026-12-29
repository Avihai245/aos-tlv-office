import { Page, Seg } from "./ui";

const TABS = [
  ["/admin/room", "מחירים"],
  ["/admin/room/hours", "שעות וחסימות"],
  ["/admin/room/rules", "כללי הזמנה"],
  ["/admin/room/details", "פרטים ותמונות"],
] as const;

/** Frame shared by the four room screens. */
export function RoomPage({ tab, children }: { tab: (typeof TABS)[number][0]; children: React.ReactNode }) {
  return (
    <Page title="חדר הישיבות">
      <div className="tabs">
        <Seg items={TABS.map(([href, label]) => ({ href, label, on: href === tab }))} />
      </div>
      {children}
    </Page>
  );
}

export const NoRoom = () => <p className="muted">אין עדיין חדר. החדר נוצר בבסיס הנתונים.</p>;
