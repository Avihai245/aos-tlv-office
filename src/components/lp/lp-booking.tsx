"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { errText, tr, type Dict, type Lang } from "@/i18n";
import { cardPaymentOn, payByCard, useCardPayment } from "@/lib/card-payment";
import { addDays, dowOf, fmtLong, money, parseKey, phoneOk, range, todayKey } from "@/lib/format";
import type { RoomCopy } from "@/lib/lp-copy";
import { fetchSlots } from "@/lib/slots";
import { liveSlots } from "@/lib/slots-client";
import { createClient } from "@/lib/supabase/client";
import { getUtm, track } from "@/lib/track";
import type { Pkg, Slot } from "@/lib/types";
import { refreshViewer, useViewer } from "@/lib/viewer-client";
import { bookingPath } from "@/lib/urls";
import { AuthPanel } from "../auth-panel";

export type LpRoom = { id: string; price: number; priceHalf: number; priceDay: number; hours: Record<number, { open: number; close: number }> };
export type LpCfg = { cancelHours: number; requestHours: number; taxMode: "none" | "included" | "added"; memberDiscount: number };
/** A choice carried in the address (?p=&d=&s=), so signing in with Google or an email link returns to the chosen slot. initialSlots are for `pkg`, or p3. */
export type LpPick = { pkg: string | null; date: string | null; start: number | null };

const DAYS = 14;
const CHECK = "M20 6 9 17l-5-5";

/**
 * The booking card of the meeting-room page: 14 days, a length (3 hours, half day, full day), a time, then details.
 * It uses the same database functions as the booking page (availability, hold, request) and records the request as coming from
 * this page together with the campaign tags, so it shows up in the same calendar and in the back office like any other booking.
 */
export function LpBooking({ lang, t, c, room, packages, cfg, today: renderedDay, initialSlots, initial, nextPath }: { lang: Lang; t: Dict; c: RoomCopy; room: LpRoom; packages: Pkg[]; cfg: LpCfg; /** the day the page was rendered on */ today: string; initialSlots: Slot[]; initial: LpPick; nextPath: string }) {
  const he = lang === "he";
  const router = useRouter();
  const supabase = useMemo(() => createClient(), []);
  const loc = he ? "he-IL" : "en-GB";
  const arrow = he ? "←" : "→";
  const { viewer, ready, signedIn } = useViewer();
  const cardOn = useCardPayment();
  const [today, setToday] = useState(renderedDay);
  const member = !!viewer?.isMember;

  const [slotsBy, setSlotsBy] = useState<Record<string, Slot[]>>({ [initial.pkg ?? "p3"]: initialSlots });
  const [pkg, setPkg] = useState<string | null>(() => initial.pkg ?? packages.find((p) => p.id === "p3")?.id ?? null);
  const [pickedDate, setPickedDate] = useState<string | null>(initial.date);
  const [start, setStart] = useState<number | null>(initial.start);
  const [stepState, setStep] = useState<"pick" | "details" | "done">(() => (initialSlots.some((s) => s.day === initial.date && s.start === initial.start && s.state === "free") ? "details" : "pick"));
  const [hint, setHint] = useState(false);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [localUid, setLocalUid] = useState<string | null>(null);
  const [typedPhone, setPhone] = useState<string | null>(null);
  const phone = typedPhone ?? viewer?.phone ?? "";
  const [done, setDone] = useState<{ ref: string; when: string; total: string } | null>(null);

  const uid = viewer?.id ?? localUid;
  const list = useMemo(() => slotsBy[pkg ?? "p3"] ?? slotsBy.p3 ?? [], [slotsBy, pkg]);
  const pk = packages.find((p) => p.id === pkg) ?? null;

  // The page may have waited in the CDN, and a member sees more than it holds: read the day and the availability again.
  useEffect(() => {
    if (!ready) return;
    let live = true;
    const day = todayKey();
    setToday(day);
    for (const p of new Set(["p3", initial.pkg ?? "p3"])) {
      void liveSlots(room.id, day, DAYS, p).then((list) => {
        if (live && list) setSlotsBy((s) => ({ ...s, [p]: list }));
      });
    }
    return () => {
      live = false;
    };
  }, [ready, viewer?.id, room.id, initial.pkg]);

  // The next 14 days with what is open on each, for the package chosen (3 hours until one is chosen).
  const days = useMemo(() => {
    return Array.from({ length: DAYS }, (_, i) => {
      const k = addDays(today, i);
      const ds = list.filter((s) => s.day === k);
      const free = ds.filter((s) => s.state === "free").length;
      const st: "closed" | "full" | "members" | "open" =
        !room.hours[dowOf(k)] || ds.length === 0 || ds.every((s) => s.state === "past") ? "closed" : free ? "open" : ds.some((s) => s.state === "members_only") ? "members" : "full";
      return { k, free, st };
    });
  }, [list, room.hours, today]);
  const date = pickedDate && days.some((d) => d.k === pickedDate && d.st === "open") ? pickedDate : days.find((d) => d.st === "open")?.k ?? null;
  const loading = !!pkg && !slotsBy[pkg];
  const open = days.filter((d) => d.st === "open");
  const slots = pkg && date && !loading ? list.filter((s) => s.day === date) : [];
  const chosen = pkg && date && start !== null ? slots.find((s) => s.start === start && s.state === "free") ?? null : null;
  // The slot in the address may have been taken since: back to choosing.
  const step = stepState === "details" && !loading && !chosen ? "pick" : stepState;
  const end = chosen && pk ? chosen.start + pk.hours : null;

  const base = (p: Pkg) => (p.id === "half" ? room.priceHalf : p.id === "day" ? room.priceDay : room.price);
  const priceOf = (p: Pkg) => money(member ? Math.round(base(p) * (1 - cfg.memberDiscount) * 100) / 100 : base(p));
  const stateText = (s: string) => ({ held: he ? "שמור זמנית" : "On hold", booked: he ? "תפוס" : "Booked", blocked: he ? "לא זמין" : "Unavailable", past: he ? "עבר" : "Past", members_only: c.members })[s] ?? "";
  const dayLabel = (k: string) => fmtLong(k, lang).replace(/\s\d{4}$/, "");
  const when = chosen && end !== null ? `${dayLabel(chosen.day)} · ${range(chosen.start, end)}` : c.noTime;
  const total = chosen ? money(chosen.total) + (cfg.taxMode === "added" ? ` ${c.inclVatShort}` : "") : "";

  async function loadPkg(p: string) {
    const rows = await fetchSlots(supabase, room.id, today, DAYS, p);
    setSlotsBy((s) => ({ ...s, [p]: rows }));
  }
  const pickPkg = (p: Pkg) => {
    setPkg(p.id);
    setStart(null);
    setErr("");
    setHint(false);
    if (!slotsBy[p.id]) void loadPkg(p.id);
  };

  // The price cards elsewhere on the page link here with data-pkg, so the length is already chosen on arrival.
  useEffect(() => {
    const click = (e: MouseEvent) => {
      const id = (e.target as Element | null)?.closest?.("[data-pkg]")?.getAttribute("data-pkg");
      const p = packages.find((x) => x.id === id);
      if (!p || busy || step === "done") return;
      setStep("pick");
      pickPkg(p);
    };
    document.addEventListener("click", click);
    return () => document.removeEventListener("click", click);
  });

  async function book(userId: string) {
    if (!chosen || end === null || !userId) return;
    setBusy(true);
    setErr("");
    const hold = await supabase.rpc("create_hold", { p_room: room.id, p_date: chosen.day, p_start: chosen.start, p_end: end, p_source: "lp-room", p_utm: getUtm() });
    const h = (hold.data ?? {}) as { err?: string; booking?: { id: string } };
    if (hold.error || h.err || !h.booking) {
      const code = hold.error ? "gen" : h.err ?? "gen";
      setBusy(false);
      setErr(errText(code, lang, cfg.cancelHours));
      if (["taken", "slot", "sameday", "lead"].includes(code)) {
        setStep("pick");
        setStart(null);
        if (pkg) void loadPkg(pkg);
      }
      return;
    }
    if (await cardPaymentOn()) {
      const code = await payByCard(h.booking.id, lang);
      if (!code) return; // on the way to the payment page
      setBusy(false);
      setErr(errText(code, lang, cfg.cancelHours));
      return;
    }
    const req = await supabase.rpc("request_booking", { p_booking: h.booking.id });
    const r = (req.data ?? {}) as { err?: string; booking?: { ref: string; total: number } };
    setBusy(false);
    if (req.error || r.err || !r.booking) {
      setErr(errText(req.error ? "gen" : r.err ?? "gen", lang, cfg.cancelHours));
      return;
    }
    setDone({ ref: r.booking.ref, when, total: money(Number(r.booking.total) || chosen.total) });
    setStep("done");
    track("booking_request_submit", { lp: "meeting_room", value: Number(r.booking.total) || chosen.total, currency: "ILS" });
    document.getElementById("book")?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  // After signing in or up: learn who it is, refresh what the server knows, and send the request once there is a phone number.
  async function afterAuth() {
    const { data: u } = await supabase.auth.getUser();
    if (!u.user) return;
    setLocalUid(u.user.id);
    const { data: p } = await supabase.from("profiles").select("phone").eq("id", u.user.id).maybeSingle();
    setPhone(p?.phone ?? "");
    void refreshViewer();
    router.refresh();
    if (p?.phone) await book(u.user.id);
  }

  async function savePhone(e: React.FormEvent) {
    e.preventDefault();
    if (!uid) return;
    if (!phoneOk(phone)) return setErr(errText("phone", lang));
    setBusy(true);
    const { error } = await supabase.from("profiles").update({ phone: phone.trim() }).eq("id", uid);
    setBusy(false);
    if (error) return setErr(errText("gen", lang));
    await book(uid);
  }

  const cont = () => {
    if (!chosen) return setHint(true);
    setStep("details");
    setErr("");
    setHint(false);
    track("begin_checkout", { lp: "meeting_room", value: chosen.total, currency: "ILS" });
    document.getElementById("book")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  const needPhone = !!uid && !phone;

  return (
    <div id="book" className="lp-book">
      <h2>{step === "done" ? c.doneT : c.bookT}</h2>

      {step === "pick" && (
        <>
          <div role="group" aria-label={c.pkTitle} className="mr-seg">
            {packages.map((p) => (
              <button key={p.id} type="button" aria-pressed={p.id === pkg} onClick={() => pickPkg(p)}>
                {he ? p.nameHe : p.nameEn}
                <b>{priceOf(p)}</b>
              </button>
            ))}
          </div>

          <div>
            <div className="mr-lbl">
              <b>{c.pickDay}</b>
              <span>{[...new Set(open.map((d) => parseKey(d.k).toLocaleDateString(loc, { timeZone: "UTC", month: "long" })))].join(" – ")}</span>
            </div>
            {/* Only days that can be booked, in one row that scrolls sideways. */}
            <div role="group" aria-label={c.pickDay} className="mr-days">
              {open.map((d) => (
                <button
                  key={d.k}
                  type="button"
                  aria-pressed={d.k === date}
                  aria-label={`${dayLabel(d.k)}, ${d.free} ${c.freeAria}`}
                  onClick={() => {
                    setPickedDate(d.k);
                    setStart(null);
                    setHint(false);
                    track("select_date", { lp: "meeting_room" });
                  }}
                >
                  {parseKey(d.k).toLocaleDateString(loc, { timeZone: "UTC", weekday: he ? "narrow" : "short" })}
                  <b>{parseKey(d.k).getUTCDate()}</b>
                </button>
              ))}
            </div>
            {!loading && !open.length && <p className="lp-empty soft">{c.noDays}</p>}
          </div>

          <div>
            <div className="mr-lbl">
              <b>{c.pickTime}</b>
              {date && <span>{dayLabel(date)}</span>}
            </div>
            <div role="group" aria-label={c.pickTime} className="mr-times">
              {loading && <p role="status">{c.loading}</p>}
              {slots.map((s) => {
                const free = s.state === "free";
                return (
                  <button
                    key={s.start}
                    type="button"
                    disabled={!free}
                    aria-pressed={free && s.start === start}
                    aria-label={free ? undefined : `${range(s.start, s.end)}, ${stateText(s.state)}`}
                    onClick={() => {
                      setStart(s.start === start ? null : s.start);
                      setHint(false);
                      track("select_time", { lp: "meeting_room" });
                    }}
                  >
                    <bdi dir="ltr">{range(s.start, s.end)}</bdi>
                  </button>
                );
              })}
            </div>
          </div>

          <button type="button" className="lp-submit" onClick={cont} data-cta="continue">
            {c.cont}
            {total && ` · ${total}`}
            <span aria-hidden="true"> {arrow}</span>
          </button>
          {hint && (
            <p role="alert" className="lp-err">
              {c.needPick}
            </p>
          )}
          <p className="lp-note">
            {c.noCharge} {member ? c.sameDayMem : c.sameDay}
          </p>
        </>
      )}

      {step === "details" && (
        <>
          <div className="lp-recap">
            <span>
              <b>{when}</b>
              <small>{total}</small>
            </span>
            <button type="button" className="lp-linkbtn" onClick={() => setStep("pick")}>
              {c.change}
            </button>
          </div>
          {!uid && signedIn && !ready && <div className="auth-box auth-wait" role="status" aria-label={t.busyL} />}
          {!uid && !(signedIn && !ready) && (
            <>
              <p className="lp-note" style={{ fontSize: 15 }}>
                {c.signInFirst}
              </p>
              <AuthPanel lang={lang} t={t} idp="lp" next={chosen ? `${nextPath}?p=${pkg}&d=${chosen.day}&s=${chosen.start}#book` : nextPath} onSuccess={afterAuth} start="up" afterEmail={tr(lang, "הקישור יחזיר אתכם לאותו מועד שבחרתם.", "The link brings you back to the slot you chose.")} />
            </>
          )}
          {needPhone && (
            <form onSubmit={savePhone} noValidate className="lp-form">
              <div className="lp-fld">
                <label htmlFor="lp-ph">{c.fPhone}</label>
                <input id="lp-ph" className="lp-in ltr" type="tel" inputMode="tel" dir="ltr" autoComplete="tel" value={phone} onChange={(e) => (setPhone(e.target.value), setErr(""))} />
              </div>
              <p className="lp-note">{c.phoneWhy}</p>
              <button type="submit" className="lp-submit dark" disabled={busy}>
                {busy ? tr(lang, "רגע…", "One moment…") : c.savePhone}
              </button>
            </form>
          )}
          {uid && !needPhone && (
            <div className="lp-form">
              <p className="lp-note" style={{ fontSize: 15 }}>
                {c.bookingAs}
                {viewer?.name || viewer?.email || ""}
                {viewer?.email && viewer?.name ? ` · ${viewer.email}` : ""}
              </p>
              <button type="button" className="lp-submit dark" disabled={busy || cardOn === null} onClick={() => void book(uid)} data-cta="send_request">
                {busy || cardOn === null ? tr(lang, "רגע…", "One moment…") : cardOn ? `${tr(lang, "לתשלום ואישור ההזמנה", "Pay and confirm")} · ${total}` : c.submitReq}
              </button>
              {cardOn !== null && <p className="lp-note">{cardOn ? tr(lang, "התשלום בעמוד מאובטח של קארדקום. ההזמנה מאושרת מיד לאחר התשלום.", "You pay on a secure Cardcom page. The booking is confirmed as soon as you pay.") : tr(lang, "לא מתבצע חיוב כעת.", "You won't be charged now.")}</p>}
              {viewer && (
                <button
                  type="button"
                  className="lp-linkbtn"
                  onClick={async () => {
                    await supabase.auth.signOut();
                    setLocalUid(null);
                    setPhone(null);
                    void refreshViewer();
                    router.refresh();
                  }}
                >
                  {c.notYou}
                </button>
              )}
            </div>
          )}
        </>
      )}

      {step === "done" && done && (
        <div role="status" className="lp-done">
          <span className="ok" aria-hidden="true">
            <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 2.4, strokeLinecap: "round", strokeLinejoin: "round" }}>
              <path d={CHECK} />
            </svg>
          </span>
          <dl className="lp-dl-done">
            <dt>{c.refL}</dt>
            <dd style={{ direction: "ltr", textAlign: "start" }}>{done.ref}</dd>
            <dt>{c.whenL}</dt>
            <dd>{done.when}</dd>
            <dt>{c.totalL}</dt>
            <dd>{done.total}</dd>
          </dl>
          <p>{he ? `שלחנו אישור קבלה. ניצור קשר להשלמת התשלום, וההזמנה תאושר לאחר אימותו. המועד שמור עבורכם ${cfg.requestHours} שעות.` : `We will contact you to complete payment, and the booking is confirmed once it is verified. The time is held for you for ${cfg.requestHours} hours.`}</p>
          <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
            <Link href={bookingPath(lang, done.ref)} className="lp-link light">
              {c.toBooking}
            </Link>
            <Link href={`/${lang}/account`} className="lp-link line">
              {c.toAccount}
            </Link>
          </div>
        </div>
      )}

      {err && (
        <p role="alert" className="lp-err">
          {err}
        </p>
      )}
    </div>
  );
}
