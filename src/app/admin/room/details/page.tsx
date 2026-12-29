import { RoomDetails } from "@/components/admin/room-details";
import { NoRoom, RoomPage } from "@/components/admin/room-tabs";
import { getAdminRoom } from "@/lib/admin";
import type { Img } from "@/lib/types";

/** Photos already on the site, offered for quick re-use. */
const LIBRARY: Img[] = [
  { src: "uploads/assets-1792344398884-f06p.png", he: "דלת הכניסה למתחם AOS עם הלוגו", en: "AOS entrance door with logo" },
  { src: "uploads/corridor-2026.jpg", he: "מסדרון המשרדים עם מחיצות זכוכית", en: "Office corridor with glass partitions" },
  { src: "uploads/assets-1792344398893-10qe.jpg", he: "המטבחון המשותף", en: "The shared kitchenette" },
];

export default async function RoomDetailsPage() {
  const x = await getAdminRoom();
  return (
    <RoomPage tab="/admin/room/details">
      {x ? (
        <RoomDetails
          library={LIBRARY}
          room={{
            id: x.id,
            nameHe: x.name_he,
            nameEn: x.name_en,
            descHe: x.desc_he,
            descEn: x.desc_en,
            capacity: x.capacity,
            equipHe: x.equip_he ?? [],
            equipEn: x.equip_en ?? [],
            amenitiesHe: x.amenities_he ?? [],
            amenitiesEn: x.amenities_en ?? [],
            images: Array.isArray(x.images) ? (x.images as Img[]) : [],
            active: x.status === "active",
            visible: x.visible,
          }}
        />
      ) : (
        <NoRoom />
      )}
    </RoomPage>
  );
}
