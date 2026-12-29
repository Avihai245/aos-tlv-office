"use client";

import { useState } from "react";
import { fmtDayMonth, hm, money, range } from "@/lib/format";
import { Field } from "./fields";
import { Notice, useRpc, useSynced } from "./use-rpc";

export type RoomPricesData = { id: string; price: number; priceHalf: number; priceDay: number };
export type RuleData = {
  id: string;
  type: "date" | "hours";
  from_date: string | null;
  to_date: string | null;
  price: number | null;
  start_hour: number | null;
  end_hour: number | null;
  pct: number | null;
  days: number[];
};

const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const HOUR_OPTS = Array.from({ length: 19 }, (_, i) => i + 6);
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Base price of every package, and the rules that change it on some dates or hours. */
export function RoomPrices({ room, rules, member, tax }: { room: RoomPricesData; rules: RuleData[]; member: number; tax: { mode: string; pct: number } }) {
  const { run, supabase, busy, err, msg, setErr } = useRpc();
  const [r, setR] = useSynced(room);
  const [dr, setDr] = useState({ from: "", to: "", price: "" });
  const [hr, setHr] = useState({ start: "9", end: "12", pct: "", from: "", to: "", days: [] as number[] });

  const save = () => void run(() => supabase.from("rooms").update({ price: r.price, price_half: r.priceHalf, price_day: r.priceDay }).eq("id", r.id), "המחירים נשמרו. האתר מציג את השינויים.");

  const addDateRule = () => {
    if (!dr.from || !dr.to || dr.to < dr.from) return setErr("בחרו טווח תאריכים תקין");
    if (dr.price === "" || Number(dr.price) < 0) return setErr("הזינו מחיר");
    void run(() => supabase.from("price_rules").insert({ room_id: r.id, type: "date", label: "", from_date: dr.from, to_date: dr.to, price: Number(dr.price) }), "הכלל נוסף", () => setDr({ from: "", to: "", price: "" }));
  };
  const addHourRule = () => {
    const pct = Number(hr.pct);
    if (!(Number(hr.end) > Number(hr.start))) return setErr("שעת הסיום חייבת להיות אחרי שעת ההתחלה");
    if (!(pct > 0 && pct <= 100)) return setErr("אחוז ההנחה חייב להיות בין 1 ל־100");
    void run(
      () => supabase.from("price_rules").insert({ room_id: r.id, type: "hours", label: "", start_hour: Number(hr.start), end_hour: Number(hr.end), pct, days: hr.days, from_date: hr.from || null, to_date: hr.to || null }),
      "ההנחה נוספה",
      () => setHr({ start: "9", end: "12", pct: "", from: "", to: "", days: [] }),
    );
  };
  const removeRule = (id: string) => void run(() => supabase.from("price_rules").delete().eq("id", id), "הכלל נמחק");

  const ruleTitle = (x: RuleData) =>
    x.type === "date"
      ? `${fmtDayMonth(x.from_date ?? "", "he")} עד ${fmtDayMonth(x.to_date ?? "", "he")} · ${money(x.price)} ל־3 שעות`
      : `${range(x.start_hour ?? 0, x.end_hour ?? 0)} · ${x.pct}% הנחה${x.days.length ? ` · ${x.days.map((d) => DAYS[d]).join(", ")}` : ""}${x.from_date ? ` · ${fmtDayMonth(x.from_date, "he")}${x.to_date ? ` עד ${fmtDayMonth(x.to_date, "he")}` : " ואילך"}` : ""}`;

  const pays = (p: number, disc = 0) => money(round2(p * (1 - disc) * (tax.mode === "added" ? 1 + tax.pct / 100 : 1)));
  const PKG: { k: "price" | "priceHalf" | "priceDay"; label: string }[] = [
    { k: "price", label: "3 שעות" },
    { k: "priceHalf", label: "חצי יום · 5 שעות" },
    { k: "priceDay", label: "יום מלא · 9 שעות" },
  ];

  return (
    <div className="stack">
      <Notice err={err} msg={msg} />
      <section className="card stack">
        <div>
          <h2>מחירון</h2>
          <p className="muted sub">
            {tax.mode === "added" ? `המע״מ (${tax.pct}%) מתווסף למחיר בתשלום.` : tax.mode === "included" ? "המחירים כוללים מע״מ." : "המחיר מוצג ללא שורת מע״מ."} הנחת מנוי: {Math.round(member * 100)}%.
          </p>
        </div>
        <div className="price-grid">
          {PKG.map(({ k, label }) => (
            <div key={k} className="price-box">
              <Field id={`pr-${k}`} label={`${label} (₪)`}>
                <input id={`pr-${k}`} className="in num" type="number" min={0} step={10} value={r[k]} onChange={(e) => setR((s) => ({ ...s, [k]: Math.max(0, Number(e.target.value) || 0) }))} />
              </Field>
              <div><span className="muted">לקוח משלם</span> <b>{pays(r[k])}</b></div>
              <div><span className="muted">מנוי משלם</span> <b>{pays(r[k], member)}</b></div>
            </div>
          ))}
        </div>
        <div className="acts">
          <button type="button" className="btn b-p" disabled={busy} onClick={save}>שמירת המחירים</button>
          <button type="button" className="btn b-g" onClick={() => setR(room)}>ביטול שינויים</button>
        </div>
      </section>

      <section className="card stack">
        <h2>מחירים מיוחדים והנחות</h2>
        <div className="stack">
          <h3>פעילים עכשיו</h3>
          {rules.length === 0 && <p className="muted" style={{ margin: 0 }}>אין כללים. כל החבילות במחיר הבסיס.</p>}
          <ul className="list">
            {rules.map((x) => (
              <li key={x.id}>
                <span>
                  <span className={`tag ${x.type === "date" ? "t-warn" : "t-ok"}`}>{x.type === "date" ? "תאריכים" : "שעות"}</span> <b>{ruleTitle(x)}</b>
                </span>
                <button type="button" className="btn b-g b-sm" disabled={busy} onClick={() => window.confirm("למחוק את הכלל?") && removeRule(x.id)}>מחיקה</button>
              </li>
            ))}
          </ul>
        </div>

        <div className="sect">
          <h3>מחיר שונה לתאריכים</h3>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>בטווח התאריכים, המחיר ל־3 שעות יוחלף במחיר שתקבעו (למשל חגים או עונה), וחצי יום ויום מלא ישתנו באותו יחס.</p>
          <div className="form-grid">
            <Field id="pr-from" label="מתאריך"><input id="pr-from" className="in" type="date" dir="ltr" value={dr.from} onChange={(e) => setDr({ ...dr, from: e.target.value })} /></Field>
            <Field id="pr-to" label="עד תאריך"><input id="pr-to" className="in" type="date" dir="ltr" value={dr.to} onChange={(e) => setDr({ ...dr, to: e.target.value })} /></Field>
            <Field id="pr-price" label="מחיר ל־3 שעות (₪)"><input id="pr-price" className="in num" type="number" min={0} value={dr.price} onChange={(e) => setDr({ ...dr, price: e.target.value })} /></Field>
          </div>
          <div><button type="button" className="btn b-p" disabled={busy} onClick={addDateRule}>הוספה</button></div>
        </div>

        <div className="sect">
          <h3>הנחה לפי שעות</h3>
          <p className="muted" style={{ margin: 0, fontSize: 14 }}>הזמנה שמתחילה בין השעות שתבחרו תקבל אחוז הנחה. אפשר להגביל לימים מסוימים ולטווח תאריכים.</p>
          <div className="form-grid">
            <Field id="ph-s" label="משעה">
              <select id="ph-s" className="in" value={hr.start} onChange={(e) => setHr({ ...hr, start: e.target.value })}>{HOUR_OPTS.map((o) => <option key={o} value={o}>{hm(o)}</option>)}</select>
            </Field>
            <Field id="ph-e" label="עד שעה">
              <select id="ph-e" className="in" value={hr.end} onChange={(e) => setHr({ ...hr, end: e.target.value })}>{HOUR_OPTS.map((o) => <option key={o} value={o}>{hm(o)}</option>)}</select>
            </Field>
            <Field id="ph-pct" label="אחוז הנחה"><input id="ph-pct" className="in num" type="number" min={1} max={100} value={hr.pct} onChange={(e) => setHr({ ...hr, pct: e.target.value })} /></Field>
            <Field id="ph-from" label="מתאריך (רשות)"><input id="ph-from" className="in" type="date" dir="ltr" value={hr.from} onChange={(e) => setHr({ ...hr, from: e.target.value })} /></Field>
            <Field id="ph-to" label="עד תאריך (רשות)"><input id="ph-to" className="in" type="date" dir="ltr" value={hr.to} onChange={(e) => setHr({ ...hr, to: e.target.value })} /></Field>
          </div>
          <div role="group" aria-label="ימים" style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
            {DAYS.map((d, i) => (
              <button key={d} type="button" className={hr.days.includes(i) ? "btn b-p b-sm" : "btn b-s b-sm"} aria-pressed={hr.days.includes(i)} onClick={() => setHr({ ...hr, days: hr.days.includes(i) ? hr.days.filter((x) => x !== i) : [...hr.days, i] })}>
                {d}
              </button>
            ))}
            <span className="muted" style={{ fontSize: 13 }}>בלי בחירה = כל הימים</span>
          </div>
          <div><button type="button" className="btn b-p" disabled={busy} onClick={addHourRule}>הוספת הנחה</button></div>
        </div>
      </section>
    </div>
  );
}
