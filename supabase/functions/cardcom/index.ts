// Card payment for a meeting-room booking, on Cardcom's hosted page (API v11, LowProfile). Card details never pass through the site.
//   GET                                     -> { ready }        whether card payment is on, so the site offers it only when it works.
//                                                            While it is off, a signed-in administrator still gets true and can make a 5 ILS trial payment
//   POST { action: "start", booking, lang } -> { url } | { state: "paid" } | { err }   opens a payment page for the signed-in customer's booking
//   POST { action: "check", booking, lang } -> { state: "paid" | "problem" | "open" }  asks Cardcom, when the customer comes back
//   POST { action: "invoice", payment }     -> { url }          the document Cardcom issued for a payment, for the person who paid
//   POST { action: "charges", booking }     -> { charges, refunds }   administrators: a booking's card payments, and whether refunding from here is set up
//   POST { action: "refund", deal, cancel } -> { state: "done" | "failed" | "unknown", error? } | { err }   administrators: refunds one payment in full
//   POST { action: "resolve", refund, done } -> { state } | { err }   administrators: settles a refund that got no answer, after looking in Cardcom
//   POST ?paid=<payment id>                 the database, with its notify_secret: the office recorded a payment by hand, so the customer gets their confirmation
//   any method, ?deal=<id>                  Cardcom's webhook. Anything but 200 makes Cardcom call again (7 times over about a day).
// Neither the webhook nor the return to the site is trusted: a booking is confirmed only by what GetLpResult says.
// Deploy with JWT verification off (Cardcom has no token); customers are checked here.
// Secrets: CARDCOM_TERMINAL, CARDCOM_API_NAME, and optionally CARDCOM_DOCUMENT (e.g. TaxInvoiceAndReceipt) to have Cardcom issue the invoice.
// Refunds need CARDCOM_API_PASSWORD too; without it everything else works and the back office says refunds are not set up.
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { createClient } from "npm:@supabase/supabase-js@2";
import { confirmation, type Invoice, type Lang } from "./confirmation.ts";

const env = (k: string) => Deno.env.get(k) ?? "";
const SITE = env("SITE_URL") || "https://aostlv.com";
const API = env("CARDCOM_API") || "https://secure.cardcom.solutions/api/v11";
const TERMINAL = Number(env("CARDCOM_TERMINAL"));
const API_NAME = env("CARDCOM_API_NAME");
const API_PASSWORD = env("CARDCOM_API_PASSWORD");
const DOCUMENT = env("CARDCOM_DOCUMENT");
/** CancelDoc speaks in numbers, everything else in names: the documents a payment can have, and the credit document each one gets. */
const DOC_CODE: Record<string, number> = { TaxInvoiceAndReceipt: 1, Receipt: 3, TaxInvoice: 305, ReceiptForTaxInvoice: 400, DonationReceipt: 405 };
const FROM = "AOS <office@aostlv.com>";
const OFFICE = "office@sabatiers.com";
/** GetLpResult: nobody has finished paying on this page yet. */
const PENDING = [5117, 5118, 5119];
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
async function rpc(name: string, args: Record<string, unknown> = {}) {
  const { data, error } = await db.rpc(name, args);
  if (error) throw new Error(`${name}: ${error.message}`);
  return data;
}

const post = (path: string, body: Record<string, unknown>, ms = 20_000) =>
  fetch(`${API}/${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ApiName: API_NAME, ...body }), signal: AbortSignal.timeout(ms) });

async function cardcom(path: string, body: Record<string, unknown>) {
  const r = await post(`LowProfile/${path}`, { TerminalNumber: TERMINAL, ...body });
  if (!r.ok) throw new Error(`cardcom ${path}: http ${r.status}`);
  return await r.json();
}

const https = (v: unknown) => (typeof v === "string" && v.startsWith("https://") ? v : null);

type Result = {
  DocumentInfo?: { ResponseCode?: number; Description?: string; DocumentType?: string; DocumentNumber?: number; DocumentUrl?: string } | null;
  TranzactionInfo?: { DocumentUrl?: string } | null;
};

/** Keeps the document that came with a payment's result. True when there is one, so the customer's account shows it. */
async function keepDocument(deal: string, r: Result): Promise<boolean> {
  const doc = r.DocumentInfo;
  const url = https(doc?.DocumentUrl) ?? https(r.TranzactionInfo?.DocumentUrl);
  if (doc?.ResponseCode === 0 && (doc.DocumentNumber ?? 0) > 0) {
    await rpc("card_doc_set", { p_deal: deal, p_type: String(doc.DocumentType), p_number: doc.DocumentNumber, p_url: url });
    return true;
  }
  if (DOCUMENT) console.error("no document", deal, doc?.ResponseCode, doc?.Description);
  return false;
}

/** Closes a payment page that was opened before, so it cannot be paid next to a new one. If it fails we go on: a second payment is still caught and marked for a refund. */
async function revoke(deal: string) {
  const d = await rpc("card_deal", { p_deal: deal });
  if (!d?.low_profile_id || d.state !== "open") return;
  const q = new URLSearchParams({ terminalnumber: String(TERMINAL), username: API_NAME, LPDCode: d.low_profile_id });
  try {
    const r = await fetch(`${new URL(API).origin}/Interface/RevokeLowProfileDeal.aspx?${q}`, { signal: AbortSignal.timeout(8_000) });
    // The answer's format is not documented, so it is only logged.
    console.log("revoke", deal, r.status, (await r.text()).slice(0, 200));
  } catch (e) {
    console.error("revoke", deal, (e as Error).name);
  }
}

type Booking = { ref: string; name: string; email: string; phone: string; company: string; amount: number; date: string; start: string; end: string };
type State = "paid" | "problem" | "open" | "pending";

/** Asks Cardcom how a payment page ended and records it. `lang` is the customer's, for their email. "pending": nobody has finished paying; "open": it ended without a charge. */
async function settle(deal: string, lang: Lang): Promise<State> {
  const d = await rpc("card_deal", { p_deal: deal });
  if (!d?.low_profile_id) return "open";
  if (d.state !== "open") return d.state;
  const r = await cardcom("GetLpResult", { LowProfileId: d.low_profile_id });
  const t = r.TranzactionInfo;
  if (r.ResponseCode !== 0 || !t || t.ResponseCode !== 0) {
    if (PENDING.includes(r.ResponseCode) && !r.PendingReason) return "pending";
    console.log("not charged", deal, r.ResponseCode, r.PendingReason?.ResponseCode ?? t?.ResponseCode ?? "");
    return "open";
  }
  // Cardcom says something was charged. It must be this deal, in shekels; anything else is a fault to look into, not a payment to accept.
  if (String(r.ReturnValue).toLowerCase() !== deal.toLowerCase() || r.Operation !== "ChargeOnly" || Number(t.CoinId) !== 1 || t.IsRefund === true || !t.TranzactionId) {
    throw new Error(`result does not match deal ${deal}, transaction ${t.TranzactionId}`);
  }
  // Before the payment is recorded, so the office's email has the number. Without it the payment still counts.
  await rpc("card_phone_set", { p_deal: deal, p_phone: String(r.UIValues?.CardOwnerPhone || t.CardOwnerPhone || "") }).catch((e) => console.error("phone", deal, String(e)));
  const out = await rpc("card_deal_settle", { p_deal: deal, p_tran: String(t.TranzactionId), p_amount: t.Amount });
  if (out.err) throw new Error(`settle ${deal}: ${out.err}`);
  const kept = await keepDocument(deal, r).catch((e) => (console.error("document", deal, String(e)), false));
  // A failed email must not undo a recorded payment.
  if (out.first) await notify(out.state, out.booking, String(t.TranzactionId), lang, kept ? "ready" : DOCUMENT ? "later" : "none").catch((e) => console.error("mail", String(e)));
  return out.state;
}

async function start(booking: string, user: string, lang: Lang) {
  // A page opened before may have been paid already, for example in another tab: ask before opening one more, so nobody pays twice.
  const known = await rpc("card_booking", { p_booking: booking, p_user: user });
  if (!known) return json({ err: "nf" }, 404);
  // Asked again after closing the page, in case the payment went through in between.
  for (const id of known.open) {
    if ((await settle(id, lang)) === "paid") return json({ state: "paid", ref: known.ref });
    await revoke(id);
    if ((await settle(id, lang)) === "paid") return json({ state: "paid", ref: known.ref });
  }
  if (known.pay === "paid") return json({ state: "paid", ref: known.ref });

  const d = await rpc("card_deal_open", { p_booking: booking, p_user: user });
  if (d.err) return json({ err: d.err }, 409);
  const he = lang === "he";
  const back = (how: string) => `${SITE}/${lang}/booking/${d.ref}?pay=${how}`;
  const item = `${he ? "חדר ישיבות" : "Meeting room"} ${d.date} ${d.start}-${d.end}`;
  const r = await cardcom("Create", {
    Operation: "ChargeOnly",
    ReturnValue: d.deal,
    Amount: d.amount,
    ISOCoinId: 1,
    Language: lang,
    ProductName: item.slice(0, 50),
    SuccessRedirectUrl: back("done"),
    FailedRedirectUrl: back("failed"),
    CancelRedirectUrl: back("back"),
    WebHookUrl: `${env("SUPABASE_URL")}/functions/v1/cardcom?deal=${d.deal}&lang=${lang}`,
    // The site does not hold customers up for a phone number: it is asked for here, with the card, and kept when the payment is recorded.
    UIDefinition: { CardOwnerNameValue: d.name, CardOwnerPhoneValue: d.phone, CardOwnerEmailValue: d.email, IsCardOwnerPhoneRequired: true },
    ...(DOCUMENT && {
      Document: {
        DocumentTypeToCreate: DOCUMENT,
        Name: d.company || d.name || d.email,
        Email: d.email,
        ...(d.phone && { Mobile: d.phone }),
        IsSendByEmail: true,
        Language: lang,
        ExternalId: d.deal,
        Comments: d.ref,
        Products: [{ Description: item, Quantity: 1, UnitCost: d.amount, TotalLineCost: d.amount }],
      },
    }),
  });
  if (r.ResponseCode !== 0 || !r.LowProfileId || !r.Url) {
    console.error("create", r.ResponseCode, r.Description);
    return json({ err: "gen" }, 502);
  }
  await rpc("card_deal_link", { p_deal: d.deal, p_low_profile: r.LowProfileId });
  return json({ url: r.Url, ref: d.ref });
}

type Charge = { deal: string; doc_number: number | null };

/** A booking's card payments. A payment whose document was not ready when it was recorded is asked about again. */
async function charges(booking: string, user: string): Promise<Charge[] | null> {
  const list = (await rpc("card_charges", { p_booking: booking, p_user: user })) as Charge[] | null;
  const missing = DOCUMENT ? (list ?? []).filter((c) => !c.doc_number) : [];
  if (!missing.length) return list;
  for (const c of missing) await refreshDocument(c.deal).catch((e) => console.error("document", c.deal, String(e)));
  return await rpc("card_charges", { p_booking: booking, p_user: user });
}

async function refreshDocument(deal: string) {
  const d = await rpc("card_deal", { p_deal: deal });
  if (d?.low_profile_id) await keepDocument(deal, await cardcom("GetLpResult", { LowProfileId: d.low_profile_id }));
}

/** Refunds a payment in full. With an invoice, CancelDoc refunds the card and issues the credit document together; without one only the card is refunded. */
async function refund(deal: string, user: string, cancel: boolean) {
  if (!API_PASSWORD) return json({ err: "norefund" }, 503);
  if (!(await rpc("card_payment_admin", { p_user: user }))) return json({ err: "auth" }, 403);
  // A payment may have an invoice we have not heard about; refunding the card alone would leave it standing. If this cannot be asked, nothing is refunded.
  await refreshDocument(deal);
  const o = await rpc("card_refund_open", { p_deal: deal, p_user: user, p_cancel: cancel });
  if (o.err) return json({ err: o.err }, 409);
  const code = o.doc_number ? DOC_CODE[o.doc_type] : 0;
  let state: "done" | "failed" | "unknown" = "unknown";
  let error = "";
  let doc: number | null = null;
  if (code === undefined) {
    state = "failed";
    error = `document type ${o.doc_type}`;
  } else {
    try {
      const r = code
        ? await post("Documents/CancelDoc", { ApiPassword: API_PASSWORD, DocumentNumber: o.doc_number, DocumentType: code }, 60_000)
        : await post("Transactions/RefundByTransactionId", { ApiPassword: API_PASSWORD, TransactionId: Number(o.tran) }, 60_000);
      const a = await r.json().catch(() => null);
      // Only a clear answer counts. Anything else may have gone through, and must be looked up in Cardcom before trying again.
      if (r.ok && a?.ResponseCode === 0) {
        state = "done";
        doc = code && a.NewDocumentNumber > 0 ? a.NewDocumentNumber : null;
      } else if (a && typeof a.ResponseCode === "number" && a.ResponseCode !== 0 && r.status < 500) state = "failed";
      error = state === "done" ? "" : a ? `${a.ResponseCode ?? r.status} ${a.Description ?? ""}`.trim() : `http ${r.status}`;
    } catch (e) {
      error = (e as Error).name;
    }
  }
  if (state !== "done") console.error("refund", deal, state, error);
  const out = await rpc("card_refund_close", { p_refund: o.refund, p_state: state, p_error: error, p_doc_type: doc ? `${o.doc_type}Refund` : null, p_doc_number: doc });
  if (state === "done") await notifyRefund(out.booking).catch((e) => console.error("mail", String(e)));
  return json({ state, error });
}

/** The address of a payment's document. Asked for each time, because how long an address works is not documented. */
async function invoice(payment: string, user: string) {
  const d = await rpc("card_doc", { p_payment: payment, p_user: user });
  if (!d) return json({ err: "nf" }, 404);
  let url: string | null = null;
  try {
    if (!d.refund) {
      const r = await cardcom("GetLpResult", { LowProfileId: d.low_profile_id });
      url = https(r.DocumentInfo?.DocumentUrl) ?? https(r.TranzactionInfo?.DocumentUrl);
    }
    if (!url && API_PASSWORD) url = https((await (await post("Documents/CreateDocumentUrl", { ApiPassword: API_PASSWORD, DocumentType: d.type, DocumentNumber: d.number })).json()).DocUrl);
  } catch (e) {
    console.error("invoice", payment, String(e));
  }
  url ??= https(d.url);
  return url ? json({ url }) : json({ err: "gen" }, 502);
}

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function mailer(b: Booking) {
  const ses = await rpc("ses_config");
  if (!ses?.ses_access_key_id) return null;
  const aws = new AwsClient({ accessKeyId: ses.ses_access_key_id, secretAccessKey: ses.ses_secret_access_key, region: ses.ses_region, service: "ses", retries: 2 });
  const post = async (to: string, subject: string, html: string, plain: string) => {
    const utf8 = (Data: string) => ({ Data, Charset: "UTF-8" });
    const r = await aws.fetch(`${env("SES_ENDPOINT") || `https://email.${ses.ses_region}.amazonaws.com`}/v2/email/outbound-emails`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ FromEmailAddress: FROM, Destination: { ToAddresses: [to] }, Content: { Simple: { Subject: utf8(subject), Body: { Html: utf8(html), Text: utf8(plain) } } } }),
    });
    if (!r.ok) console.error("ses", r.status, await r.text());
  };
  const send = async (to: string, title: string, rows: [string, string][], note: string, link: [string, string]) => {
    const all = rows.filter(([, v]) => v);
    const cells = all.map(([k, v]) => `<tr><td style="padding:10px 0;border-bottom:1px solid #ece5da;color:#6b645a;width:110px;vertical-align:top">${k}</td><td style="padding:10px 0;border-bottom:1px solid #ece5da;color:#14120f;font-weight:600"><span dir="auto">${esc(v)}</span></td></tr>`).join("");
    const html = `<!doctype html><html lang="he" dir="rtl"><body style="margin:0;background:#f6f1ea;font-family:Arial,sans-serif;font-size:16px;line-height:1.5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:14px;overflow:hidden;text-align:right">
<tr><td style="background:#14120f;color:#fff;padding:20px 24px;font-family:Georgia,serif;font-size:24px;letter-spacing:5px;text-align:center">AOS</td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 12px;font-size:21px;color:#14120f">${title}</h1>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${cells}</table>
<p style="margin:16px 0 0;color:#6b645a;font-size:14px">${note}</p>
<p style="margin:24px 0 0"><a href="${link[1]}" style="display:inline-block;background:#c9a565;color:#14120f;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">${link[0]}</a></p></td></tr>
</table></td></tr></table></body></html>`;
    const plain = [title, "", ...all.map(([k, v]) => `${k}: ${v}`), "", note, "", link[1]].join("\n");
    await post(to, `${title}: ${b.date} ${b.start}`, html, plain);
  };
  return { post, send };
}

const details = (b: Booking): [string, string][] => [["תאריך", b.date], ["שעות", `${b.start} עד ${b.end}`], ["סכום", `${b.amount} ₪`], ["מספר הזמנה", b.ref]];

/** Tells the customer that their payment was refunded. */
async function notifyRefund(b: Booking & { cancelled: boolean }) {
  const mail = await mailer(b);
  const note = `זיכינו את כרטיס האשראי שבו שילמתם. הזיכוי יופיע בפירוט הכרטיס לפי מועדי חברת האשראי.${b.cancelled ? " ההזמנה בוטלה." : ""}`;
  if (mail && b.email) await mail.send(b.email, "הזיכוי שלכם בוצע", details(b), note, ["לצפייה בהזמנה", `${SITE}/he/booking/${b.ref}`]);
}

/** Tells the office about a paid booking, or about a charge to refund, and sends the customer a confirmation. */
async function notify(state: State, b: Booking, tran: string, lang: Lang, invoice: Invoice) {
  const mail = await mailer(b);
  if (!mail) return;
  const when = details(b);
  const who: [string, string][] = [["שם", b.name], ["טלפון", b.phone], ["אימייל", b.email], ["חברה", b.company], ["עסקה בקארדקום", tran]];
  const admin: [string, string] = ["פתיחה במערכת הניהול", `${SITE}/admin/bookings`];
  if (state === "problem") {
    await mail.send(OFFICE, "תשלום שצריך לזכות", [...when, ...who], `הלקוח חויב, אבל אי אפשר היה לאשר את ההזמנה: המועד כבר לא פנוי, ההזמנה בוטלה או ששולמה פעמיים. יש לזכות את העסקה במלואה${DOCUMENT ? ", כולל חשבונית זיכוי" : ""}: בכפתור הזיכוי שבפרטי ההזמנה, או בקארדקום.`, admin);
    return;
  }
  // The customer first and each on its own, so one that fails does not stop the other.
  if (b.email) await confirm(mail.post, b, { lang, invoice, account: true }).catch((e) => console.error("mail", String(e)));
  await mail.send(OFFICE, "הזמנה חדשה ששולמה", [...when, ...who], "ההזמנה שולמה ואושרה. לא נדרשת פעולה.", admin);
}

async function confirm(post: (to: string, subject: string, html: string, plain: string) => Promise<void>, b: Booking, o: { lang: Lang; invoice: Invoice; account: boolean }) {
  const { data } = await db.from("settings").select("content").eq("id", 1).maybeSingle();
  const address = String((o.lang === "he" ? data?.content?.addressHe : data?.content?.addressEn) ?? "");
  const m = confirmation({ ...b, amount: Number(b.amount) }, { ...o, address, site: SITE });
  await post(b.email, m.subject, m.html, m.plain);
}

/** The office recorded a payment by hand: the customer gets the same confirmation, without an invoice, which is not issued here. */
async function paidByHand(payment: string, secret: string) {
  if (!secret || (await rpc("notify_secret_ok", { p_secret: secret })) !== true) return json({ err: "auth" }, 401);
  const b = (await rpc("paid_by_hand", { p_payment: payment })) as (Booking & { account: boolean }) | null;
  const mail = b && (await mailer(b));
  if (!mail) return json({ sent: false });
  await confirm(mail.post, b, { lang: "he", invoice: "none", account: b.account });
  return json({ sent: true });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const query = new URL(req.url).searchParams;
    const deal = query.get("deal");
    if (deal) {
      // Works with the switch off too: a payment that is under way when it is turned off must still be recorded.
      if (!UUID.test(deal)) return json({ err: "nf" }, 404);
      const state = await settle(deal, query.get("lang") === "en" ? "en" : "he");
      return state === "pending" ? json({ state }, 503) : json({ state });
    }

    const paid = query.get("paid");
    if (paid) return UUID.test(paid) ? await paidByHand(paid, req.headers.get("x-notify-secret") ?? "") : json({ err: "nf" }, 404);

    const ready = async (user: string | null) => TERMINAL > 0 && !!API_NAME && (await rpc("card_payment_on", { p_user: user })) === true;
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (req.method === "GET") return json({ ready: (await ready(null)) || (!!token && (await ready((await db.auth.getUser(token)).data.user?.id ?? null))) });
    if (req.method !== "POST") return json({ err: "gen" }, 405);

    const { data: u } = await db.auth.getUser(token);
    if (!u?.user) return json({ err: "auth" }, 401);
    const user = u.user.id;
    const b = (await req.json().catch(() => null)) as { action?: string; booking?: string; lang?: string; payment?: string; deal?: string; refund?: string; cancel?: boolean; done?: boolean } | null;
    if (b?.action === "invoice") return UUID.test(b.payment ?? "") ? await invoice(b.payment!, user) : json({ err: "nf" }, 404);
    if (b?.action === "refund") return UUID.test(b.deal ?? "") ? await refund(b.deal!, user, b.cancel !== false) : json({ err: "nf" }, 404);
    if (b?.action === "resolve") {
      if (!UUID.test(b.refund ?? "") || typeof b.done !== "boolean") return json({ err: "nf" }, 404);
      const out = await rpc("card_refund_resolve", { p_refund: b.refund, p_user: user, p_done: b.done });
      if (out.first && out.state === "done") await notifyRefund(out.booking).catch((e) => console.error("mail", String(e)));
      return out.err ? json({ err: out.err }, 409) : json({ state: out.state });
    }
    const booking = String(b?.booking ?? "");
    if (!UUID.test(booking)) return json({ err: "nf" }, 404);

    if (b?.action === "charges") {
      const list = await charges(booking, user);
      return list ? json({ charges: list, refunds: !!API_PASSWORD }) : json({ err: "auth" }, 403);
    }
    if (b?.action === "check") {
      const known = await rpc("card_booking", { p_booking: booking, p_user: u.user.id });
      if (!known) return json({ err: "nf" }, 404);
      let state: State = known.pay === "paid" ? "paid" : "open";
      for (const id of known.open) {
        const s = await settle(id, b.lang === "en" ? "en" : "he");
        if (s === "paid" || (s === "problem" && state !== "paid")) state = s;
      }
      return json({ state });
    }
    if (b?.action === "start") return (await ready(u.user.id)) ? await start(booking, u.user.id, b.lang === "en" ? "en" : "he") : json({ err: "off" }, 503);
    return json({ err: "gen" }, 400);
  } catch (e) {
    console.error(String(e));
    return json({ err: "gen" }, 500);
  }
});
