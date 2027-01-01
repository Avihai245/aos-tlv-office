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

async function call<T extends { err?: string } = Answer>(body: Record<string, string | boolean>): Promise<T | { err: string }> {
  const { data } = await createClient().auth.getSession();
  if (!data.session) return { err: "auth" };
  try {
    const r = await fetch(url, { method: "POST", headers: { ...headers, Authorization: `Bearer ${data.session.access_token}`, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    return (await r.json()) as T;
  } catch {
    return { err: "gen" };
  }
}

/** Sends the customer to the payment page. Returns an error code only when that did not work. */
export async function payByCard(booking: string, lang: Lang): Promise<string | null> {
  const a: Answer = await call({ action: "start", booking, lang });
  if (!a.ref || !(a.url || a.state === "paid")) return a.err ?? "gen";
  const own = bookingPath(lang, a.ref);
  // Going back from the payment page can bring this page back as it was left; the booking's own page is where paying can be tried again.
  window.addEventListener("pageshow", (e) => e.persisted && window.location.replace(`${own}?pay=back`), { once: true });
  window.location.assign(a.url ?? own);
  return null;
}

/** Asks whether the booking has been paid, without waiting for the payment company to tell the site. */
export const checkCardPayment = async (booking: string, lang: Lang) => ((await call({ action: "check", booking, lang })) as Answer).state ?? "open";

/** Opens the invoice of a payment in a new tab. Returns false when it could not be opened. */
export async function openInvoice(payment: string): Promise<boolean> {
  // Opened before asking for the address: phones block a tab that opens later than the press.
  const tab = window.open("", "_blank");
  const a: Answer = await call({ action: "invoice", payment });
  if (!a.url) {
    tab?.close();
    return false;
  }
  if (tab) {
    tab.opener = null;
    tab.location.replace(a.url);
  } else window.location.assign(a.url);
  return true;
}

export type CardCharge = {
  deal: string;
  payment: string;
  amount: number;
  tran: string;
  at: string;
  /** Charged, but not what confirmed the booking: paid twice, or the time was gone. */
  extra: boolean;
  doc_number: number | null;
  refund_payment: string | null;
  refund_doc: number | null;
  /** Someone marked a refund for this booking by hand. */
  by_hand: boolean;
  refund: { id: string; state: "sent" | "done" | "failed" | "unknown"; error: string; at: string } | null;
};

/** Back office: the card payments of a booking, and whether they can be refunded from the site. */
export const cardCharges = (booking: string) => call<{ charges?: CardCharge[]; refunds?: boolean; err?: string }>({ action: "charges", booking });
export const refundCharge = (deal: string, cancel: boolean) => call<{ state?: "done" | "failed" | "unknown"; error?: string; err?: string }>({ action: "refund", deal, cancel });
export const resolveRefund = (refund: string, done: boolean) => call<{ state?: string; err?: string }>({ action: "resolve", refund, done });
