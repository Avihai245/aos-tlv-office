"use client";

import type { Settings } from "@/lib/types";
import { Field } from "./fields";
import { Notice, useRpc, useSynced } from "./use-rpc";

type Rules = Pick<Settings, "holdMinutes" | "requestHours" | "cancelHours" | "windowDays" | "memberPrice" | "samedayLeadHours" | "taxPct" | "taxMode"> & { memberPct: number };
type Rule = { key: keyof Omit<Rules, "taxMode">; label: string; hint: string; min: number; max: number; step?: number };

const BOOKING: Rule[] = [
  { key: "windowDays", label: "כמה ימים קדימה אפשר להזמין", hint: "7 עד 365", min: 7, max: 365 },
  { key: "cancelHours", label: "עד כמה שעות לפני אפשר לבטל באתר", hint: "אחרי זה רק אתם יכולים לבטל", min: 0, max: 168 },
  { key: "samedayLeadHours", label: "שעות התראה להזמנה לאותו יום", hint: "הזמנה לאותו יום פתוחה למנויים בלבד", min: 0, max: 24, step: 0.5 },
  { key: "holdMinutes", label: "דקות שהשעה נשמרת בזמן ההזמנה", hint: "5 עד 30", min: 5, max: 30 },
  { key: "requestHours", label: "שעות שבקשה ממתינה לאישור שלכם", hint: "אחרי זה הבקשה פגה. בקשה שלא שולמה לא תופסת את השעה", min: 1, max: 72 },
];
const MEMBER: Rule[] = [
  { key: "memberPrice", label: "מחיר מנוי חודשי (₪)", hint: "לפני מע״מ", min: 0, max: 100000 },
  { key: "memberPct", label: "הנחת מנוי על החדר (%)", hint: "0 עד 100", min: 0, max: 100 },
];
const TAX: Rule = { key: "taxPct", label: "אחוז מע״מ", hint: "0 עד 50", min: 0, max: 50, step: 0.5 };

/** Booking rules, membership terms and VAT: one row in `settings`, saved together. */
export function RoomRules({ rules }: { rules: Rules }) {
  const { run, supabase, busy, err, msg, setErr } = useRpc();
  const [r, setR] = useSynced(rules);

  const save = () => {
    for (const f of [...BOOKING, ...MEMBER, TAX]) {
      const v = Number(r[f.key]);
      if (!Number.isFinite(v) || v < f.min || v > f.max) return setErr(`הערך "${f.label}" חייב להיות בין ${f.min} ל־${f.max}`);
    }
    void run(
      () =>
        supabase
          .from("settings")
          .update({
            hold_minutes: r.holdMinutes,
            request_hours: r.requestHours,
            cancel_hours: r.cancelHours,
            window_days: r.windowDays,
            sameday_lead_hours: r.samedayLeadHours,
            member_price: r.memberPrice,
            member_discount: Math.round(r.memberPct) / 100,
            tax_pct: r.taxPct,
            tax_mode: r.taxMode,
          })
          .eq("id", 1),
      "הכללים נשמרו",
    );
  };

  const field = (f: Rule) => (
    <Field key={f.key} id={`r-${f.key}`} label={f.label} hint={f.hint}>
      <input
        id={`r-${f.key}`}
        className="in num"
        type="number"
        min={f.min}
        max={f.max}
        step={f.step ?? 1}
        value={Number.isNaN(r[f.key]) ? "" : r[f.key]}
        onChange={(e) => setR((s) => ({ ...s, [f.key]: e.target.value === "" ? NaN : Number(e.target.value) }))}
      />
    </Field>
  );

  return (
    <div className="stack">
      <section className="card stack">
        <h2>הזמנה וביטול</h2>
        <div className="form-grid">{BOOKING.map(field)}</div>
      </section>
      <section className="card stack">
        <h2>מנוי</h2>
        <div className="form-grid">{MEMBER.map(field)}</div>
      </section>
      <section className="card stack">
        <h2>מע״מ</h2>
        <div className="form-grid">
          <Field id="tax-mode" label="אופן חישוב מע״מ">
            <select id="tax-mode" className="in" value={r.taxMode} onChange={(e) => setR((s) => ({ ...s, taxMode: e.target.value as Rules["taxMode"] }))}>
              <option value="none">ללא שורת מס</option>
              <option value="included">המחירים כוללים מע״מ</option>
              <option value="added">מע״מ מתווסף למחיר</option>
            </select>
          </Field>
          {field(TAX)}
        </div>
      </section>
      <Notice err={err} msg={msg} />
      <div className="sticky-save">
        <button type="button" className="btn b-p" disabled={busy} onClick={save}>שמירת הכללים</button>
        <button type="button" className="btn b-g" onClick={() => setR(rules)}>ביטול שינויים</button>
      </div>
    </div>
  );
}
