import type { Metadata } from "next";
import Image from "next/image";
import { notFound } from "next/navigation";
import { Fragment } from "react";
import { preload } from "react-dom";
import { HeroVideo } from "@/components/hero-client";
import { LpBooking } from "@/components/lp/lp-booking";
import { LpFooter, LpHeader, otherLangHref } from "@/components/lp/lp-chrome";
import { LpMotion } from "@/components/lp/lp-motion";
import { LpStickyBar } from "@/components/lp/lp-sticky-bar";
import { LpTracker } from "@/components/lp/lp-tracker";
import { getT, isLang } from "@/i18n";
import { contactLinks, mapQuery, siteText } from "@/lib/contact";
import { getSite, getViewer } from "@/lib/data";
import { imgSrc, money, pad, todayKey } from "@/lib/format";
import { ROOM_ICONS, roomCopy } from "@/lib/lp-copy";
import { pageMeta } from "@/lib/seo";
import { availability } from "@/lib/slots-server";
import { createClient } from "@/lib/supabase/server";

// Short titles for the room's own photos. A photo added in the back office shows its description instead.
const SHOT_TITLES: Record<string, readonly [string, string]> = {
  "uploads/aos-meeting-zoom.webp": ["כולם סביב שולחן אחד", "Everyone at one table"],
  "uploads/AOS8.PNG": ["מסך 75 אינץ׳ מול כולם", "A 75-inch screen for all"],
  "uploads/aos3.JPG": ["פינה שקטה לשיחה", "A quiet corner to talk"],
  "uploads/AOS10.jpg": ["קפה ושתייה קרה, כלולים", "Coffee and cold drinks"],
};
const HERO_VIDEO = process.env.NEXT_PUBLIC_HERO_VIDEO || "/uploads/hero.mp4";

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
  const c = roomCopy(lang);
  const arrow = he ? "←" : "→";
  const [site, viewer] = await Promise.all([getSite(), getViewer()]);
  const { settings, packages } = site;
  const room = site.rooms[0];
  const s = siteText(settings.content, lang);
  const q = mapQuery(settings.content.addressHe || s.address);
  const discount = Math.round(settings.memberDiscount * 100);
  const photo = "/uploads/aos-meeting-zoom.webp";
  preload(photo, { as: "image", fetchPriority: "high" });

  let initialSlots: Awaited<ReturnType<typeof availability>> = [];
  if (room) {
    const supabase = await createClient();
    initialSlots = await availability(supabase, !!viewer, room.id, todayKey(), 14, "p3");
  }

  const sub = c.sub.replace("{cap}", String(room?.capacity ?? 10));
  const facts = [
    { v: room ? money(room.price) : "—", k: c.per3k },
    { v: String(room?.capacity ?? 10), k: c.seatsK },
    { v: c.tvV, k: c.tvK },
  ];
  const gallery = (room?.images ?? []).slice(0, 4).map((g) => ({ src: imgSrc(g.src), alt: (he ? g.he : g.en) || c.bookT, title: SHOT_TITLES[g.src]?.[he ? 0 : 1] ?? ((he ? g.he : g.en) || c.bookT) }));
  const vatNote = settings.taxMode === "added" ? c.plusVat : settings.taxMode === "included" ? c.inclVat : c.finalP;
  const plans = room
    ? packages.map((p) => ({
        id: p.id,
        name: he ? p.nameHe : p.nameEn,
        price: money(p.id === "half" ? room.priceHalf : p.id === "day" ? room.priceDay : room.price),
        times: p.starts.map((x) => `${pad(x)}:00–${pad(x + p.hours)}:00`),
      }))
    : [];
  // The room's own opening hours (the site-wide hours in the settings are those of the offices).
  const span = (d: number) => (room?.hours[d] ? `${pad(room.hours[d].open)}:00–${pad(room.hours[d].close)}:00` : "");
  const hours = [
    { d: he ? "א׳–ה׳" : "Sun–Thu", v: span(0) },
    { d: he ? "שישי" : "Fri", v: span(5) },
  ].filter((x) => x.v);
  const contacts = contactLinks(settings.content).filter((l) => !l.href.startsWith("mailto:"));
  const waLink = contacts.find((l) => l.href.startsWith("https://wa.me/"));
  const waHref = waLink ? `${waLink.href}?text=${encodeURIComponent(c.waText)}` : null;
  const phone = contacts.find((l) => l.href.startsWith("tel:"));
  const inc: { ic: string; h: string; p: string }[] = [
    { ic: ROOM_ICONS.tv, h: he ? "מסך 75 אינץ׳" : "75-inch screen", p: he ? "שיחות וידאו ומצגות על מסך שכולם רואים." : "Video calls and presentations on a screen everyone can see." },
    { ic: ROOM_ICONS.users, h: he ? `עד ${room?.capacity ?? 10} משתתפים` : `Up to ${room?.capacity ?? 10} people`, p: he ? "שולחן ועידה גדול וכיסאות מנהלים נוחים." : "A large conference table and comfortable executive chairs." },
    { ic: ROOM_ICONS.wifi, h: he ? "אינטרנט מהיר" : "Fast internet", p: he ? "חיבור יציב לשיחות, לשיתוף מסך ולהעלאת קבצים." : "A stable connection for calls, screen sharing and uploads." },
    { ic: ROOM_ICONS.ac, h: he ? "מיזוג אוויר" : "Air conditioning", p: he ? "טמפרטורה נעימה לאורך כל הפגישה." : "Comfortable all meeting long." },
    { ic: ROOM_ICONS.fridge, h: he ? "מקרר שתייה" : "Drinks fridge", p: he ? "שתייה קרה מחכה לכם ולאורחים." : "Cold drinks ready for you and your guests." },
    { ic: ROOM_ICONS.coffee, h: he ? "קפה ועוגיות" : "Coffee and cookies", p: he ? "קפה טוב וכיבוד קל, בלי לצאת מהחדר." : "Good coffee and light snacks without leaving the room." },
  ];
  const faq = room
    ? [
        {
          q: he ? "מתי ההזמנה מאושרת?" : "When is my booking confirmed?",
          a: he
            ? `אחרי שליחת הבקשה ניצור קשר להשלמת התשלום. ההזמנה מאושרת לאחר אימות התשלום, ועד אז המועד שמור עבורכם ${settings.requestHours} שעות.`
            : `After you send the request we contact you to complete payment. The booking is confirmed once payment is verified, and the time is held for you for ${settings.requestHours} hours.`,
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
      <LpTracker lp="room" />
      <LpMotion />
      <LpHeader lang={lang} c={c} ctaHref="#book" langHref={otherLangHref(lang, "meeting-room", sp)} siteLinks={false} />
      <main id="main">
        <section id="lp-hero" aria-labelledby="lp-h1" className="lp-hero tall lux">
          <div aria-hidden="true" className="lp-hero-bg">
            <Image className="lp-photo" src={photo} alt="" fill priority sizes="100vw" style={{ objectPosition: "center 35%" }} />
            <HeroVideo src={HERO_VIDEO === "vimeo" ? undefined : HERO_VIDEO} />
          </div>
          <div aria-hidden="true" className="lp-shade" />
          <div className="lp-hero-in" data-hero>
            <p className="lp-kicker">
              <i aria-hidden="true" />
              {c.kicker}
            </p>
            <h1 id="lp-h1">
              {c.h1.split(" ").map((w, i) => (
                <Fragment key={i}>
                  <span className="w" style={{ animationDelay: `${0.1 + i * 0.07}s` }}>
                    {w}
                  </span>{" "}
                </Fragment>
              ))}
            </h1>
            <p className="lp-sub">{sub}</p>
            <div className="lp-cta-row">
              <div className="lp-links">
                <a href="#book" className="lp-btn" data-cta="hero">
                  {c.ctaHero}
                  <span aria-hidden="true">{arrow}</span>
                </a>
                {waHref && (
                  <a href={waHref} className="lp-btn line" target="_blank" rel="noopener" data-cta="hero_whatsapp">
                    {c.waCta}
                  </a>
                )}
              </div>
              <dl className="lp-facts">
                {facts.map((f) => (
                  <div key={f.k}>
                    <dt>{f.v}</dt>
                    <dd>{f.k}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </section>

        <section aria-labelledby="how-h" className="lp-sec light">
          <div className="lp-wrap lp-booking">
            <div className="lp-col" data-rv>
              <h2 id="how-h">{c.howT}</h2>
              <ol className="lp-how">
                {[c.how1, c.how2, c.how3].map((x) => (
                  <li key={x}>{x.replace("{h}", String(settings.requestHours))}</li>
                ))}
              </ol>
            </div>
            {room ? (
              <LpBooking
                lang={lang}
                t={t}
                c={c}
                room={{ id: room.id, price: room.price, priceHalf: room.priceHalf, priceDay: room.priceDay, hours: room.hours }}
                packages={packages}
                cfg={{ cancelHours: settings.cancelHours, requestHours: settings.requestHours, taxMode: settings.taxMode, memberDiscount: settings.memberDiscount }}
                viewer={viewer ? { id: viewer.id, name: viewer.name, email: viewer.email, phone: viewer.phone, isMember: viewer.isMember } : null}
                initialSlots={initialSlots}
                nextPath={`/${lang}/lp/meeting-room`}
              />
            ) : (
              <div id="book" className="lp-book">
                <p className="lp-empty soft">{c.noRoom}</p>
              </div>
            )}
          </div>
        </section>

        {gallery.length > 0 && (
          <section aria-labelledby="g-h" className="lp-sec dark lp-room">
            <div className="lp-wrap lp-head" data-rv>
              <h2 id="g-h" style={{ maxWidth: 720 }}>
                {c.galT}
              </h2>
              <p className="lp-lead">{c.galSub}</p>
            </div>
            {/* With motion: a pinned stage that moves through the photos (LpMotion). Without: a strip to swipe, a mosaic on wide screens. */}
            <div data-story style={{ "--n": gallery.length } as React.CSSProperties}>
              <div className="lp-gal" role="group" aria-labelledby="g-h" tabIndex={0}>
                {gallery.map((g) => (
                  <figure key={g.src}>
                    <div className="ph">
                      <Image src={g.src} alt={g.alt} fill sizes="100vw" />
                    </div>
                    <figcaption aria-hidden="true">{g.title}</figcaption>
                  </figure>
                ))}
                <div className="lp-ticks" aria-hidden="true">
                  {gallery.map((g) => (
                    <span key={g.src}>
                      <i />
                    </span>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        <section aria-labelledby="inc-h" className="lp-sec light">
          <div className="lp-wrap lp-stack" style={{ gap: 32 }}>
            <div style={{ maxWidth: 720 }} data-rv>
              <p className="lp-eyebrow">
                <i aria-hidden="true" />
                {c.incK}
              </p>
              <h2 id="inc-h">{c.incT}</h2>
            </div>
            <ul className="lp-incs">
              {inc.map((x, i) => (
                <li key={x.h} data-rv style={{ transitionDelay: `${(i % 3) * 0.09}s` }}>
                  <span className="lp-ic" aria-hidden="true">
                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" style={{ strokeWidth: 1.8, strokeLinecap: "round", strokeLinejoin: "round" }}>
                      <path d={x.ic} />
                    </svg>
                  </span>
                  <b>{x.h}</b>
                  <span className="t">{x.p}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {plans.length > 0 && (
          <section aria-labelledby="price-h" className="lp-sec dark">
            <div className="lp-wrap lp-stack">
              <h2 id="price-h" data-rv>{c.priceT}</h2>
              <ul className="lp-plans">
                {plans.map((p, i) => (
                  <li key={p.id} data-rv style={{ transitionDelay: `${i * 0.12}s` }}>
                    <h3>{p.name}</h3>
                    <p className="amt">
                      <b>{p.price}</b> <span>{vatNote}</span>
                    </p>
                    <p className="times">
                      {p.times.map((x) => (
                        <span key={x}>{x}</span>
                      ))}
                    </p>
                    <a href="#book" className="lp-btn" data-pkg={p.id} data-cta={`price_${p.id}`} aria-label={`${c.priceCta}: ${p.name}`}>
                      {c.priceCta}
                      <span aria-hidden="true">{arrow}</span>
                    </a>
                  </li>
                ))}
              </ul>
              <p className="lp-strip" data-rv>
                <span>
                  <b>{c.memK}</b>{" "}
                  {he
                    ? `ב־${money(settings.memberPrice)} + מע״מ לחודש: ${discount}% הנחה על כל שריון, והזמנה גם לאותו היום לפי מקום פנוי.`
                    : `for ${money(settings.memberPrice)} + VAT a month: ${discount}% off every booking, and same-day booking when the room is free.`}
                </span>
              </p>
            </div>
          </section>
        )}

        <section aria-labelledby="faq-h" className="lp-sec white">
          <div className="lp-wrap lp-two" style={{ gap: "clamp(28px,5vw,72px)" }}>
            <div className="lp-col lp-faq" data-rv>
              <h2 id="faq-h" style={{ fontSize: "clamp(28px,3.2vw,44px)" }}>
                {c.faqT}
              </h2>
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
            <div className="lp-col lp-loc" data-rv>
              <h2>{c.locT}</h2>
              <p className="addr">{s.address}</p>
              <p className="hrs">
                {hours.map((x) => (
                  <span key={x.d}>
                    {x.d} <bdi dir="ltr">{x.v}</bdi>
                  </span>
                ))}
              </p>
              <div className="lp-links">
                <a className="lp-link light" href={`https://waze.com/ul?q=${q}&navigate=yes`} target="_blank" rel="noopener">
                  Waze
                </a>
                <a className="lp-link line" href={`https://www.google.com/maps/search/?api=1&query=${q}`} target="_blank" rel="noopener">
                  Google Maps
                </a>
                {phone && (
                  <a className="lp-link line" href={phone.href} data-cta="phone">
                    <bdi dir="ltr">{phone.label}</bdi>
                  </a>
                )}
                {waHref && (
                  <a className="lp-link wa" href={waHref} target="_blank" rel="noopener" data-cta="whatsapp">
                    WhatsApp
                  </a>
                )}
              </div>
              <a href="#book" className="lp-cta-big" data-cta="bottom">
                {c.ctaBottom}
                <span aria-hidden="true">{arrow}</span>
              </a>
            </div>
          </div>
        </section>
      </main>
      <LpFooter lang={lang} c={c} siteLinks={false} />
      {room && <LpStickyBar watch={["lp-hero", "book"]} href="#book" title={money(room.price)} sub={c.per3k} bold cta={c.ctaTop} />}
    </>
  );
}
