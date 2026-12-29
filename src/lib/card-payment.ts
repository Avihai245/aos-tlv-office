import { useEffect, useState } from "react";
import type { Lang } from "@/i18n";
import { createClient } from "@/lib/supabase/client";
import { bookingPath } from "@/lib/urls";
import { hasSession } from "@/lib/viewer-client";

const url = `${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/cardcom`;
const headers = { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! };

/** Says who is asking when someone is signed in: an administrator can make a trial payment before it is on for customers. */
async function ask() {
  const token = hasSession() ? (await createClient().auth.getSession()).data.session?.access_token : null;
  return fetch(url, { headers: token ? { ...headers, Authorization: `Bearer ${token}` } : headers, signal: AbortSignal.timeout(4000) });
}

let known: Promise<boolean> | null = null;

/** Whether customers can pay by card on the site right now. If it cannot be asked the answer is no, and a booking request is sent as before. */
export function cardPaymentOn(): Promise<boolean> {
  known ??= ask()
    .then(async (r) => (await r.json()).ready === true)
    .catch(() => {
      known = null;
      return false;
    });
  return known;
}

/** cardPaymentOn() for a component; null until it is known. */
export function useCardPayment() {
  const [on, setOn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void cardPaymentOn().then((v) => live && setOn(v));
    return () => {
      live = false;
    };
  }, []);
  return on;
}

type Answer = { url?: string; ref?: string; state?: "paid" | "problem" | "open"; err?: string };

async function call(body: Record<string, string>): Promise<Answer> {
  const { data } = await createClient().auth.getSession();
  if (!data.session) return { err: "auth" };
  try {
    const r = await fetch(url, { method: "POST", headers: { ...headers, Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return (await r.json()) as Answer;
  } catch {
    return { err: "gen" };
  }
}

/** Sends the customer to the payment page. Returns an error code only when that did not work. */
export async function payByCard(booking: string, lang: Lang): Promise<string | null> {
  const a = await call({ action: "start", booking, lang });
  if (!a.ref || !(a.url || a.state === "paid")) return a.err ?? "gen";
  const own = bookingPath(lang, a.ref);
  // Going back from the payment page can bring this page back as it was left; the booking's own page is where paying can be tried again.
  window.addEventListener("pageshow", (e) => e.persisted && window.location.replace(`${own}?pay=back`), { once: true });
  window.location.assign(a.url ?? own);
  return null;
}

/** Asks whether the booking has been paid, without waiting for the payment company to tell the site. */
export const checkCardPayment = async (booking: string) => (await call({ action: "check", booking })).state ?? "open";
