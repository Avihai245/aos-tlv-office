import Link from "next/link";
import type { Lang } from "@/i18n";

type Head = { skip: string; langBtn: string; langAria: string; ctaTop: string };
type Foot = { footAria: string; toSite: string; privacy: string; a11y: string; terms?: string };

/** Page header of a landing page: the logo (back to the site unless siteLinks is off), the language switch and the one action. */
export function LpHeader({ lang, c, ctaHref, langHref, siteLinks = true }: { lang: Lang; c: Head; ctaHref: string; langHref: string; siteLinks?: boolean }) {
  const other = lang === "he" ? "en" : "he";
  return (
    <>
      <a href={ctaHref} className="lp-skip">
        {c.skip}
      </a>
      <header className={siteLinks ? "lp-hdr" : "lp-hdr solo"}>
        <div className="lp-wrap">
          {siteLinks ? (
            <Link href={`/${lang}`} aria-label="AOS" className="lp-logo">
              AOS
            </Link>
          ) : (
            <span className="lp-logo">AOS</span>
          )}
          <div className="lp-hdr-act">
            <a href={langHref} className="lp-lang" hrefLang={other} lang={other} aria-label={`${c.langBtn} · ${c.langAria}`}>
              {c.langBtn}
            </a>
            <a href={ctaHref} className="lp-pill" data-cta="header">
              {c.ctaTop}
            </a>
          </div>
        </div>
      </header>
    </>
  );
}

export function LpFooter({ lang, c, siteLinks = true }: { lang: Lang; c: Foot; siteLinks?: boolean }) {
  return (
    <footer className="lp-ftr">
      <div className="lp-wrap">
        <span className="lp-ftr-logo">AOS</span>
        <nav aria-label={c.footAria}>
          {siteLinks && <Link href={`/${lang}`}>{c.toSite}</Link>}
          {c.terms && <Link href={`/${lang}/terms`}>{c.terms}</Link>}
          <Link href={`/${lang}/privacy`}>{c.privacy}</Link>
          <Link href={`/${lang}/accessibility`}>{c.a11y}</Link>
        </nav>
      </div>
    </footer>
  );
}

/** The same page in the other language, keeping the campaign tags and any selection in the address. */
export function otherLangHref(lang: Lang, slug: string, sp: Record<string, string | string[] | undefined>) {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) for (const x of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, x);
  const s = q.toString();
  return `/${lang === "he" ? "en" : "he"}/lp/${slug}${s ? `?${s}` : ""}`;
}
