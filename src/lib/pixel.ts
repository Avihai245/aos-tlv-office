/**
 * Meta (Facebook) Pixel. Off unless NEXT_PUBLIC_META_PIXEL_ID is set, and even then nothing is loaded from Meta until the visitor
 * agrees in the cookie prompt (src/components/cookie-notice.tsx).
 */
const RAW_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID ?? "";
export const PIXEL_ID = /^\d{6,20}$/.test(RAW_ID.trim()) ? RAW_ID.trim() : "";
export const PIXEL_ON = PIXEL_ID !== "";

const CONSENT_KEY = "aos_ads_consent";
/** Dispatched on window to show the cookie prompt again, so a visitor can change their mind. */
export const OPEN_CONSENT = "aos:cookie-settings";

export type Consent = "granted" | "denied";

type Fbq = ((...args: unknown[]) => void) & { callMethod?: (...a: unknown[]) => void; queue: unknown[]; push: unknown; loaded: boolean; version: string; disablePushState?: boolean };
type PixelWindow = Window & { fbq?: Fbq; _fbq?: Fbq };

let consent: Consent | null = null;

export function readConsent(): Consent | null {
  if (consent) return consent;
  try {
    const v = localStorage.getItem(CONSENT_KEY);
    if (v === "granted" || v === "denied") consent = v;
  } catch {
    // Storage blocked: ask again on the next page load.
  }
  return consent;
}

export function saveConsent(v: Consent) {
  consent = v;
  try {
    localStorage.setItem(CONSENT_KEY, v);
  } catch {
    // Kept in memory for this page load only.
  }
  if (v === "granted") {
    (window as PixelWindow).fbq?.("consent", "grant");
    pageView();
    return;
  }
  // Refusing after agreeing: stop sending and remove the pixel's own cookies.
  (window as PixelWindow).fbq?.("consent", "revoke");
  const parts = window.location.hostname.split(".");
  for (const name of ["_fbp", "_fbc"]) {
    document.cookie = `${name}=; Max-Age=0; path=/`;
    for (let i = 0; i < parts.length - 1; i++) document.cookie = `${name}=; Max-Age=0; path=/; domain=.${parts.slice(i).join(".")}`;
  }
}

/** Account and booking pages carry private details in their address, and every pixel event sends the address. */
const isPrivate = (path: string) => /^\/(?:he|en)\/(?:account|booking)(?:\/|$)/.test(path);

function fbq(): Fbq | null {
  if (!PIXEL_ON || typeof window === "undefined" || readConsent() !== "granted" || isPrivate(window.location.pathname)) return null;
  const w = window as PixelWindow;
  if (!w.fbq) {
    const q = function (...args: unknown[]) {
      if (q.callMethod) q.callMethod(...args);
      else q.queue.push(args);
    } as Fbq;
    q.push = q;
    q.loaded = true;
    q.version = "2.0";
    q.queue = [];
    // Page views are sent by hand (pageView) so the private pages stay out.
    q.disablePushState = true;
    w.fbq = q;
    w._fbq = q;
    const s = document.createElement("script");
    s.async = true;
    s.src = "https://connect.facebook.net/en_US/fbevents.js";
    document.head.appendChild(s);
    // No automatic collection of button texts and page metadata: only the events listed below.
    q("set", "autoConfig", false, PIXEL_ID);
    q("init", PIXEL_ID);
  }
  return w.fbq;
}

let lastPath = "";
export function pageView() {
  const send = fbq();
  if (!send || lastPath === window.location.pathname) return;
  lastPath = window.location.pathname;
  send("track", "PageView");
}

type Params = Record<string, unknown>;
const isOffice = (p: Params) => p.lp === "offices" || p.form === "office" || p.interest === "office";

/** Site events (src/lib/track.ts) that matter for ads, as Meta standard events. No name, phone or email is ever passed. */
export function pixelEvent(event: string, p: Params) {
  const send = fbq();
  if (!send) return;
  const content_category = isOffice(p) ? "offices" : "meeting_room";
  const money = Number(p.value) > 0 ? { value: Number(p.value), currency: "ILS" } : {};
  if (event === "generate_lead") send("track", "Lead", { content_category });
  else if (event === "booking_request_submit") send("track", "Schedule", { content_category: "meeting_room", ...money });
  else if (event === "begin_checkout") send("track", "InitiateCheckout", { content_category: "meeting_room", ...money });
  else if (event === "lp_view") send("track", "ViewContent", { content_category });
  else if (event === "membership_request") send("track", "SubmitApplication", { content_category: "membership" });
}
