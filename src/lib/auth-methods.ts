export type AuthMethods = { google: boolean; code: boolean };

const base = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const headers = { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! };
const ask = async (path: string) => {
  const r = await fetch(`${base}${path}`, { headers, signal: AbortSignal.timeout(2500) });
  return r.ok ? r.json() : null;
};

/** Google refuses to sign people in inside the browsers built into other apps, so the button would only lead to an error page there. */
const inAppBrowser = () => /FBAN|FBAV|FB_IAB|Instagram|Line\/|TikTok|musical_ly|; wv\)/i.test(navigator.userAgent);

let known: Promise<AuthMethods> | null = null;

/**
 * Which ways to sign in work right now, besides a password. Google shows up by itself once it is switched on in Supabase, and the emailed code once
 * sending email is (see supabase/README.md), so a visitor is never offered a button that fails.
 */
export function authMethods(): Promise<AuthMethods> {
  known ??= Promise.all([ask("/auth/v1/settings").catch(() => null), ask("/functions/v1/login-code").catch(() => null)]).then(([s, c]) => {
    if (!s || !c) known = null; // could not ask: try again the next time a panel opens
    return { google: s?.external?.google === true && !inAppBrowser(), code: c?.ready === true };
  });
  return known;
}

/** Asks for a sign-in code by email. `length` is the number of digits, or 0 when a code was sent less than a minute ago. */
export async function sendLoginCode(email: string, lang: string): Promise<{ length: number } | { err: string }> {
  const r = await fetch(`${base}/functions/v1/login-code`, { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ email, lang }) });
  const out = (await r.json().catch(() => ({}))) as { sent?: boolean; length?: number; err?: string };
  if (out.sent) return { length: out.length ?? 0 };
  if (out.err === "wait") return { length: 0 };
  return { err: out.err ?? "gen" };
}
