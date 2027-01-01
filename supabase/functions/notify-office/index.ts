// Emails the office about a new enquiry or booking request, through Amazon SES, from office@aostlv.com.
// Called only by the database (triggers inquiries_notify and bookings_notify), which proves itself with a secret kept in Vault as notify_secret.
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const FROM = "AOS <office@aostlv.com>";
const TO = "office@sabatiers.com"; // fixed here, so a call can never send mail to anyone else
const SITE = "https://aostlv.com";

const KINDS: Record<string, string> = { contact: "פנייה מטופס יצירת קשר", office: "פנייה על משרד", tour: "בקשה לסיור", membership: "בקשת מנוי לחדר הישיבות" };
const INTERESTS: Record<string, string> = { office: "משרד להשכרה", room: "חדר ישיבות", membership: "מנוי חדר ישיבות" };

type Payload = Record<string, string | number | null | undefined>;
const text = (v: unknown) => String(v ?? "").trim();
const line = (v: unknown) => text(v).replace(/\s+/g, " ");
const esc = (v: unknown) => text(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\n/g, "<br>");

function compose(i: Payload) {
  const booking = i.type === "booking";
  const title = booking ? "בקשת הזמנה לחדר הישיבות" : KINDS[text(i.kind)] ?? "פנייה חדשה";
  const subject = (booking ? `${title}: ${line(i.name)}, ${text(i.date)} ${text(i.start)}` : `${title}: ${line(i.name)}`).slice(0, 180);
  const all: [string, unknown][] = booking
    ? [["תאריך", i.date], ["שעות", `${text(i.start)} עד ${text(i.end)}`], ["סכום", `${text(i.total)} ₪`], ["שם", i.name], ["טלפון", i.phone], ["אימייל", i.email], ["חברה", i.company], ["מספר הזמנה", i.ref], ["לאשר עד", i.expires]]
    : [["שם", i.name], ["טלפון", i.phone], ["אימייל", i.email], ["מעוניינים ב", i.office || (INTERESTS[text(i.interest)] ?? i.interest)], ["הודעה", i.msg]];
  const rows = all.filter(([, v]) => text(v));
  const link = `${SITE}/admin/${booking ? "bookings" : "inquiries"}`;
  const note = booking ? "אם לא מאשרים עד המועד הזה, הבקשה פגה. השעות לא שמורות עד לתשלום." : "";
  const cells = rows.map(([k, v]) =>
    `<tr><td style="padding:10px 0;border-bottom:1px solid #ece5da;color:#6b645a;width:110px;vertical-align:top">${k}</td><td style="padding:10px 0;border-bottom:1px solid #ece5da;color:#14120f;font-weight:600"><span dir="auto">${esc(v)}</span></td></tr>`).join("");
  const html = `<!doctype html><html lang="he" dir="rtl"><body style="margin:0;background:#f6f1ea;font-family:Arial,sans-serif;font-size:16px;line-height:1.5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" dir="rtl" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:14px;overflow:hidden;text-align:right">
<tr><td style="background:#14120f;color:#fff;padding:20px 24px;font-family:Georgia,serif;font-size:24px;letter-spacing:5px;text-align:center">AOS</td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 12px;font-size:21px;color:#14120f">${title}</h1>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${cells}</table>
${note ? `<p style="margin:16px 0 0;color:#6b645a;font-size:14px">${note}</p>` : ""}
<p style="margin:24px 0 0"><a href="${link}" style="display:inline-block;background:#c9a565;color:#14120f;text-decoration:none;font-weight:700;padding:12px 22px;border-radius:10px">פתיחה במערכת הניהול</a></p></td></tr>
</table></td></tr></table></body></html>`;
  const plain = [title, "", ...rows.map(([k, v]) => `${k}: ${text(v)}`), ...(note ? ["", note] : []), "", link].join("\n");
  const replyTo = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(text(i.email)) ? [text(i.email)] : undefined;
  return { subject, html, plain, replyTo };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  const given = req.headers.get("x-notify-secret") ?? "";
  if (!given) return json({ err: "auth" }, 401);
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const { data: ok } = await db.rpc("notify_secret_ok", { p_secret: given });
  if (ok !== true) return json({ err: "auth" }, 401);
  const { data: ses } = await db.rpc("ses_config"); // key and region, kept in Vault by the function ses-setup
  if (!ses?.ses_access_key_id || !ses.ses_secret_access_key || !ses.ses_region) return json({ err: "config" }, 503);

  const p = (await req.json().catch(() => null)) as Payload | null;
  if (!p || (p.type !== "booking" && p.type !== "inquiry")) return json({ err: "type" }, 400);
  const m = compose(p);
  const utf8 = (Data: string) => ({ Data, Charset: "UTF-8" });
  const region = ses.ses_region;
  const aws = new AwsClient({ accessKeyId: ses.ses_access_key_id, secretAccessKey: ses.ses_secret_access_key, region, service: "ses", retries: 2 });
  const res = await aws.fetch(`https://email.${region}.amazonaws.com/v2/email/outbound-emails`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      FromEmailAddress: FROM,
      Destination: { ToAddresses: [TO] },
      ReplyToAddresses: m.replyTo,
      Content: { Simple: { Subject: utf8(m.subject), Body: { Html: utf8(m.html), Text: utf8(m.plain) } } },
    }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    console.error("ses", res.status, JSON.stringify(out));
    return json({ err: "ses", status: res.status, message: out.message ?? out.Message ?? "" }, 502);
  }
  return json({ sent: true, id: out.MessageId });
});
