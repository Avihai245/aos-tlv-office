"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { tr, type Lang } from "@/i18n";
import { OPEN_CONSENT, PIXEL_ON, readConsent, saveConsent, type Consent } from "@/lib/pixel";

const KEY = "aos_cookie_notice";

/**
 * With a Meta Pixel configured this is a real choice: advertising cookies load only after "agree", and "refuse" is equally prominent.
 * Without one it is a notice about the cookies the site itself sets (sign-in, language, accessibility).
 */
export function CookieNotice({ lang }: { lang: Lang }) {
  return PIXEL_ON ? <ConsentPrompt lang={lang} /> : <EssentialNotice lang={lang} />;
}

function ConsentPrompt({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!readConsent()) setOpen(true);
    const show = () => setOpen(true);
    window.addEventListener(OPEN_CONSENT, show);
    return () => window.removeEventListener(OPEN_CONSENT, show);
  }, []);

  if (!open) return null;

  const choose = (v: Consent) => () => {
    saveConsent(v);
    setOpen(false);
  };

  return (
    <section className="cookie-note ask" role="region" aria-label={tr(lang, "בחירת עוגיות", "Cookie choice")}>
      <p>
        {tr(lang, "באישורכם נשתמש בעוגיות של Meta כדי למדוד ולהתאים את הפרסום שלנו.", "With your permission we use Meta cookies to measure and tailor our advertising.")}{" "}
        <Link href={`/${lang}/privacy`}>{tr(lang, "מדיניות פרטיות", "Privacy policy")}</Link>
      </p>
      <div className="acts">
        <button type="button" onClick={choose("denied")}>
          {tr(lang, "לא מאשר/ת", "Refuse")}
        </button>
        <button type="button" onClick={choose("granted")}>
          {tr(lang, "מאשר/ת", "Agree")}
        </button>
      </div>
    </section>
  );
}

function EssentialNotice({ lang }: { lang: Lang }) {
  const [open, setOpen] = useState(false);

  // Shown after the page has loaded, so it never competes with the first paint.
  useEffect(() => {
    try {
      if (!localStorage.getItem(KEY)) setOpen(true);
    } catch {
      setOpen(true);
    }
  }, []);

  if (!open) return null;

  const close = () => {
    try {
      localStorage.setItem(KEY, "1");
    } catch {
      // Private mode: the notice simply comes back on the next visit.
    }
    setOpen(false);
  };

  return (
    <section className="cookie-note" role="region" aria-label={tr(lang, "הודעת עוגיות", "Cookie notice")}>
      <p>
        {tr(lang, "האתר משתמש בעוגיות הכרחיות בלבד, ללא פרסום או מעקב.", "This site uses only essential cookies, with no advertising or tracking.")}{" "}
        <Link href={`/${lang}/privacy`}>{tr(lang, "מדיניות פרטיות", "Privacy policy")}</Link>
      </p>
      <button type="button" onClick={close}>
        {tr(lang, "הבנתי", "Got it")}
      </button>
    </section>
  );
}
