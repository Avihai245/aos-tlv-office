"use client";

import { useCallback, useEffect, useState } from "react";
import { InvoiceLink } from "@/components/invoice-link";
import { cardCharges, refundCharge, resolveRefund, type CardCharge } from "@/lib/card-payment";
import { fmtDateTime, money } from "@/lib/format";
import { Notice, useRpc } from "./use-rpc";

const FAILED = "החשבונית לא נפתחה. נסו שוב.";

/** The card payments of a booking, with a refund button for each. `canCancel`: the booking is confirmed and still ahead. */
export function CardRefund({ booking, canCancel }: { booking: string; canCancel: boolean }) {
  const { router, busy, err, msg, setErr, setMsg, run } = useRpc();
  const [list, setList] = useState<CardCharge[] | null>(null);
  const [on, setOn] = useState(false);
  const [cancel, setCancel] = useState(true);
  const [sending, setSending] = useState(false);

  const load = useCallback(async () => {
    const a = await cardCharges(booking);
    if ("charges" in a && a.charges) {
      setList(a.charges);
      setOn(a.refunds === true);
    }
  }, [booking]);
  useEffect(() => void load(), [load]);

  if (!list?.length) return null;

  async function act(op: () => Promise<{ state?: string; error?: string; err?: string }>) {
    setSending(true);
    setErr("");
    setMsg("");
    const a = await op();
    await load();
    setSending(false);
    if (a.state === "done") return void run(async () => ({ error: null }), "הזיכוי בוצע");
    router.refresh();
    // A failed or unanswered refund is described next to the payment itself.
    if (a.err) setErr(a.err === "refunded" ? "הזיכוי כבר בוצע או נמצא בבדיקה" : a.err === "auth" ? "אין הרשאה לפעולה הזו" : "הזיכוי לא נשלח. נסו שוב.");
  }

  const off = busy || sending;
  return (
    <div className="sect">
      <h3>תשלום באשראי וזיכוי</h3>
      <Notice err={err} msg={msg} />
      {list.map((c) => {
        const open = !c.by_hand && (!c.refund || c.refund.state === "failed");
        const cancels = canCancel && !c.extra;
        return (
          <div key={c.deal} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div className="row">
              <span>
                <b className="ltr">{money(c.amount)}</b> · {fmtDateTime(c.at, "he")}
                <br />
                <span className="muted" style={{ fontSize: 13 }}>
                  עסקה בקארדקום <span className="ltr">{c.tran}</span>
                </span>
              </span>
              {c.doc_number && <InvoiceLink payment={c.payment} label="חשבונית" failed={FAILED} className="btn b-s b-sm" />}
            </div>
            {c.extra && c.refund?.state !== "done" && !c.by_hand && <p className="flash err" style={{ margin: 0 }}>החיוב הזה לא אישר את ההזמנה, ולכן צריך לזכות אותו.</p>}
            {c.refund?.state === "failed" && open && (
              <p className="flash err" style={{ margin: 0 }}>
                הזיכוי לא בוצע. קארדקום השיבה: <bdi>{c.refund.error}</bdi>
              </p>
            )}
            {open && !on && <p className="muted" style={{ margin: 0, fontSize: 14 }}>זיכוי מהאתר עוד לא מחובר. אפשר לזכות בקארדקום ואז לסמן כאן שההחזר בוצע.</p>}
            {open && on && (
              <>
                {cancels && (
                  <label style={{ display: "flex", gap: 8, alignItems: "center" }}>
                    <input type="checkbox" checked={cancel} onChange={(e) => setCancel(e.target.checked)} />
                    לבטל גם את ההזמנה ולפנות את המועד
                  </label>
                )}
                <div>
                  <button
                    type="button"
                    className="btn b-danger"
                    disabled={off}
                    onClick={() =>
                      window.confirm(`לזכות את הלקוח ב־${money(c.amount)}?${cancels && cancel ? " ההזמנה תבוטל." : ""} אי אפשר לבטל זיכוי אחרי שנשלח.`) && void act(() => refundCharge(c.deal, cancels && cancel))
                    }
                  >
                    {sending ? "מזכים…" : <>זיכוי מלא · <span className="ltr">{money(c.amount)}</span></>}
                  </button>
                </div>
                <p className="muted" style={{ margin: 0, fontSize: 14 }}>
                  הכסף חוזר לכרטיס שבו שילמו{c.doc_number ? ", ומופקת חשבונית זיכוי" : ""}. הלקוח מקבל אימייל.
                </p>
              </>
            )}
            {c.refund?.state === "sent" && <p className="muted" style={{ margin: 0 }}>הזיכוי נשלח ומחכה לתשובה. רעננו בעוד שתי דקות.</p>}
            {c.refund?.state === "unknown" && (
              <>
                <p className="flash err" style={{ margin: 0 }}>לא התקבלה תשובה ברורה מקארדקום, וייתכן שהזיכוי בוצע. בדקו בקארדקום לפי מספר העסקה, ואז סמנו כאן.</p>
                <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
                  <button type="button" className="btn b-s" disabled={off} onClick={() => window.confirm("ראיתם בקארדקום שהזיכוי בוצע?") && void act(() => resolveRefund(c.refund!.id, true))}>
                    הזיכוי בוצע
                  </button>
                  <button type="button" className="btn b-s" disabled={off} onClick={() => window.confirm("ראיתם בקארדקום שהזיכוי לא בוצע?") && void act(() => resolveRefund(c.refund!.id, false))}>
                    לא בוצע, לאפשר ניסיון נוסף
                  </button>
                </div>
              </>
            )}
            {c.refund?.state === "done" && (
              <div className="row">
                <span>✓ זוכה ב־{fmtDateTime(c.refund.at, "he")}</span>
                {c.refund_payment && c.refund_doc && <InvoiceLink payment={c.refund_payment} label="חשבונית זיכוי" failed={FAILED} className="btn b-s b-sm" />}
              </div>
            )}
            {c.by_hand && c.refund?.state !== "done" && <p className="muted" style={{ margin: 0 }}>ההחזר סומן ידנית כבוצע.</p>}
          </div>
        );
      })}
    </div>
  );
}
