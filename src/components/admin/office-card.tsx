"use client";

import Link from "@/components/admin/link";
import { OFFICE_STATUSES, officeOnSite } from "@/lib/admin-meta";
import { imgSrc, money } from "@/lib/format";
import { Notice, useRpc } from "./use-rpc";

export type OfficeCardData = { id: string; name: string; status: string; visible: boolean; price: number; mgmtFee: number; img: string; tenant: string };

/** One office on the board: its status and whether the site shows it change here, everything else in the editor. */
export function OfficeCard({ o }: { o: OfficeCardData }) {
  const { run, supabase, busy, err, msg } = useRpc();
  const shown = officeOnSite(o);
  const update = (patch: { status?: string; visible?: boolean }, ok: string) => void run(() => supabase.from("offices").update(patch).eq("id", o.id), ok);

  return (
    <article className={`card office-card${shown ? "" : " off"}`} aria-label={o.name}>
      <Link href={`/admin/offices?o=${o.id}`} className="ph" tabIndex={-1} aria-hidden="true">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {o.img ? <img src={imgSrc(o.img)} alt="" loading="lazy" /> : <span>אין תמונה</span>}
      </Link>
      <div className="bd">
        <div className="row" style={{ alignItems: "baseline" }}>
          <h2>{o.name}</h2>
          <span>
            <b>{o.price ? money(o.price) : "ללא מחיר"}</b>
            {o.price > 0 && o.mgmtFee > 0 && <span className="muted"> + {money(o.mgmtFee)} ניהול</span>}
          </span>
        </div>
        <div className="muted tn">{o.tenant ? `שוכר: ${o.tenant}` : "אין שוכר רשום"}</div>
        <div className="fld">
          <label htmlFor={`st-${o.id}`}>סטטוס</label>
          <select id={`st-${o.id}`} className={`in st-${o.status}`} disabled={busy} value={o.status} onChange={(e) => update({ status: e.target.value }, "הסטטוס עודכן")}>
            {OFFICE_STATUSES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </div>
        <div className="row" style={{ flexWrap: "nowrap" }}>
          <label className="chk">
            <button type="button" role="switch" aria-checked={shown} className="switch" disabled={busy || o.status === "unavailable"} onClick={() => update({ visible: !o.visible }, o.visible ? "המשרד הוסתר מהאתר" : "המשרד מוצג באתר")}>
              <i />
            </button>
            מוצג באתר
          </label>
          <Link href={`/admin/offices?o=${o.id}`} className="btn b-s">
            עריכה
          </Link>
        </div>
        <Notice err={err} msg={msg} />
      </div>
    </article>
  );
}
