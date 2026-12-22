"use client";

import { tr, type Lang } from "@/i18n";
import { OPEN_CONSENT, PIXEL_ON } from "@/lib/pixel";

/** Footer button that reopens the cookie prompt. Shown only when there is something to choose. */
export function CookieSettings({ lang }: { lang: Lang }) {
  if (!PIXEL_ON) return null;
  return (
    <button type="button" className="cookie-set" onClick={() => window.dispatchEvent(new Event(OPEN_CONSENT))}>
      {tr(lang, "הגדרות עוגיות", "Cookie settings")}
    </button>
  );
}
