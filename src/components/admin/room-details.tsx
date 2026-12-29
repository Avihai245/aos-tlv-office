"use client";

import type { Img } from "@/lib/types";
import { Field, LinesInput } from "./fields";
import { ImageList } from "./image-list";
import { Notice, useRpc, useSynced } from "./use-rpc";

export type RoomDetailsData = {
  id: string;
  nameHe: string;
  nameEn: string;
  descHe: string;
  descEn: string;
  capacity: number;
  equipHe: string[];
  equipEn: string[];
  amenitiesHe: string[];
  amenitiesEn: string[];
  images: Img[];
  active: boolean;
  visible: boolean;
};

/** What visitors read and see about the room, and whether it is on the site at all. */
export function RoomDetails({ room, library }: { room: RoomDetailsData; library: Img[] }) {
  const { run, supabase, busy, err, msg, setErr } = useRpc();
  const [r, setR] = useSynced(room);
  const set = <K extends keyof RoomDetailsData>(k: K, v: RoomDetailsData[K]) => setR((s) => ({ ...s, [k]: v }));

  const save = () => {
    if (!r.nameHe.trim()) return setErr("נא להזין שם לחדר");
    void run(
      () =>
        supabase
          .from("rooms")
          .update({
            name_he: r.nameHe.trim(),
            name_en: r.nameEn.trim(),
            desc_he: r.descHe,
            desc_en: r.descEn,
            capacity: Math.max(1, r.capacity),
            equip_he: r.equipHe,
            equip_en: r.equipEn,
            amenities_he: r.amenitiesHe,
            amenities_en: r.amenitiesEn,
            images: r.images,
            status: r.active ? "active" : "inactive",
            visible: r.visible,
          })
          .eq("id", r.id),
      "החדר נשמר. האתר מציג את השינויים.",
    );
  };

  return (
    <div className="stack">
      <section className="card stack">
        <h2>פרטים כלליים</h2>
      <div className="form-grid">
        <Field id="rd-nh" label="שם (עברית)"><input id="rd-nh" className="in" value={r.nameHe} onChange={(e) => set("nameHe", e.target.value)} /></Field>
        <Field id="rd-ne" label="Name (English)"><input id="rd-ne" className="in" dir="ltr" value={r.nameEn} onChange={(e) => set("nameEn", e.target.value)} /></Field>
        <Field id="rd-cap" label="מספר משתתפים"><input id="rd-cap" className="in num" type="number" min={1} value={r.capacity} onChange={(e) => set("capacity", Math.max(0, Number(e.target.value) || 0))} /></Field>
      </div>
        <label className="chk">
          <input type="checkbox" checked={r.active && r.visible} onChange={(e) => setR((s) => ({ ...s, active: e.target.checked, visible: e.target.checked }))} />
          מוצג באתר ופתוח להזמנות
        </label>
      </section>
      <section className="card stack">
        <div>
          <h2>תמונות</h2>
          <p className="muted sub">התמונה הראשונה היא הראשית.</p>
        </div>
        <ImageList images={r.images} onChange={(v) => set("images", v)} folder={`rooms/${r.id}`} library={library} />
      </section>
      <section className="card stack">
        <h2>תיאור, ציוד ושירותים</h2>
      <div className="form-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))" }}>
        <Field id="rd-dh" label="תיאור (עברית)"><textarea id="rd-dh" className="in" rows={4} value={r.descHe} onChange={(e) => set("descHe", e.target.value)} /></Field>
        <Field id="rd-de" label="Description (English)"><textarea id="rd-de" className="in" dir="ltr" rows={4} value={r.descEn} onChange={(e) => set("descEn", e.target.value)} /></Field>
        <Field id="rd-eh" label="ציוד (שורה לכל פריט)" hint="מוצג כסמלים בדף החדר"><LinesInput id="rd-eh" value={r.equipHe} onChange={(v) => set("equipHe", v)} /></Field>
        <Field id="rd-ee" label="Equipment (one per line)"><LinesInput id="rd-ee" dir="ltr" value={r.equipEn} onChange={(v) => set("equipEn", v)} /></Field>
        <Field id="rd-ah" label="שירותים (שורה לכל פריט)"><LinesInput id="rd-ah" value={r.amenitiesHe} onChange={(v) => set("amenitiesHe", v)} /></Field>
        <Field id="rd-ae" label="Amenities (one per line)"><LinesInput id="rd-ae" dir="ltr" value={r.amenitiesEn} onChange={(v) => set("amenitiesEn", v)} /></Field>
      </div>
      </section>
      <Notice err={err} msg={msg} />
      <div className="sticky-save">
        <button type="button" className="btn b-p" disabled={busy} onClick={save}>שמירת הפרטים</button>
        <button type="button" className="btn b-g" onClick={() => setR(room)}>ביטול שינויים</button>
      </div>
    </div>
  );
}
