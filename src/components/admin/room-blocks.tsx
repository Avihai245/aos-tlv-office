"use client";

import { useState } from "react";
import { addDays, dowOf, fmtShort, hm, range } from "@/lib/format";
import { Field } from "./fields";
import type { HoursData } from "./room-hours";
import { Notice, useRpc } from "./use-rpc";

export type BlockRow = { id: string; date: string; start: number; end: number; reason: string };
type Group = { ids: string[]; from: string; to: string; start: number; end: number; full: boolean; reason: string };

const HOUR_OPTS = Array.from({ length: 19 }, (_, i) => i + 6);
const MAX_DAYS = 62;

/** Closes the room on chosen dates (holidays, maintenance), a whole range at once. Days that already have a booking are left open and named. */
export function RoomBlocks({ roomId, hours, blocks, today }: { roomId: string; hours: HoursData; blocks: BlockRow[]; today: string }) {
  const { run, supabase, busy, err, msg, setErr, setMsg } = useRpc();
  const [f, setF] = useState({ from: "", to: "", all: true, start: 9, end: 12, reason: "" });
  const [skipped, setSkipped] = useState<string[]>([]);

  // Whole days that follow each other (closed weekdays aside) with the same reason read as one range.
  const groups: Group[] = [];
  for (const b of blocks) {
    const h = hours[dowOf(b.date)];
    const full = !h || (b.start <= h.open && b.end >= h.close);
    const g = groups[groups.length - 1];
    let next = g ? addDays(g.to, 1) : "";
    while (g && next < b.date && !hours[dowOf(next)]) next = addDays(next, 1);
    if (g && g.full && full && g.reason === b.reason && next === b.date) {
      g.ids.push(b.id);
      g.to = b.date;
    } else groups.push({ ids: [b.id], from: b.date, to: b.date, start: b.start, end: b.end, full, reason: b.reason });
  }

  async function add() {
    setMsg("");
    setSkipped([]);
    const to = f.to || f.from;
    if (!f.from || to < f.from || f.from < today) return setErr("בחרו טווח תאריכים תקין, מהיום והלאה");
    if (!f.all && f.end <= f.start) return setErr("שעת הסיום חייבת להיות אחרי שעת ההתחלה");
    const days: string[] = [];
    for (let d = f.from; d <= to && days.length <= MAX_DAYS; d = addDays(d, 1)) days.push(d);
    if (days.length > MAX_DAYS) return setErr(`אפשר לחסום עד ${MAX_DAYS} ימים בכל פעם`);
    const open = days.filter((d) => hours[dowOf(d)]);
    if (open.length === 0) return setErr("החדר סגור ממילא בתאריכים האלה");

    const taken: string[] = [];
    await run(
      async () => {
        const res = await Promise.all(
          open.map((d) => {
            const h = hours[dowOf(d)];
            return supabase.rpc("admin_add_block", { p_room: roomId, p_date: d, p_start: f.all ? h.open : f.start, p_end: f.all ? h.close : f.end, p_reason: f.reason });
          }),
        );
        let error: { message: string } | null = null;
        res.forEach((r, i) => {
          const code = (r.data as { err?: string } | null)?.err;
          if (code === "conflict") taken.push(open[i]);
          else if (r.error || code) error = { message: code ?? "gen" };
        });
        return { error };
      },
      "הבקשה טופלה",
      () => setF((s) => ({ ...s, from: "", to: "", reason: "" })),
    );
    setSkipped(taken);
    const done = open.length - taken.length;
    setMsg((m) => (m ? (done === 0 ? "" : done === 1 ? "נחסם יום אחד" : `נחסמו ${done} ימים`) : m));
  }

  return (
    <section id="blocks" className="card stack">
      <div>
        <h2>חסימת תאריכים</h2>
        <p className="muted sub">לחג, חופשה או תחזוקה. בזמן החסימה אי אפשר להזמין את החדר.</p>
      </div>
      <div className="form-grid">
        <Field id="bl-from" label="מתאריך"><input id="bl-from" className="in" type="date" dir="ltr" min={today} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field id="bl-to" label="עד תאריך (רשות)"><input id="bl-to" className="in" type="date" dir="ltr" min={f.from || today} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
        <Field id="bl-re" label="סיבה (רק אתם רואים)"><input id="bl-re" className="in" maxLength={200} value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} /></Field>
      </div>
      <label className="chk"><input type="checkbox" checked={f.all} onChange={(e) => setF({ ...f, all: e.target.checked })} />כל היום</label>
      {!f.all && (
        <div className="form-grid">
          <Field id="bl-s" label="משעה"><select id="bl-s" className="in" value={f.start} onChange={(e) => setF({ ...f, start: Number(e.target.value) })}>{HOUR_OPTS.map((o) => <option key={o} value={o}>{hm(o)}</option>)}</select></Field>
          <Field id="bl-e" label="עד שעה"><select id="bl-e" className="in" value={f.end} onChange={(e) => setF({ ...f, end: Number(e.target.value) })}>{HOUR_OPTS.map((o) => <option key={o} value={o}>{hm(o)}</option>)}</select></Field>
        </div>
      )}
      <Notice err={err} msg={msg} />
      {skipped.length > 0 && (
        <div role="alert" className="flash note" style={{ margin: 0 }}>
          לא נחסמו, כי יש בהם הזמנה או חסימה: {skipped.map((d) => fmtShort(d, "he")).join(" · ")}
        </div>
      )}
      <div><button type="button" className="btn b-p" disabled={busy} onClick={() => void add()}>חסימה</button></div>

      <div className="sect">
        <h3>חסימות קרובות</h3>
        {groups.length === 0 && <p className="muted" style={{ margin: 0 }}>אין חסימות.</p>}
        <ul className="list">
          {groups.map((g) => (
            <li key={g.ids[0]}>
              <span>
                <b>{g.from === g.to ? fmtShort(g.from, "he") : `${fmtShort(g.from, "he")} עד ${fmtShort(g.to, "he")}`}</b> · {g.full ? "כל היום" : range(g.start, g.end)}
                {g.reason && <span className="muted"> · {g.reason}</span>}
              </span>
              <button type="button" className="btn b-s b-sm" disabled={busy} onClick={() => window.confirm("לשחרר את החסימה?") && void run(() => supabase.from("blocks").delete().in("id", g.ids), "החסימה שוחררה")}>
                שחרור
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
