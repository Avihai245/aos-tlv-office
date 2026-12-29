"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { errText, tr, type Dict, type Lang } from "@/i18n";
import { cardPaymentOn, payByCard, useCardPayment } from "@/lib/card-payment";
import { addDays, fmtLong, fmtMon, fmtMonth, money, parseKey, phoneOk, range, todayKey } from "@/lib/format";
import { liveSlots } from "@/lib/slots-client";
import { createClient } from "@/lib/supabase/client";
import { getUtm, track } from "@/lib/track";
import type { Pkg, Slot } from "@/lib/types";
import { bookingPath } from "@/lib/urls";
import { refreshViewer, useViewer } from "@/lib/viewer-client";
import { AuthPanel } from "./auth-panel";

export type BookCfg = { windowDays: number; requestHours: number; cancelHours: number; taxMode: "none" | "included" | "added" };
/** A choice carried in the address (?d=&p=&s=): links from other pages, and the way back from Google or an email link. */
export type BookPick = { date: string | null; start: number | null; pkg: string | null };

/** Two weeks of open days fit on one screen; the arrows show the next ones. */
const PER_PAGE = 12;
const same = (a: Slot, b: Slot) => a.day === b.day && a.start === b.start && a.pkg === b.pkg;

/**
 * Booking the meeting room, on the room page and on its landing page: choose a day, tap one of the hours that are open on it, pay.
 * Only days and hours that can really be booked are shown, for every length at once and each with its final price. Someone who is not
 * signed in gets one more screen for that. The phone number never stands in the way of paying: the payment page asks for it next to the
 * card. Only a request without payment asks for it here, next to the button that sends it, because the office has to call. The slot is held (create_hold) when the visitor goes on to pay;
 * while card payment is off the same button sends a booking request instead.
 */
export function BookRoom({
  lang,
  t,
  roomId,
  packages,
  cfg,
  today: renderedDay,
  initialFree,
  initial,
  nextPath,
  source,
  fromPrice,
  className,
}: {
  lang: Lang;
  t: Dict;
  roomId: string;
  packages: Pkg[];
  cfg: BookCfg;
  /** the day the page was rendered on */
  today: string;
  /** the open slots of all lengths, as a visitor who is not signed in sees them */
  initialFree: Slot[];
  initial: BookPick;
  nextPath: string;
  source: "web" | "lp-room";
  /** shows a bar at the bottom of phones, with this price, while the booking card is off screen */
  fromPrice?: number;
  className: string;
}) {
  const he = lang === "he";
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const { viewer, ready, signedIn } = useViewer();
  const cardOn = useCardPayment();
  const where = source === "web" ? { page: "room" } : { lp: "meeting_room" };

  const [today, setToday] = useState(renderedDay);
  const [free, setFree] = useState(initialFree);
  const [pickedDay, setPickedDay] = useState(initial.date);
  const [picked, setPicked] = useState<Slot | null>(() => initialFree.find((s) => s.day === initial.date && s.start === initial.start && s.pkg === initial.pkg) ?? null);
  const [step, setStep] = useState<"pick" | "details" | "done">(picked ? "details" : "pick");
  const [pageState, setPage] = useState<number | null>(null);
  const [localUid, setLocalUid] = useState<string | null>(null);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [waiting, setWaiting] = useState<{ ref: string; day: string } | null>(null);
  const [done, setDone] = useState<{ ref: string; when: React.ReactNode; total: string } | null>(null);

  const uid = viewer?.id ?? localUid;

  // The page may have waited in the CDN, and a member sees more than it holds: read the day and the availability again.
  const load = useCallback(async () => {
    const day = todayKey();
    const lists = await Promise.all(packages.map((p) => liveSlots(roomId, day, 62, p.id)));
    setToday(day);
    setFree((old) => packages.flatMap((p, i) => lists[i]?.filter((s) => s.state === "free") ?? old.filter((s) => s.pkg === p.id)));
  }, [packages, roomId]);
  useEffect(() => {
    if (ready) void load();
  }, [ready, viewer?.id, load]);

  // A booking this customer started and did not pay for keeps its hours for a while, so they are missing below: offer to go on with it.
  useEffect(() => {
    if (!viewer?.id || !cardOn) return;
    let live = true;
    void supabase
      .from("bookings")
      .select("ref,starts_at")
      .eq("user_id", viewer.id)
      .eq("status", "hold")
      .gt("expires_at", new Date().toISOString())
      .limit(1)
      .maybeSingle()
      .then(({ data }) => live && setWaiting(data ? { ref: data.ref, day: new Date(data.starts_at).toLocaleString(he ? "he-IL" : "en-GB", { timeZone: "Asia/Jerusalem", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" }) } : null));
    return () => {
      live = false;
    };
  }, [viewer?.id, cardOn, supabase, he]);

  const last = addDays(today, cfg.windowDays);
  const open = useMemo(() => free.filter((s) => s.day >= today && s.day <= last), [free, today, last]);
  const days = useMemo(() => [...new Set(open.map((s) => s.day))].sort(), [open]);
  const day = pickedDay && days.includes(pickedDay) ? pickedDay : days[0] ?? null;
  // While details are filled in the choice stays as it was made; if it has been taken since, the database says so when it is held.
  const chosen = picked && (open.find((s) => same(s, picked)) ?? (step === "pick" ? null : picked));

  const pages = Math.max(1, Math.ceil(days.length / PER_PAGE));
  const page = Math.min(pageState ?? Math.floor(Math.max(0, day ? days.indexOf(day) : 0) / PER_PAGE), pages - 1);
  const shownDays = days.slice(page * PER_PAGE, (page + 1) * PER_PAGE);

  const dayText = (k: string) => fmtLong(k, lang).replace(/\s\d{4}$/, "");
  const nameOf = (p: Pkg) => {
    const name = he ? p.nameHe : p.nameEn;
    return name.includes(String(p.hours)) ? name : `${name} · ${p.hours} ${tr(lang, "שעות", "hours")}`;
  };
  const when = chosen && (
    <>
      {dayText(chosen.day)} · <span className="bq-when">{range(chosen.start, chosen.end)}</span>
    </>
  );
  const total = chosen ? money(chosen.total) : "";
  const vat = cfg.taxMode === "none" ? "" : ` ${tr(lang, "כולל מע״מ", "incl. VAT")}`;
  const wait = tr(lang, "רגע…", "One moment…");
  const payLabel = cardOn ? tr(lang, "לתשלום", "Pay") : tr(lang, "שליחת בקשת הזמנה", "Send booking request");
  const needPhone = cardOn === false && !viewer?.phone;
  /** Nothing more to ask, so the first button goes straight to payment. */
  const direct = !!viewer && !needPhone;

  const toCard = () => document.getElementById("book")?.scrollIntoView({ behavior: "smooth", block: "start" });

  // The price cards elsewhere on the page link here with data-pkg: choose the first open slot of that length.
  useEffect(() => {
    const click = (e: MouseEvent) => {
      const id = (e.target as Element | null)?.closest?.("[data-pkg]")?.getAttribute("data-pkg");
      if (!id || busy || step === "done") return;
      const s = open.find((x) => x.pkg === id && x.day >= (day ?? "")) ?? open.find((x) => x.pkg === id);
      if (!s) return;
      setStep("pick");
      setPickedDay(s.day);
      setPage(null);
      setPicked(s);
    };
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, [open, day, busy, step]);

  async function book() {
    if (!chosen) return;
    setBusy(true);
    setErr("");
    const fail = (code: string) => {
      setBusy(false);
      setErr(errText(code, lang, cfg.cancelHours));
    };
    const hold = await supabase.rpc("create_hold", { p_room: roomId, p_date: chosen.day, p_start: chosen.start, p_end: chosen.end, p_source: source, p_utm: getUtm() });
    const h = (hold.data ?? {}) as { err?: string; booking?: { id: string } };
    if (hold.error || h.err || !h.booking) {
      const code = hold.error ? "gen" : h.err ?? "gen";
      if (["taken", "slot", "sameday", "lead", "window"].includes(code)) {
        setPicked(null);
        setStep("pick");
        void load();
      }
      return fail(code);
    }
    if (await cardPaymentOn()) {
      const code = await payByCard(h.booking.id, lang);
      if (code) fail(code);
      return; // otherwise on the way to the payment page
    }
    const req = await supabase.rpc("request_booking", { p_booking: h.booking.id });
    const r = (req.data ?? {}) as { err?: string; booking?: { ref: string; total: number } };
    if (req.error || r.err || !r.booking) return fail(req.error ? "gen" : r.err ?? "gen");
    setBusy(false);
    const value = Number(r.booking.total) || chosen.total;
    setDone({ ref: r.booking.ref, when, total: money(value) });
    setStep("done");
    track("booking_request_submit", { ...where, value, currency: "ILS" });
    toCard();
  }

  function next() {
    if (!chosen) return;
    track("begin_checkout", { ...where, value: chosen.total, currency: "ILS" });
    if (direct) return void book();
    setErr("");
    setStep("details");
    toCard();
  }

  // After signing in or up: go on at once, unless a request still needs a phone number.
  async function afterAuth() {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return;
    setLocalUid(u.user.id);
    void refreshViewer();
    router.refresh();
    const { data: p } = await supabase.from("profiles").select("phone").eq("id", u.user.id).maybeSingle();
    if (p?.phone || (await cardPaymentOn())) await book();
  }

  async function submitDetails(e: React.FormEvent) {
    e.preventDefault();
    if (!uid || busy) return;
    if (needPhone) {
      if (!phoneOk(phone)) return setErr(errText("phone", lang));
      setBusy(true);
      const { error } = await supabase.from("profiles").update({ phone: phone.trim() }).eq("id", uid);
      if (error) {
        setBusy(false);
        return setErr(errText("gen", lang));
      }
    }
    await book();
  }

  async function signOut() {
    await supabase.auth.signOut();
    setLocalUid(null);
    setPhone("");
    setWaiting(null);
    void refreshViewer();
    router.refresh();
  }

  const payNote = cardOn
    ? tr(lang, "משלמים בעמוד מאובטח של קארדקום, וההזמנה מאושרת מיד.", "You pay on a secure Cardcom page and the booking is confirmed at once.")
    : cardOn === false
      ? tr(lang, `לא מתבצע חיוב כעת. המועד נשמר ל־${cfg.requestHours} שעות וניצור קשר לתשלום.`, `Nothing is charged now. We hold the time for ${cfg.requestHours} hours and contact you to complete payment.`)
      : "";
  const cancelNote = tr(lang, `ביטול ללא עלות עד ${cfg.cancelHours} שעות לפני.`, `Free cancellation up to ${cfg.cancelHours} hours before.`);
  const account = viewer && (
    <p className="bq-note">
      {tr(lang, "מזמינים בתור", "Booking as")} {viewer.name || viewer.email}.{" "}
      <button type="button" className="bq-link" disabled={busy} onClick={() => void signOut()}>
        {tr(lang, "לא אתם?", "Not you?")}
      </button>
    </p>
  );
  const alert = err && (
    <p role="alert" className="alert bq-err">
      {err}
    </p>
  );

  return (
    <>
      <section id="book" aria-labelledby="bq-h" className={`bq ${className}`}>
        <h2 id="bq-h">{step === "done" ? tr(lang, "בקשת ההזמנה התקבלה", "Booking request received") : step === "details" ? tr(lang, "עוד רגע מסיימים", "Almost done") : tr(lang, "הזמנת חדר הישיבות", "Book the meeting room")}</h2>

        {step === "pick" && (
          <div className="bq-pick">
            {waiting && (
              <p className="bq-wait">
                {tr(lang, "יש לכם הזמנה שמחכה לתשלום:", "You have a booking waiting for payment:")} <b>{waiting.day}</b>.{" "}
                <Link href={bookingPath(lang, waiting.ref)}>{tr(lang, "להמשך התשלום", "Go on to pay")}</Link>
              </p>
            )}
            {!days.length ? (
              <p className="bq-none">{t.noAvail}</p>
            ) : (
              <>
                <div>
                  <div className="bq-lbl">
                    <b>{tr(lang, "בחרו יום", "Choose a day")}</b>
                    <span className="bq-nav">
                      <span aria-live="polite">{[...new Set(shownDays.map((k) => he ? fmtMonth(k, lang).replace(/\s\d{4}$/, "") : fmtMon(k, lang)))].join(" – ")}</span>
                      {pages > 1 && (
                        <>
                          <button type="button" disabled={page === 0} aria-label={tr(lang, "ימים קודמים", "Earlier days")} onClick={() => setPage(page - 1)}>
                            <Chevron back />
                          </button>
                          <button type="button" disabled={page === pages - 1} aria-label={tr(lang, "ימים נוספים", "Later days")} onClick={() => setPage(page + 1)}>
                            <Chevron />
                          </button>
                        </>
                      )}
                    </span>
                  </div>
                  <div role="group" aria-label={tr(lang, "ימים פנויים", "Open days")} className="bq-days">
                    {shownDays.map((k) => (
                      <button
                        key={k}
                        type="button"
                        aria-pressed={k === day}
                        aria-label={dayText(k)}
                        onClick={() => {
                          setPickedDay(k);
                          setPicked(null);
                          setErr("");
                          track("select_date", where);
                        }}
                      >
                        {parseKey(k).toLocaleDateString(he ? "he-IL" : "en-GB", { timeZone: "UTC", weekday: he ? "narrow" : "short" })}
                        <b>{parseKey(k).getUTCDate()}</b>
                      </button>
                    ))}
                  </div>
                </div>

                <div className="bq-side">
                  <div>
                    <div className="bq-lbl">
                      <b>{tr(lang, "בחרו שעות", "Choose hours")}</b>
                      {day && <span>{dayText(day)}</span>}
                    </div>
                    {packages.map((p) => {
                      const list = open.filter((s) => s.pkg === p.id && s.day === day);
                      if (!list.length) return null;
                      return (
                        <div key={p.id} role="group" aria-label={nameOf(p)} className="bq-hours">
                          <span>{nameOf(p)}</span>
                          <div>
                            {list.map((s) => (
                              <button
                                key={s.start}
                                type="button"
                                aria-pressed={!!chosen && same(s, chosen)}
                                onClick={() => {
                                  setPicked(s);
                                  setErr("");
                                  track("select_time", where);
                                }}
                              >
                                <bdi dir="ltr">{range(s.start, s.end)}</bdi>
                                <b>{money(s.total)}</b>
                              </button>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="bq-go">
                    {chosen && (
                      <p className="bq-sum" aria-live="polite">
                        {when}
                      </p>
                    )}
                    <button type="button" className="btn btn-gold" disabled={!chosen || busy || (direct && cardOn === null)} onClick={next} data-cta="continue">
                      {!chosen ? tr(lang, "בחרו שעות כדי להמשיך", "Choose hours to continue") : busy || (direct && cardOn === null) ? wait : `${direct ? payLabel : tr(lang, "המשך", "Continue")} · ${total}${vat}`}
                    </button>
                    {alert}
                    <p className="bq-note">
                      {direct && payNote} {cancelNote}
                    </p>
                    {direct && account}
                    {ready && !viewer?.isMember && <p className="bq-note">{tr(lang, "הזמנה לאותו היום פתוחה למנויים בלבד.", "Same-day booking is for members only.")}</p>}
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {step === "details" && chosen && (
          <div className="bq-details">
            <div className="bq-recap">
              <span>
                <b>{when}</b>
                {total}
                {vat}
              </span>
              <button
                type="button"
                className="bq-link"
                disabled={busy}
                onClick={() => {
                  setStep("pick");
                  setErr("");
                }}
              >
                {tr(lang, "שינוי", "Change")}
              </button>
            </div>
            {!uid && signedIn && !ready && <div className="auth-box auth-wait" role="status" aria-label={t.busyL} />}
            {!uid && !(signedIn && !ready) && (
              <>
                <p className="bq-note">{tr(lang, "נכנסים פעם אחת, כדי שנדע למי לשלוח את האישור.", "Sign in once, so we know where to send the confirmation.")}</p>
                <AuthPanel lang={lang} t={t} idp="bq" askPhone={false} next={`${nextPath}?d=${chosen.day}&p=${chosen.pkg}&s=${chosen.start}#book`} onSuccess={() => void afterAuth()} start="up" afterEmail={tr(lang, "הקישור יחזיר אתכם לאותו מועד שבחרתם.", "The link brings you back to the slot you chose.")} />
              </>
            )}
            {uid && (
              <form onSubmit={submitDetails} noValidate className="bq-go">
                {needPhone && (
                  <div className="field">
                    <label htmlFor="bq-ph">{tr(lang, "טלפון, כדי שנוכל לעדכן אתכם", "Phone, so we can update you")}</label>
                    <input id="bq-ph" className="input ltr-in" type="tel" inputMode="tel" dir="ltr" autoComplete="tel" value={phone} onChange={(e) => (setPhone(e.target.value), setErr(""))} />
                  </div>
                )}
                <button type="submit" className="btn btn-gold" disabled={busy || cardOn === null} data-cta="send_request">
                  {busy || cardOn === null ? wait : `${payLabel} · ${total}`}
                </button>
                <p className="bq-note">
                  {payNote} {cancelNote}
                </p>
                {account}
              </form>
            )}
            {alert}
          </div>
        )}

        {step === "done" && done && (
          <div role="status" className="bq-details">
            <div className="bq-recap">
              <span>
                <b>{done.when}</b>
                {done.total}
                {vat}
              </span>
              <bdi dir="ltr">{done.ref}</bdi>
            </div>
            <p className="bq-note">{tr(lang, `ניצור קשר להשלמת התשלום, וההזמנה תאושר לאחר אימותו. המועד שמור עבורכם ${cfg.requestHours} שעות.`, `We will contact you to complete payment, and the booking is confirmed once it is verified. The time is held for you for ${cfg.requestHours} hours.`)}</p>
            <Link href={bookingPath(lang, done.ref)} className="btn btn-dark">
              {tr(lang, "לפרטי ההזמנה", "Booking details")}
            </Link>
          </div>
        )}
      </section>
      {fromPrice !== undefined && <BookBar title={chosen ? total : money(fromPrice)} sub={chosen ? when : t.perBlock3} cta={chosen ? tr(lang, "להמשך", "Continue") : tr(lang, "לבחירת שעות", "Choose hours")} go={toCard} />}
    </>
  );
}

function Chevron({ back }: { back?: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true" style={{ strokeWidth: 2, strokeLinecap: "round", strokeLinejoin: "round" }}>
      <path d={back ? "m15 18-6-6 6-6" : "m9 18 6-6-6-6"} />
    </svg>
  );
}

/** On phones, the way back to the booking card once it has scrolled off the screen. */
function BookBar({ title, sub, cta, go }: { title: string; sub: React.ReactNode; cta: string; go: () => void }) {
  const [off, setOff] = useState(false);
  useEffect(() => {
    const card = document.getElementById("book");
    if (!card || !("IntersectionObserver" in window)) return;
    const io = new IntersectionObserver(([e]) => setOff(!e.isIntersecting));
    io.observe(card);
    return () => io.disconnect();
  }, []);
  if (!off) return null;
  return (
    <div className="room-bar only-mob">
      <div style={{ minWidth: 0, lineHeight: 1.25 }}>
        <b>{title}</b>
        <span>{sub}</span>
      </div>
      <button type="button" onClick={go}>
        {cta}
      </button>
    </div>
  );
}
