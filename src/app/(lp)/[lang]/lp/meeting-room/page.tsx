import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { preload } from "react-dom";
import { BookRoom } from "@/components/book-room";
import { HeroVideo } from "@/components/hero-client";
import { LpFooter, LpHeader, otherLangHref } from "@/components/lp/lp-chrome";
import { LpStickyBar } from "@/components/lp/lp-sticky-bar";
import { LpTracker } from "@/components/lp/lp-tracker";
import { SavedLang } from "@/components/saved-lang";
import { getT, isLang } from "@/i18n";
import { contactLinks, mapQuery, siteText } from "@/lib/contact";
import { canPayByCard, getSite } from "@/lib/data";
import { addDays, anyStart, imgSrc, money, todayKey } from "@/lib/format";
import { ROOM_ICONS, roomCopy } from "@/lib/lp-copy";
import { pageMeta } from "@/lib/seo";
import { FIRST_DAYS } from "@/lib/slots";
import { availability } from "@/lib/slots-server";

// Short titles for the room's own photos. A photo added in the back office shows its description instead.
const SHOT_TITLES: Record<string, readonly [string, string]> = {
  "uploads/aos-meeting-zoom.webp": ["כולם סביב שולחן אחד", "Everyone at one table"],
  "uploads/AOS8.PNG": ["מסך 75 אינץ׳ מול כולם", "A 75-inch screen for all"],
  "uploads/aos3.JPG": ["פינה שקטה לשיחה", "A quiet corner to talk"],
  "uploads/AOS10.jpg": ["קפה ושתייה קרה, כלולים", "Coffee and cold drinks"],
};

export async function generateMetadata({ params }: PageProps<"/[lang]/lp/meeting-room">): Promise<Metadata> {
  const { lang } = await params;
  if (!isLang(lang)) return {};
  const he = lang === "he";
  return pageMeta({
    lang,
    path: "/lp/meeting-room",
    title: he ? "חדר ישיבות להשכרה בתל אביב" : "Meeting room for rent in Tel Aviv",
    description: he
      ? "חדר ישיבות מעוצב בדרך מנחם בגין 150, תל אביב. מסך 75 אינץ׳, אינטרנט מהיר, קפה ושתייה קרה. 3 שעות, חצי יום או יום מלא, בשריון ישיר."
      : "A designed meeting room at 150 Menachem Begin Road, Tel Aviv. A 75-inch screen, fast internet, coffee and cold drinks. 3 hours, a half day or a full day, booked online.",
    image: `/uploads/og-room-${lang}.jpg`,
    noindex: true,
  });
}

export default async function MeetingRoomLanding({ params, searchParams }: PageProps<"/[lang]/lp/meeting-room">) {
  const { lang } = await params;
  if (!isLang(lang)) notFound();
  const sp = await searchParams;
  const he = lang === "he";
  const t = getT(lang);
  const open = roomCopy(lang);
  const arrow = he ? "←" : "→";
  const [site, payable] = await Promise.all([getSite(), canPayByCard()]);
  // While customers cannot pay by card the booking card takes their details instead, and the buttons that lead to it say so.
  const leave = he ? "להשארת פרטים" : "Leave details";
  const c = payable === false ? { ...open, ctaTop: leave, priceCta: leave } : open;
  const today = todayKey();
  const { settings, packages } = site;
  const room = site.rooms[0];
  const s = siteText(settings.content, lang);
  const q = mapQuery(settings.content.addressHe || s.address);
  const discount = Math.round(settings.memberDiscount * 100);
  const photo = "/uploads/aos-meeting-zoom.webp";
  preload(photo, { as: "image", fetchPriority: "high" });

  // The slot chosen before signing in, when the visitor comes back from Google or an email link.
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
  const pkg = packages.find((p) => p.id === one(sp.p))?.id ?? null;
  const picked = pkg && /^\d{4}-\d{2}-\d{2}$/.test(one(sp.d)) && /^\d{1,2}(\.5)?$/.test(one(sp.s));
  const initial = picked ? { pkg, date: one(sp.d), start: Number(one(sp.s)) } : { pkg: null, date: null, start: null };

  const initialFree = room ? (await Promise.all(packages.map((p) => availability(room.id, today, 62, p.id)))).flat().filter((x) => x.state === "free" && (x.day <= addDays(today, FIRST_DAYS) || x.day === initial.date)) : [];

  const sub = c.sub.replace("{cap}", String(room?.capacity ?? 10));
  const gallery = (room?.images ?? []).slice(0, 4).map((g) => ({ src: imgSrc(g.src), alt: (he ? g.he : g.en) || c.bookT, title: SHOT_TITLES[g.src]?.[he ? 0 : 1] ?? ((he ? g.he : g.en) || c.bookT) }));
  const vatNote = settings.taxMode === "added" ? c.plusVat : settings.taxMode === "included" ? c.inclVat : c.finalP;
  // The room's own opening hours (the site-wide hours in the settings are those of the offices).
  const hour = (n: number) => `${String(n).padStart(2, "0")}:00`;
  const span = (d: number) => (room?.hours[d] ? `${hour(room.hours[d].open)}–${hour(room.hours[d].close)}` : "");
  const hours = [
    { d: he ? "א׳–ה׳" : "Sun–Thu", v: span(0) },
    { d: he ? "שישי" : "Fri", v: span(5) },
  ].filter((x) => x.v);
  const plans = room
    ? packages.map((p) => ({
        id: p.id,
        name: he ? p.nameHe : p.nameEn,
        price: money(p.id === "half" ? room.priceHalf : p.id === "day" ? room.priceDay : room.price),
        times: anyStart(p) ? [he ? "שעת התחלה לבחירתכם" : "Start whenever suits you"] : p.starts.map((x) => `${hour(x)}–${hour(x + p.hours)}`),
      }))
    : [];
  const contacts = contactLinks(settings.content).filter((l) => !l.href.startsWith("mailto:"));
  const waLink = contacts.find((l) => l.href.startsWith("https://wa.me/"));
  const waHref = waLink ? `${waLink.href}?text=${encodeURIComponent(c.waText)}` : null;
  const phone = contacts.find((l) => l.href.startsWith("tel:"));
  const inc: { ic: string; h: string }[] = [
    { ic: ROOM_ICONS.tv, h: he ? "מסך 75 אינץ׳ לשיחות וידאו" : "75-inch screen for video calls" },
    { ic: ROOM_ICONS.users, h: he ? `שולחן לעד ${room?.capacity ?? 10} משתתפים` : `A table for up to ${room?.capacity ?? 10}` },
    { ic: ROOM_ICONS.wifi, h: he ? "אינטרנט מהיר" : "Fast internet" },
    { ic: ROOM_ICONS.ac, h: he ? "מיזוג אוויר" : "Air conditioning" },
    { ic: ROOM_ICONS.coffee, h: he ? "קפה ועוגיות" : "Coffee and cookies" },
    { ic: ROOM_ICONS.fridge, h: he ? "מקרר שתייה קרה" : "Cold drinks fridge" },
  ];
  const faq = room
    ? [
        {
          q: he ? "מתי ההזמנה מאושרת?" : "When is my booking confirmed?",
          a: he ? "מיד עם התשלום. השעות נשמרות לכם רק לאחר שההזמנה שולמה." : "As soon as it is paid. The hours are yours only once the booking has been paid for.",
        },
        {
          q: he ? "אפשר לבטל?" : "Can I cancel?",
          a: he ? `כן. ביטול אפשרי עד ${settings.cancelHours} שעות לפני הפגישה, מהאזור האישי באתר.` : `Yes, up to ${settings.cancelHours} hours before the meeting, from your account on the site.`,
        },
        {
          q: he ? "אפשר להזמין לאותו היום?" : "Can I book for today?",
          a: he ? "הזמנה לאותו היום פתוחה למנויי חדר הישיבות. ללא מנוי אפשר להזמין החל ממחר." : "Same-day booking is open to meeting-room members. Without a membership you can book from tomorrow.",
        },
        {
          q: he ? "צריך יותר משלוש שעות?" : "Need more than three hours?",
          a: he
            ? `בחרו חצי יום (5 שעות, ${money(room.priceHalf)}) או יום מלא (09:00–18:00, ${money(room.priceDay)}).`
            : `Choose a half day (5 hours, ${money(room.priceHalf)}) or a full day (09:00–18:00, ${money(room.priceDay)}).`,
        },
      ]
    : [];

  return (
    <>
      <SavedLang lang={lang} />
      <LpTracker lp="room" />
      <LpHeader lang={lang} c={c} ctaHref="#book" langHref={otherLangHref(lang, "meeting-room", sp)} siteLinks={false} />
      <main id="main" className="mr">
        <section aria-labelledby="lp-h1" className="mr-top">
          <div aria-hidden="true" className="mr-media lp-hero-bg">
            <Image className="lp-photo" src={photo} alt="" fill priority sizes="100vw" style={{ objectPosition: "42% 40%" }} />
            <HeroVideo src="/uploads/hero-room.mp4" small="/uploads/hero-room-m.mp4" />
          </div>
          <div className="mr-in mr-top-grid">
            <div className="mr-copy">
              <p>{c.kicker}</p>
              <h1 id="lp-h1">{c.h1}</h1>
              <p className="sub">{sub}</p>
            </div>
            {room ? (
              <BookRoom
                className="lp-book"
                lang={lang}
                t={t}
                roomId={room.id}
                packages={packages}
                cfg={{ windowDays: settings.windowDays, cancelHours: settings.cancelHours, taxMode: settings.taxMode }}
                today={today}
                initialFree={initialFree}
                initial={initial}
                nextPath={`/${lang}/lp/meeting-room`}
                source="lp-room"
                payable={payable}
              />
            ) : (
              <div id="book" className="lp-book">
                <p className="lp-empty soft">{c.noRoom}</p>
              </div>
            )}
          </div>
        </section>

        {gallery.length > 0 && (
          <section aria-labelledby="g-h" className="mr-sec">
            <div className="mr-in">
              <h2 id="g-h">{c.galT}</h2>
              <p className="mr-lead">{c.galSub}</p>
            </div>
            <div className="mr-gal" role="group" aria-labelledby="g-h" tabIndex={0}>
              {gallery.map((g) => (
                <figure key={g.src}>
                  <div>
                    <Image src={g.src} alt={g.alt} fill sizes="(min-width: 900px) 25vw, 78vw" />
                  </div>
                  <figcaption aria-hidden="true">{g.title}</figcaption>
                </figure>
              ))}
            </div>
          </section>
        )}

        <section aria-labelledby="inc-h" className="mr-sec mr-in mr-pair">
          <div>
            <h2 id="inc-h">{c.incT}</h2>
            <ul className="mr-inc">
              {inc.map((x) => (
                <li key={x.h}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" aria-hidden="true" style={{ strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" }}>
                    <path d={x.ic} />
                  </svg>
                  {x.h}
                </li>
              ))}
            </ul>
          </div>
          {plans.length > 0 && (
            <div className="mr-prices">
              <h2>{c.priceT}</h2>
              <ul>
                {plans.map((p) => (
                  <li key={p.id}>
                    <a href="#book" data-pkg={p.id} data-cta={`price_${p.id}`}>
                      <span>
                        <b>{p.name}</b>
                        <small>
                          {p.times.map((x) => (
                            <bdi key={x} dir={/^\d/.test(x) ? "ltr" : undefined}>
                              {x}
                            </bdi>
                          ))}
                        </small>
                      </span>
                      <strong>{p.price}</strong>
                      <span className="go">
                        {c.priceCta}
                        <span aria-hidden="true"> {arrow}</span>
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
              <p>
                {vatNote}. {c.memK}{" "}
                {he
                  ? `ב־${money(settings.memberPrice)} + מע״מ לחודש: ${discount}% הנחה על כל שריון, והזמנה גם לאותו היום.`
                  : `for ${money(settings.memberPrice)} + VAT a month: ${discount}% off every booking, and same-day booking.`}
              </p>
            </div>
          )}
        </section>

        <section aria-labelledby="faq-h" className="mr-sec mr-in mr-pair">
          <div className="lp-faq">
            <h2 id="faq-h">{c.faqT}</h2>
            <div className="lp-faq-list">
              {faq.map((x) => (
                <details key={x.q}>
                  <summary>
                    {x.q}
                    <span aria-hidden="true">+</span>
                  </summary>
                  <p>{x.a}</p>
                </details>
              ))}
            </div>
          </div>
          <div className="mr-loc">
            <h2>{c.locT}</h2>
            <div className="mr-place">
              <div className="ph">
                <Image src="/uploads/we-out.webp" alt={c.altOut} fill sizes="(min-width: 900px) 20vw, 34vw" />
              </div>
              <div>
                <b>{s.address}</b>
                {hours.map((x) => (
                  <span key={x.d}>
                    {x.d} <bdi dir="ltr">{x.v}</bdi>
                  </span>
                ))}
              </div>
            </div>
            <div className="mr-links">
              <a href={`https://waze.com/ul?q=${q}&navigate=yes`} target="_blank" rel="noopener">
                Waze
              </a>
              <a href={`https://www.google.com/maps/search/?api=1&query=${q}`} target="_blank" rel="noopener">
                Google Maps
              </a>
              {phone && (
                <a href={phone.href} data-cta="phone">
                  <bdi dir="ltr">{phone.label}</bdi>
                </a>
              )}
              {waHref && (
                <a href={waHref} target="_blank" rel="noopener" data-cta="whatsapp">
                  WhatsApp
                </a>
              )}
            </div>
          </div>
        </section>
      </main>
      <LpFooter lang={lang} c={c} siteLinks={false} />
      {room && <LpStickyBar watch={["book"]} href="#book" title={money(room.price)} sub={c.per3k} bold cta={c.ctaTop} />}
    </>
  );
}
