"use client";

import { useState } from "react";
import { openInvoice } from "@/lib/card-payment";

/** Opens the invoice that Cardcom issued for a payment. */
export function InvoiceLink({ payment, label, failed, className }: { payment: string; label: string; failed: string; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(false);
  return (
    <span style={{ display: "inline-flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
      <button
        type="button"
        className={className ?? "btn btn-out"}
        disabled={busy}
        style={className ? undefined : { height: 44, padding: "0 16px", fontSize: 15, borderRadius: 10 }}
        onClick={async () => {
          setBusy(true);
          setErr(false);
          setErr(!(await openInvoice(payment)));
          setBusy(false);
        }}
      >
        {label}
      </button>
      {err && (
        <span role="alert" style={{ fontSize: 14 }}>
          {failed}
        </span>
      )}
    </span>
  );
}
