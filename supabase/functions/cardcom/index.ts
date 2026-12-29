// Card payment for a meeting-room booking, on Cardcom's hosted page (API v11, LowProfile). Card details never pass through the site.
//   GET                                     -> { ready }        whether card payment is on, so the site offers it only when it works.
//                                                            While it is off, a signed-in administrator still gets true and can make a 5 ILS trial payment
//   POST { action: "start", booking, lang } -> { url } | { state: "paid" } | { err }   opens a payment page for the signed-in customer's booking
//   POST { action: "check", booking }       -> { state: "paid" | "problem" | "open" }  asks Cardcom, when the customer comes back
//   any method, ?deal=<id>                  Cardcom's webhook. Anything but 200 makes Cardcom call again (7 times over about a day).
// Neither the webhook nor the return to the site is trusted: a booking is confirmed only by what GetLpResult says.
// Deploy with JWT verification off (Cardcom has no token); customers are checked here.
// Secrets: CARDCOM_TERMINAL, CARDCOM_API_NAME, and optionally CARDCOM_DOCUMENT (e.g. TaxInvoiceAndReceipt) to have Cardcom issue the invoice.
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const SITE = env("SITE_URL") || "https://aostlv.com";
const API = env("CARDCOM_API") || "https://secure.cardcom.solutions/api/v11";
const TERMINAL = Number(env("CARDCOM_TERMINAL"));
const API_NAME = env("CARDCOM_API_NAME");
const DOCUMENT = env("CARDCOM_DOCUMENT");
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

async function cardcom(path: string, body: Record<string, unknown>) {
  const r = await fetch(`${API}/LowProfile/${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ TerminalNumber: TERMINAL, ApiName: API_NAME, ...body }),
    signal: AbortSignal.timeout(20_000),
  });
  if (!r.ok) throw new Error(`cardcom ${path}: http ${r.status}`);
  return await r.json();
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

/** Asks Cardcom how a payment page ended and records it. "pending": nobody has finished paying; "open": it ended without a charge. */
async function settle(deal: string): Promise<State> {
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
  const out = await rpc("card_deal_settle", { p_deal: deal, p_tran: String(t.TranzactionId), p_amount: t.Amount });
  if (out.err) throw new Error(`settle ${deal}: ${out.err}`);
  // A failed email must not undo a recorded payment.
  if (out.first) await notify(out.state, out.booking, String(t.TranzactionId)).catch((e) => console.error("mail", String(e)));
  return out.state;
}

async function start(booking: string, user: string, lang: "he" | "en") {
  // A page opened before may have been paid already, for example in another tab: ask before opening one more, so nobody pays twice.
  const known = await rpc("card_booking", { p_booking: booking, p_user: user });
  if (!known) return json({ err: "nf" }, 404);
  // Asked again after closing the page, in case the payment went through in between.
  for (const id of known.open) {
    if ((await settle(id)) === "paid") return json({ state: "paid", ref: known.ref });
    await revoke(id);
    if ((await settle(id)) === "paid") return json({ state: "paid", ref: known.ref });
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
    WebHookUrl: `${env("SUPABASE_URL")}/functions/v1/cardcom?deal=${d.deal}`,
    UIDefinition: { CardOwnerNameValue: d.name, CardOwnerPhoneValue: d.phone, CardOwnerEmailValue: d.email, IsCardOwnerPhoneRequired: true },
    ...(DOCUMENT && {
      Document: {
        DocumentTypeToCreate: DOCUMENT,
        Name: d.company || d.name || d.email,
        Email: d.email,
        Mobile: d.phone,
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

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Tells the office about a paid booking, or about a charge to refund, and sends the customer a confirmation. */
async function notify(state: State, b: Booking, tran: string) {
  const ses = await rpc("ses_config");
  if (!ses?.ses_access_key_id) return;
  const aws = new AwsClient({ accessKeyId: ses.ses_access_key_id, secretAccessKey: ses.ses_secret_access_key, region: ses.ses_region, service: "ses", retries: 2 });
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
    const utf8 = (Data: string) => ({ Data, Charset: "UTF-8" });
    const r = await aws.fetch(`${env("SES_ENDPOINT") || `https://email.${ses.ses_region}.amazonaws.com`}/v2/email/outbound-emails`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ FromEmailAddress: FROM, Destination: { ToAddresses: [to] }, Content: { Simple: { Subject: utf8(`${title}: ${b.date} ${b.start}`), Body: { Html: utf8(html), Text: utf8(plain) } } } }),
    });
    if (!r.ok) console.error("ses", r.status, await r.text());
  };
  const when: [string, string][] = [["תאריך", b.date], ["שעות", `${b.start} עד ${b.end}`], ["סכום", `${b.amount} ₪`], ["מספר הזמנה", b.ref]];
  const who: [string, string][] = [["שם", b.name], ["טלפון", b.phone], ["אימייל", b.email], ["חברה", b.company], ["עסקה בקארדקום", tran]];
  const admin: [string, string] = ["פתיחה במערכת הניהול", `${SITE}/admin/bookings`];
  if (state === "problem") {
    await send(OFFICE, "תשלום שצריך לזכות", [...when, ...who], `הלקוח חויב, אבל אי אפשר היה לאשר את ההזמנה: המועד כבר לא פנוי, ההזמנה בוטלה או ששולמה פעמיים. יש לזכות את העסקה בקארדקום במלואה${DOCUMENT ? ", כולל חשבונית זיכוי" : ""}.`, admin);
    return;
  }
  await send(OFFICE, "הזמנה חדשה ששולמה", [...when, ...who], "ההזמנה שולמה ואושרה. לא נדרשת פעולה.", admin);
  if (b.email) await send(b.email, "ההזמנה שלכם אושרה", when, "התשלום התקבל וחדר הישיבות שמור עבורכם. נתראה!", ["לצפייה בהזמנה", `${SITE}/he/booking/${b.ref}`]);
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  try {
    const deal = new URL(req.url).searchParams.get("deal");
    if (deal) {
      // Works with the switch off too: a payment that is under way when it is turned off must still be recorded.
      if (!UUID.test(deal)) return json({ err: "nf" }, 404);
      const state = await settle(deal);
      return state === "pending" ? json({ state }, 503) : json({ state });
    }

    const ready = async (user: string | null) => TERMINAL > 0 && !!API_NAME && (await rpc("card_payment_on", { p_user: user })) === true;
    const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
    if (req.method === "GET") return json({ ready: (await ready(null)) || (!!token && (await ready((await db.auth.getUser(token)).data.user?.id ?? null))) });
    if (req.method !== "POST") return json({ err: "gen" }, 405);

    const { data: u } = await db.auth.getUser(token);
    if (!u?.user) return json({ err: "auth" }, 401);
    const b = (await req.json().catch(() => null)) as { action?: string; booking?: string; lang?: string } | null;
    const booking = String(b?.booking ?? "");
    if (!UUID.test(booking)) return json({ err: "nf" }, 404);

    if (b?.action === "check") {
      const known = await rpc("card_booking", { p_booking: booking, p_user: u.user.id });
      if (!known) return json({ err: "nf" }, 404);
      let state: State = known.pay === "paid" ? "paid" : "open";
      for (const id of known.open) {
        const s = await settle(id);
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
