"use client";

import { useEffect, useState } from "react";
import { hm, money, range } from "@/lib/format";
import { fetchQuote } from "@/lib/slots";
import { Notice, useRpc } from "./use-rpc";

export type PkgOption = { id: string; name: string; hours: number; starts: number[] };

/** Manual booking and time blocks inside a free window chosen in the calendar. */
export function SlotPanel({
  roomId,
  date,
  start,
  end,
  dayOpen,
  dayClose,
  packages,
  closeHref,
}: {
  roomId: string;
  date: string;
  start: number;
  end: number;
  dayOpen: number;
  dayClose: number;
  packages: PkgOption[];
  closeHref: string;
}) {
  const { call, supabase, busy, err, msg, router } = useRpc();
  const startsOf = (p: PkgOption) => p.starts.filter((s) => s >= start && s + p.hours <= end);
  const options = packages.filter((p) => startsOf(p).length > 0);
  const [pkg, setPkg] = useState(options[0]?.id ?? "p3");
  const chosen = options.find((p) => p.id === pkg);
  const hours = chosen?.hours ?? 3;
  const starts = chosen ? startsOf(chosen) : [];
  const [at, setAt] = useState(start);
  const from = starts.includes(at) ? at : starts[0] ?? start;
  // A block can cover any part of the window.
  const marks = Array.from({ length: Math.round((end - start) * 2) + 1 }, (_, i) => start + i / 2);
  const [part, setPart] = useState({ from: start, to: end });
  // What the booking will really be recorded at: the package, special dates, discounts and VAT, as the database computes them.
  const [quote, setQuote] = useState<{ from: number; hours: number; total: number } | null>(null);
  useEffect(() => {
    let on = true;
    void fetchQuote(supabase, roomId, date, from, from + hours).then((q) => on && setQuote(q && { from, hours, total: q.total }));
    return () => {
      on = false;
    };
  }, [supabase, roomId, date, from, hours]);
  const price = quote?.hours === hours && quote.from === from ? quote.total : 0;
  const [f, setF] = useState({ name: "", email: "", phone: "", note: "", paid: false, reason: "" });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF((s) => ({ ...s, [k]: k === "paid" ? e.target.checked : e.target.value }));
  const close = () => router.push(closeHref, { scroll: false });

  return (
    <>
      <Notice err={err} msg={msg} />
      <form
        className="stack"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void call(
            "admin_create_booking",
            { p_room: roomId, p_date: date, p_start: from, p_end: from + hours, p_name: f.name, p_email: f.email, p_phone: f.phone, p_paid: f.paid, p_note: f.note },
            "ההזמנה נוצרה",
            close,
          );
        }}
      >
        <h3 style={{ fontSize: 16 }}>הזמנה ידנית</h3>
        {options.length > 1 && (
          <div className="fld">
            <label htmlFor="mf-pkg">חבילה</label>
            <select id="mf-pkg" className="in" value={pkg} onChange={(e) => setPkg(e.target.value)}>
              {options.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </div>
        )}
        {starts.length > 0 && (
          <div className="fld">
            <label htmlFor="mf-at">שעות</label>
            <select id="mf-at" className="in" value={from} onChange={(e) => setAt(Number(e.target.value))}>
              {starts.map((s) => (
                <option key={s} value={s}>
                  {range(s, s + hours)}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="fld">
          <label htmlFor="mf-name">שם הלקוח</label>
          <input id="mf-name" className="in" value={f.name} onChange={set("name")} />
        </div>
        <div className="fld">
          <label htmlFor="mf-email">אימייל</label>
          <input id="mf-email" className="in" type="email" dir="ltr" value={f.email} onChange={set("email")} />
        </div>
        <div className="fld">
          <label htmlFor="mf-phone">טלפון</label>
          <input id="mf-phone" className="in" type="tel" dir="ltr" value={f.phone} onChange={set("phone")} />
        </div>
        <div className="fld">
          <label htmlFor="mf-note">הערה</label>
          <input id="mf-note" className="in" value={f.note} onChange={set("note")} />
        </div>
        <label className="chk">
          <input type="checkbox" checked={f.paid} onChange={set("paid")} />
          התשלום התקבל מחוץ לאתר (מזומן / העברה)
        </label>
        <button type="submit" className="btn b-p" disabled={busy}>
          יצירת הזמנה{price > 0 ? <> · <span className="ltr">{money(price)}</span></> : null}
        </button>
      </form>

      <div className="sect">
        <h3>חסימת זמן</h3>
        <div className="fld">
          <label htmlFor="mf-reason">סיבה (פנימי)</label>
          <input id="mf-reason" className="in" value={f.reason} onChange={set("reason")} />
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <div className="fld" style={{ flex: 1 }}>
            <label htmlFor="mf-from">משעה</label>
            <select id="mf-from" className="in" value={part.from} onChange={(e) => setPart({ from: Number(e.target.value), to: Math.max(part.to, Number(e.target.value) + 0.5) })}>
              {marks.slice(0, -1).map((h) => <option key={h} value={h}>{hm(h)}</option>)}
            </select>
          </div>
          <div className="fld" style={{ flex: 1 }}>
            <label htmlFor="mf-to">עד שעה</label>
            <select id="mf-to" className="in" value={part.to} onChange={(e) => setPart((x) => ({ ...x, to: Number(e.target.value) }))}>
              {marks.filter((h) => h > part.from).map((h) => <option key={h} value={h}>{hm(h)}</option>)}
            </select>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button type="button" className="btn b-s" disabled={busy} onClick={() => void call("admin_add_block", { p_room: roomId, p_date: date, p_start: part.from, p_end: part.to, p_reason: f.reason }, "השעות נחסמו", close)}>
            חסימת השעות
          </button>
          <button type="button" className="btn b-s" disabled={busy} onClick={() => void call("admin_add_block", { p_room: roomId, p_date: date, p_start: dayOpen, p_end: dayClose, p_reason: f.reason }, "היום נחסם", close)}>
            חסימת כל היום בחדר
          </button>
        </div>
      </div>
    </>
  );
}

export function BlockPanel({ id, closeHref }: { id: string; closeHref: string }) {
  const { run, supabase, busy, err, msg, router } = useRpc();
  return (
    <>
      <Notice err={err} msg={msg} />
      <div>
        <button
          type="button"
          className="btn b-p"
          disabled={busy}
          onClick={() => void run(() => supabase.from("blocks").delete().eq("id", id), "החסימה שוחררה", () => router.push(closeHref, { scroll: false }))}
        >
          שחרור החסימה
        </button>
      </div>
    </>
  );
}
