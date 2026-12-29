"use client";

import Link from "@/components/admin/link";
import { useState } from "react";
import type { SiteContent } from "@/lib/types";
import { Notice, useRpc, useSynced } from "./use-rpc";

const CONTENT: { key: keyof SiteContent; label: string; dir?: "ltr"; type?: string }[] = [
  { key: "addressHe", label: "כתובת (עברית)" },
  { key: "addressEn", label: "Address (English)", dir: "ltr" },
  { key: "hoursAHe", label: "שעות פעילות, שורה א׳ (עברית)" },
  { key: "hoursAEn", label: "Opening hours, line 1 (English)", dir: "ltr" },
  { key: "hoursBHe", label: "שעות פעילות, שורה ב׳ (עברית)" },
  { key: "hoursBEn", label: "Opening hours, line 2 (English)", dir: "ltr" },
  { key: "heroAHe", label: "כותרת ראשית, שורה א׳ (עברית)" },
  { key: "heroAEn", label: "Headline, line 1 (English)", dir: "ltr" },
  { key: "heroBHe", label: "כותרת ראשית, שורה ב׳ (עברית)" },
  { key: "heroBEn", label: "Headline, line 2 (English)", dir: "ltr" },
  { key: "heroSubHe", label: "כותרת משנה (עברית)" },
  { key: "heroSubEn", label: "Subheading (English)", dir: "ltr" },
  { key: "phone", label: "טלפון", dir: "ltr", type: "tel" },
  { key: "email", label: "אימייל", dir: "ltr", type: "email" },
  { key: "whatsapp", label: "WhatsApp (מספר בינלאומי)", dir: "ltr", type: "tel" },
  { key: "lat", label: "קו רוחב (Latitude) למפות וחיפוש, למשל 32.0746", dir: "ltr" },
  { key: "lng", label: "קו אורך (Longitude), למשל 34.7922", dir: "ltr" },
];

export function SettingsForm({ content }: { content: SiteContent }) {
  const { run, supabase, busy, err, msg } = useRpc();
  const [c, setC] = useSynced(content);
  const save = () => void run(() => supabase.from("settings").update({ content: c }).eq("id", 1), "ההגדרות נשמרו. האתר מציג את התוכן המעודכן.");

  return (
    <div>
      <div className="row" style={{ marginBottom: 16 }}>
        <h1>תוכן והגדרות</h1>
        <div style={{ display: "flex", gap: 8 }}>
          <button type="button" className="btn b-g" onClick={() => setC(content)}>ביטול שינויים</button>
          <button type="button" className="btn b-p" disabled={busy} onClick={save}>שמירת ההגדרות</button>
        </div>
      </div>
      <Notice err={err} msg={msg} />
      <section className="card stack">
        <div>
          <h2>תוכן האתר ופרטי קשר</h2>
          <p className="muted sub">
            טלפון, אימייל ו־WhatsApp מוצגים באתר רק אם מולאו. כללי ההזמנה, המנוי והמע״מ נמצאים ב<Link href="/admin/room/rules" className="lnk">הגדרות החדר</Link>.
          </p>
        </div>
        <div className="form-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(min(100%, 320px), 1fr))" }}>
          {CONTENT.map((f) => (
            <div key={f.key} className="fld">
              <label htmlFor={`c-${f.key}`}>{f.label}</label>
              <input id={`c-${f.key}`} className="in" type={f.type ?? "text"} dir={f.dir} value={c[f.key]} onChange={(e) => setC({ ...c, [f.key]: e.target.value })} />
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

const TABLES = ["settings", "rooms", "room_hours", "packages", "price_rules", "offices", "office_admin", "office_tenants", "bookings", "payments", "memberships", "customers_v", "inquiries", "tickets", "ticket_messages"] as const;

/** Downloads a JSON snapshot of the business tables the admin can read. */
export function ExportBackup() {
  const { supabase } = useRpc();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="btn b-s"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        const out: Record<string, unknown> = { exportedAt: new Date().toISOString() };
        for (const t of TABLES) {
          const { data } = await supabase.from(t).select("*");
          out[t] = data ?? [];
        }
        const a = document.createElement("a");
        a.href = URL.createObjectURL(new Blob([JSON.stringify(out, null, 2)], { type: "application/json" }));
        a.download = `aos-backup-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setBusy(false);
      }}
    >
      {busy ? "מייצא…" : "ייצוא גיבוי (JSON)"}
    </button>
  );
}
