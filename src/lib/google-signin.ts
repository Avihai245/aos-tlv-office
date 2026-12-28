import { createClient } from "@/lib/supabase/client";

/** The OAuth client "AOS website" in the Google Cloud project "AOS Tel Aviv". A Client ID is public; the secret lives only in Supabase. */
const CLIENT_ID = process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID || "1052703127792-varicqag67dbf6d6o75jk2ind9uo07il.apps.googleusercontent.com";
const KEY = "aos_google";

type Pending = { state: string; nonce: string; next: string };

const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));

/**
 * Sends the visitor to Google and back to /auth/google on this site, rather than through Supabase's own callback: Google's
 * screen names the address it returns to, and that should be ours. Supabase gets the nonce itself and Google only its hash,
 * so a token seen elsewhere cannot be used to sign in.
 */
export async function startGoogle(next: string) {
  const pending: Pending = { state: random(), nonce: random(), next };
  const hashed = hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(pending.nonce))));
  sessionStorage.setItem(KEY, JSON.stringify(pending));
  const q = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: `${window.location.origin}/auth/google`,
    response_type: "id_token",
    scope: "openid email profile",
    state: pending.state,
    nonce: hashed,
  });
  window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${q}`);
}

/** Finishes the sign-in with what Google put after the # in the address. Returns the page to open next. */
export async function finishGoogle(hash: string): Promise<string> {
  const got = new URLSearchParams(hash.replace(/^#/, ""));
  let pending: Pending | null = null;
  try {
    pending = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as Pending | null;
    sessionStorage.removeItem(KEY);
  } catch {
    // Storage is blocked or damaged: handled as a sign-in that was not started here.
  }
  const failed = `/${pending?.next.startsWith("/en") ? "en" : "he"}/account?auth=failed`;
  if (!pending || got.get("state") !== pending.state) return failed;
  // Backing out of Google's screen is not a failure: return to where the visitor was.
  if (got.get("error") === "access_denied") return pending.next;
  const token = got.get("id_token");
  if (!token) return failed;
  const { error } = await createClient().auth.signInWithIdToken({ provider: "google", token, nonce: pending.nonce });
  return error ? failed : pending.next;
}
