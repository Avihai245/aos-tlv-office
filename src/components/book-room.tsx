"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { errText, tr, type Dict, type Lang } from "@/i18n";
import { cardPaymentOn, payByCard, useCardPayment } from "@/lib/card-payment";
import { addDays, fmtLong, fmtMon, hm, money, parseKey, phoneOk, range, todayKey } from "@/lib/format";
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

type Step = "day" | "hours" | "details";
const STEPS: Step[] = ["day", "hours", "details"];

/**
 * Booking the meeting room, on the room page and on its landing page, one question on the screen at a time: which day, which hours, then
 * a summary with the payment button. A tap on a day or on a start time moves on by itself; the steps at the top, the arrow and "change" go back.
 * Only days and hours that can really be booked are shown, each with its final price. Someone who is not signed in does that in the last
 * step. The phone number never stands in the way of paying: the payment page asks for it next to the card. Only a request without payment
 * asks for it here, next to the button that sends it, because the office has to call. The slot is held (create_hold) when the visitor
 * goes on to pay; while card payment is off the same button sends a booking request instead.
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
  const [step, setStep] = useState<Step | "done">(picked ? "details" : initial.date && initialFree.some((s) => s.day === initial.date) ? "hours" : "day");
  const [move, setMove] = useState<"on" | "back" | undefined>();
  const [wanted, setWanted] = useState<string | null>(initial.pkg);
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
  const day = pickedDay && days.includes(pickedDay) ? pickedDay : null;
  // The last open hours of the chosen day may have just been taken: ask for a day again.
  const view = step === "hours" && !day ? "day" : step;
  // While details are filled in the choice stays as it was made; if it has been taken since, the database says so when it is held.
  const chosen = picked && (open.find((s) => same(s, picked)) ?? (step === "details" || step === "done" ? picked : null));

  const pages = Math.max(1, Math.ceil(days.length / PER_PAGE));
  const page = Math.min(pageState ?? Math.floor(Math.max(0, day ? days.indexOf(day) : 0) / PER_PAGE), pages - 1);
  const shownDays = days.slice(page * PER_PAGE, (page + 1) * PER_PAGE);

  const dayText = (k: string) => fmtLong(k, lang).replace(/\s\d{4}$/, "");
  const lengthOf = (p: Pkg) => (p.id === "day" ? (he ? p.nameHe : p.nameEn) : `${p.hours} ${tr(lang, "שעות", "hours")}`);
  // The hours step asks for a length and then for a start time. The length chosen last, or from a price card, stays while it is open.
  const ofDay = open.filter((s) => s.day === day);
  const length = packages.find((p) => p.id === wanted && ofDay.some((s) => s.pkg === p.id)) ?? packages.find((p) => ofDay.some((s) => s.pkg === p.id));
  const starts = ofDay.filter((s) => s.pkg === length?.id);
  // A discount for certain hours makes the price depend on the start.
  const onePrice = (list: Slot[]) => list.every((s) => s.total === list[0].total);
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

  const toCard = () => document.getElementById("book")?.scrollIntoView({ behavior: "smooth", block: "start" });

  function go(to: Step) {
    setMove(STEPS.indexOf(to) < STEPS.indexOf(view as Step) ? "back" : "on");
    setErr("");
    setStep(to);
  }

  // A new step starts at its question, for the eye and for a screen reader.
  const heading = useRef<HTMLHeadingElement>(null);
  const seen = useRef(view);
  useEffect(() => {
    if (seen.current === view) return;
    seen.current = view;
    heading.current?.focus({ preventScroll: true });
    if ((document.getElementById("book")?.getBoundingClientRect().top ?? 0) < 0) toCard();
  }, [view]);

  // The price cards elsewhere on the page link here with data-pkg: choose a day, then that length is already chosen.
  useEffect(() => {
    const click = (e: MouseEvent) => {
      const id = (e.target as Element | null)?.closest?.("[data-pkg]")?.getAttribute("data-pkg");
      if (!id || busy || step === "done") return;
      setWanted(id);
      setPicked(null);
      setErr("");
      setMove("back");
      setStep("day");
    };
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  }, [busy, step]);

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
        setMove("back");
        setStep("hours");
        void load();
      }
      return fail(code);
    }
    if (await cardPaymentOn()) {
      const code = await payByCard(h.booking.id, lang);
      if (code) {
        fail(code);
        if (code === "gen") setErr(tr(lang, "עמוד התשלום לא נפתח ולא בוצע חיוב. השעות שמורות לכם לכמה דקות, אפשר לנסות שוב.", "The payment page did not open and nothing was charged. Your hours are held for a few minutes, so you can try again."));
      }
      return; // otherwise on the way to the payment page
    }
    const req = await supabase.rpc("request_booking", { p_booking: h.booking.id });
    const r = (req.data ?? {}) as { err?: string; booking?: { ref: string; total: number } };
    if (req.error || r.err || !r.booking) return fail(req.error ? "gen" : r.err ?? "gen");
    setBusy(false);
    const value = Number(r.booking.total) || chosen.total;
    setDone({ ref: r.booking.ref, when, total: money(value) });
    setMove("on");
    setStep("done");
    track("booking_request_submit", { ...where, value, currency: "ILS" });
    toCard();
  }

  function pickHours(s: Slot) {
    setPicked(s);
    track("select_time", where);
    track("begin_checkout", { ...where, value: s.total, currency: "ILS" });
    go("details");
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

  const stepNames: Record<Step, string> = { day: tr(lang, "יום", "Day"), hours: tr(lang, "שעות", "Hours"), details: cardOn === false ? tr(lang, "שליחה", "Send") : tr(lang, "תשלום", "Payment") };
  const at = STEPS.indexOf(view as Step);
  const question = (text: React.ReactNode, back?: Step) => (
    <div className="bq-q">
      {back && (
        <button type="button" className="bq-arrow" disabled={busy} aria-label={tr(lang, "חזרה", "Back")} onClick={() => go(back)}>
          <Chevron back />
        </button>
      )}
      <h3 ref={heading} tabIndex={-1}>
        {text}
      </h3>
    </div>
  );
  const row = (label: string, value: React.ReactNode, to?: Step) => (
    <div>
      <dt>{label}</dt>
      <dd>{value}</dd>
      {to && (
        <button type="button" className="bq-link" disabled={busy} aria-label={`${tr(lang, "שינוי", "Change")}: ${label}`} onClick={() => go(to)}>
          {tr(lang, "שינוי", "Change")}
        </button>
      )}
    </div>
  );

  return (
    <>
      <section id="book" aria-labelledby="bq-h" className={`bq ${className}`}>
        <h2 id="bq-h">{view === "done" ? tr(lang, "בקשת ההזמנה התקבלה", "Booking request received") : tr(lang, "הזמנת חדר הישיבות", "Book the meeting room")}</h2>

        {view !== "done" && days.length > 0 && (
          <ol className="bq-steps">
            {STEPS.map((k, i) => (
              <li key={k} data-on={i <= at || undefined}>
                <button type="button" aria-current={i === at ? "step" : undefined} disabled={busy || i >= at} onClick={() => go(k)}>
                  {i < at ? <Check /> : <i>{i + 1}</i>}
                  {stepNames[k]}
                </button>
              </li>
            ))}
          </ol>
        )}

        {view === "day" && (
          <div key="day" className="bq-stage" data-move={move}>
            {!days.length ? (
              <p className="bq-none">{t.noAvail}</p>
            ) : (
              <>
                <div className="bq-top">
                  {question(tr(lang, "באיזה יום נוח לכם?", "Which day suits you?"))}
                  {pages > 1 && (
                    <span className="bq-nav">
                      <button type="button" className="bq-arrow" disabled={page === 0} aria-label={tr(lang, "ימים קודמים", "Earlier days")} onClick={() => setPage(page - 1)}>
                        <Chevron back />
                      </button>
                      <button type="button" className="bq-arrow" disabled={page === pages - 1} aria-label={tr(lang, "ימים נוספים", "Later days")} onClick={() => setPage(page + 1)}>
                        <Chevron />
                      </button>
                    </span>
                  )}
                </div>
                {alert}
                <div role="group" aria-label={tr(lang, "ימים פנויים", "Open days")} className="bq-days">
                  {shownDays.map((k) => (
                    <button
                      key={k}
                      type="button"
                      aria-pressed={k === day}
                      aria-label={dayText(k)}
                      onClick={() => {
                        if (k !== day) setPicked(null);
                        setPickedDay(k);
                        setPage(page);
                        track("select_date", where);
                        go("hours");
                      }}
                    >
                      {parseKey(k).toLocaleDateString(he ? "he-IL" : "en-GB", { timeZone: "UTC", weekday: he ? "narrow" : "short" })}
                      <b>{parseKey(k).getUTCDate()}</b>
                      {fmtMon(k, lang)}
                    </button>
                  ))}
                </div>
                {waiting && (
                  <p className="bq-wait">
                    {tr(lang, "יש לכם הזמנה שמחכה לתשלום:", "You have a booking waiting for payment:")} <b>{waiting.day}</b>.{" "}
                    <Link href={bookingPath(lang, waiting.ref)}>{tr(lang, "להמשך התשלום", "Go on to pay")}</Link>
                  </p>
                )}
                {ready && !viewer?.isMember && <p className="bq-note">{tr(lang, "הזמנה לאותו היום פתוחה למנויים בלבד.", "Same-day booking is for members only.")}</p>}
              </>
            )}
          </div>
        )}

        {view === "hours" && day && (
          <div key="hours" className="bq-stage" data-move={move}>
            {question(
              <>
                {tr(lang, "כמה שעות, וממתי?", "How long, and from when?")} <span>{dayText(day)}</span>
              </>,
              "day",
            )}
            {alert}
            <div role="group" aria-label={tr(lang, "אורך הפגישה", "Length")} className="bq-lens">
              {packages.map((p) => {
                const list = ofDay.filter((s) => s.pkg === p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    disabled={!list.length}
                    aria-pressed={p === length}
                    onClick={() => {
                      setWanted(p.id);
                      setErr("");
                    }}
                  >
                    {lengthOf(p)}
                    <b>{!list.length ? tr(lang, "תפוס", "Taken") : `${onePrice(list) ? "" : tr(lang, "מ־", "from ")}${money(Math.min(...list.map((s) => s.total)))}`}</b>
                  </button>
                );
              })}
            </div>
            <div role="group" aria-labelledby="bq-from" className="bq-hours">
              <p id="bq-from">{tr(lang, "שעת התחלה", "Start time")}</p>
              <div>
                {starts.map((s) => (
                  <button key={s.start} type="button" aria-pressed={!!chosen && same(s, chosen)} onClick={() => pickHours(s)}>
                    <b>{hm(s.start)}</b>
                    {onePrice(starts) ? `${tr(lang, "עד", "to")} ${hm(s.end)}` : money(s.total)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {view === "details" && chosen && (
          <div key="details" className="bq-stage bq-last" data-move={move}>
            {question(tr(lang, "הכול נכון?", "All set?"), "hours")}
            <dl className="bq-rows">
              {row(tr(lang, "תאריך", "Date"), dayText(chosen.day), "day")}
              {row(tr(lang, "שעות", "Hours"), <bdi dir="ltr">{range(chosen.start, chosen.end)}</bdi>, "hours")}
              {row(tr(lang, "סה״כ", "Total"), `${total}${vat}`)}
            </dl>
            <div className="bq-go">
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
                  {alert}
                  <button type="submit" className="btn btn-gold" disabled={busy || cardOn === null} data-cta="send_request">
                    {busy || cardOn === null ? wait : `${payLabel} · ${total}`}
                  </button>
                  <p className="bq-note">
                    {payNote} {cancelNote}
                  </p>
                  {account}
                </form>
              )}
              {!uid && alert}
            </div>
          </div>
        )}

        {view === "done" && done && (
          <div role="status" className="bq-stage bq-done" data-move={move}>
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

function Check() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true" style={{ strokeWidth: 3, strokeLinecap: "round", strokeLinejoin: "round" }}>
      <path d="m5 12.5 4.5 4.5L19 7.5" />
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
