"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { errText, tr, type Dict, type Lang } from "@/i18n";
import { checkCardPayment, payByCard, useCardPayment } from "@/lib/card-payment";
import { money } from "@/lib/format";

/**
 * On the page of a booking that is not confirmed: finds out how the payment ended when the customer comes back from the payment page
 * (`back` is ?pay= in the address), and offers to pay while the time is still held.
 */
export function PayBooking({ id, lang, t, total, payable, back }: { id: string; lang: Lang; t: Dict; total: number; payable: boolean; back: string | null }) {
  const router = useRouter();
  const on = useCardPayment();
  const [checking, setChecking] = useState(!!back);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!back) return;
    let live = true;
    void (async () => {
      // Right after paying, the result can take a few seconds to be ready.
      for (let i = 0; i < (back === "done" ? 4 : 1); i++) {
        if (i) await new Promise((r) => setTimeout(r, 2500));
        if (!live) return;
        if ((await checkCardPayment(id, lang)) !== "open") return router.refresh();
      }
      if (live) setChecking(false);
    })();
    return () => {
      live = false;
    };
  }, [back, id, lang, router]);

  if (checking) return <p role="status">{tr(lang, "בודקים את התשלום…", "Checking the payment…")}</p>;
  const note =
    back === "done"
      ? tr(lang, "עוד לא קיבלנו אישור על התשלום. אם חויבתם, אל תשלמו שוב: רעננו את העמוד בעוד דקה.", "We have not received confirmation of the payment yet. If you were charged, do not pay again: refresh this page in a minute.")
      : back === "failed"
        ? tr(lang, "התשלום לא עבר ולא חויבתם.", "The payment did not go through and you were not charged.")
        : "";
  if (!note && !(payable && on)) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12, alignItems: "flex-start" }}>
      {(err || note) && (
        <div role="alert" className="alert">
          {err || note}
        </div>
      )}
      {payable && on && back !== "done" && (
        <button
          type="button"
          className="btn btn-gold"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const code = await payByCard(id, lang);
            if (!code) return;
            setBusy(false);
            setErr(errText(code, lang));
            if (code === "expired") router.refresh();
          }}
        >
          {busy ? t.busyL : `${tr(lang, "תשלום בכרטיס", "Pay by card")} · ${money(total)}`}
        </button>
      )}
    </div>
  );
}
