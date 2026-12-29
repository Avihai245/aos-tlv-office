"use client";

import { anyStart, hm, range } from "@/lib/format";
import { Notice, useRpc, useSynced } from "./use-rpc";

export type HoursData = Record<number, { open: number; close: number }>;
type PkgHours = { name: string; hours: number; starts: number[] };

const DAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
const HOUR_OPTS = Array.from({ length: 19 }, (_, i) => i + 6);

/** Weekly opening hours, with what each day really offers. */
export function RoomHours({ roomId, hours, packages }: { roomId: string; hours: HoursData; packages: PkgHours[] }) {
  const { run, supabase, busy, err, msg, setErr } = useRpc();
  const [sched, setSched] = useSynced(hours);
  const set = (d: number, h: { open: number; close: number } | null) =>
    setSched((s) => {
      const n = { ...s };
      if (h) n[d] = h;
      else delete n[d];
      return n;
    });
  const offered = (h: { open: number; close: number }) =>
    packages
      .map((p) => ({ p, at: p.starts.filter((s) => s >= h.open && s + p.hours <= h.close) }))
      .filter((x) => x.at.length > 0)
      .map(({ p, at }) => ({ name: p.name, at: anyStart(p) && at.length > 1 ? [`התחלה בין ${hm(at[0])} ל־${hm(at[at.length - 1])}`] : at.map((s) => range(s, s + p.hours)) }));

  async function save() {
    const open = Object.entries(sched).map(([d, h]) => ({ room_id: roomId, dow: Number(d), open_hour: h.open, close_hour: h.close }));
    const closed = DAYS.map((_, d) => d).filter((d) => !sched[d]);
    if (open.some((h) => h.close_hour <= h.open_hour)) return setErr("שעת הסגירה חייבת להיות אחרי שעת הפתיחה");
    await run(async () => {
      const up = open.length ? await supabase.from("room_hours").upsert(open, { onConflict: "room_id,dow" }) : { error: null };
      if (up.error) return up;
      return closed.length ? await supabase.from("room_hours").delete().eq("room_id", roomId).in("dow", closed) : { error: null };
    }, "שעות הפעילות נשמרו");
  }

  return (
    <section className="card stack">
      <div>
        <h2>שעות פעילות קבועות</h2>
        <p className="muted sub">מתחת לכל יום מופיע מה לקוחות יכולים להזמין בו. בין שתי פגישות נשמרות תמיד 15 דקות להכנת החדר.</p>
      </div>
      <div>
        {DAYS.map((name, d) => {
          const h = sched[d];
          const list = h ? offered(h) : [];
          return (
            <div key={d} className="hours-row">
              <label className="chk">
                <input type="checkbox" checked={!!h} onChange={(e) => set(d, e.target.checked ? { open: 9, close: 18 } : null)} />
                <b>{name}</b>
              </label>
              {h ? (
                <div className="hh">
                  <select className="in" aria-label={`פתיחה ביום ${name}`} value={h.open} onChange={(e) => set(d, { ...h, open: Number(e.target.value) })}>
                    {HOUR_OPTS.map((o) => <option key={o} value={o}>{hm(o)}</option>)}
                  </select>
                  <span>עד</span>
                  <select className="in" aria-label={`סגירה ביום ${name}`} value={h.close} onChange={(e) => set(d, { ...h, close: Number(e.target.value) })}>
                    {HOUR_OPTS.map((o) => <option key={o} value={o}>{hm(o)}</option>)}
                  </select>
                </div>
              ) : (
                <span className="muted">סגור</span>
              )}
              {h && (list.length > 0 ? <small>{list.map((p) => <span key={p.name}>{p.name}: {p.at.map((t) => <i key={t}>{t}</i>)}</span>)}</small> : <small className="bad">בשעות האלה אין מה להזמין</small>)}
            </div>
          );
        })}
      </div>
      <Notice err={err} msg={msg} />
      <div className="acts">
        <button type="button" className="btn b-p" disabled={busy} onClick={() => void save()}>שמירת שעות הפעילות</button>
        <button type="button" className="btn b-g" onClick={() => setSched(hours)}>ביטול שינויים</button>
      </div>
    </section>
  );
}
