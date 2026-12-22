import docs from "@/i18n/docs.json";
import type { Lang } from "@/i18n";
import { fixRanges } from "./format";
import { PIXEL_ON } from "./pixel";
import type { Settings } from "./types";

export type DocKind = "privacy" | "terms" | "accessibility";
type Item = { hHe: string; hEn: string; pHe: string; pEn: string };

/** Added to the privacy policy only while the Meta Pixel is configured (src/lib/pixel.ts). */
const META_ITEM: Item = {
  hHe: "עוגיות פרסום של Meta",
  hEn: "Meta advertising cookies",
  pHe: "רק אם אישרתם זאת בהודעת העוגיות, האתר טוען את הפיקסל של Meta (פייסבוק ואינסטגרם). Meta מקבלת את כתובת הדף, כתובת ה־IP, פרטי הדפדפן, מזהי עוגיות ופעולות כמו שליחת פנייה או בקשת הזמנה, כדי שנוכל למדוד את הפרסום ולהתאים אותו. איננו מעבירים ל־Meta דרך הפיקסל שם, טלפון או אימייל. המידע נשמר גם מחוץ לישראל, לפי מדיניות הפרטיות של Meta. אפשר לחזור בכם מהאישור בכל עת דרך \"הגדרות עוגיות\" בתחתית האתר.",
  pEn: "Only if you agree in the cookie prompt, the site loads the Meta Pixel (Facebook and Instagram). Meta receives the page address, IP address, browser details, cookie identifiers and actions such as sending an enquiry or a booking request, so we can measure and tailor our advertising. We do not pass your name, phone or email to Meta through the pixel. The information is also stored outside Israel, under Meta's privacy policy. You can withdraw your agreement at any time through \"Cookie settings\" at the bottom of the site.",
};

/** Policy texts from the design, with the business details and booking rules filled in from settings. */
export function docItems(kind: DocKind, lang: Lang, settings: Settings): { h: string; p: string }[] {
  const c = settings.content;
  const he = lang === "he";
  const contact = [c.email ? (he ? "אימייל: " : "Email: ") + c.email : "", c.phone ? (he ? "טלפון: " : "Phone: ") + c.phone : ""].filter(Boolean).join(" · ");
  const fill = (s: string) =>
    s
      .replaceAll("{address}", (he ? c.addressHe : c.addressEn) || (he ? "תל אביב" : "Tel Aviv"))
      .replaceAll("{biz}", "AOS")
      .replaceAll("{pcl}", contact)
      .replaceAll("{cl}", contact)
      .replaceAll("{co}", contact)
      .replaceAll("{holdMinutes}", String(settings.holdMinutes))
      .replaceAll("{requestHours}", String(settings.requestHours))
      .replaceAll("{cancelHours}", String(settings.cancelHours));

  let items: Item[];
  if (kind === "terms") {
    items = docs.terms.slice();
    items[0] = {
      hHe: "חבילות הזמנה",
      hEn: "Booking packages",
      pHe: "הזמנת חדר הישיבות נעשית בחבילות: 3 שעות (09–12, 12–15 או 15–18), חצי יום של 5 שעות (09–14 או 13–18) או יום מלא (09:00–18:00), לפי הזמינות המוצגת ביומן החדר.",
      pEn: "The meeting room is booked in packages: 3 hours (09–12, 12–15 or 15–18), a 5-hour half day (09–14 or 13–18) or a full day (09:00–18:00), as shown on the room calendar.",
    };
  } else {
    const set = kind === "privacy" ? docs.privacy : docs.a11y;
    items = contact ? set.with : set.without;
    if (kind === "privacy" && PIXEL_ON) items = [...items, META_ITEM];
  }
  return items.map((x) => ({ h: fill(he ? x.hHe : x.hEn), p: fixRanges(fill(he ? x.pHe : x.pEn)) }));
}
