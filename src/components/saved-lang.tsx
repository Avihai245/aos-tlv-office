"use client";

import { useEffect } from "react";
import type { Lang } from "@/i18n";

/**
 * The short addresses (/ and /lp) always lead to the Hebrew page, so that the CDN can answer them for everyone without waking the server.
 * A visitor who arrived through one of them and chose English on an earlier visit is taken to the English page from here.
 */
export function SavedLang({ lang }: { lang: Lang }) {
  useEffect(() => {
    if (lang !== "he" || !/(?:^|;\s*)aos_lang=en(?:;|$)/.test(document.cookie)) return;
    const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
    // Only a page that was itself opened through a redirect, not one reached later by a link inside the site.
    if (!nav?.redirectCount || new URL(nav.name).pathname !== window.location.pathname) return;
    window.location.replace(window.location.pathname.replace(/^\/he/, "/en") + window.location.search + window.location.hash);
  }, [lang]);
  return null;
}
