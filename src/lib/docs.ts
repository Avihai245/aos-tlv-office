import docs from "@/i18n/docs.json";
import type { Lang } from "@/i18n";
import { fixRanges } from "./format";
import type { Settings } from "./types";

export type DocKind = "privacy" | "terms" | "accessibility";
type Item = { hHe: string; hEn: string; pHe: string; pEn: string };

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
      pHe: "הזמנת חדר הישיבות נעשית בחבילות: 3 שעות או חצי יום של 5 שעות, עם שעת התחלה לבחירתכם בכל חצי שעה, או יום מלא (09:00–18:00), לפי הזמינות המוצגת באתר. בין פגישה לפגישה נשמרות 15 דקות להכנת החדר.",
      pEn: "The meeting room is booked in packages: 3 hours or a 5-hour half day, starting on any half hour you choose, or a full day (09:00–18:00), as shown on the site. 15 minutes are kept between meetings to prepare the room.",
    };
  } else {
    const set = kind === "privacy" ? docs.privacy : docs.a11y;
    items = contact ? set.with : set.without;
  }
  return items.map((x) => ({ h: fill(he ? x.hHe : x.hEn), p: fixRanges(fill(he ? x.pHe : x.pEn)) }));
}
