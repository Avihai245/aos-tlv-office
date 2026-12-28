// Sign-in with a code sent by email.
//   GET  -> { ready }           whether codes can be sent, so the site shows the option only when it works
//   POST { email, lang }        sends a one-time code through Amazon SES, from office@aostlv.com -> { sent, length } or { err }
// The browser then signs in with supabase.auth.verifyOtp({ email, token, type: "email" }). The code itself never leaves by any way but the email.
import { AwsClient } from "npm:aws4fetch@1.0.20";
import { createClient } from "npm:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const FROM = "AOS <office@aostlv.com>";
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "GET, POST, OPTIONS" };
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json", "Cache-Control": "no-store" } });

function compose(code: string, he: boolean) {
  const title = he ? "קוד הכניסה שלכם" : "Your sign-in code";
  const lead = he ? "הקלידו את הקוד באתר כדי להמשיך:" : "Enter this code on the site to continue:";
  const note = he ? "הקוד תקף לזמן מוגבל ולשימוש אחד. לא ביקשתם קוד? אפשר להתעלם מההודעה." : "The code works once and for a limited time. Didn't ask for it? You can ignore this email.";
  const dir = he ? "rtl" : "ltr";
  const html = `<!doctype html><html lang="${he ? "he" : "en"}" dir="${dir}"><body style="margin:0;background:#f6f1ea;font-family:Arial,sans-serif;font-size:16px;line-height:1.5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" dir="${dir}" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#fff;border-radius:14px;overflow:hidden;text-align:${he ? "right" : "left"}">
<tr><td style="background:#14120f;color:#fff;padding:20px 24px;font-family:Georgia,serif;font-size:24px;letter-spacing:5px;text-align:center">AOS</td></tr>
<tr><td style="padding:24px"><h1 style="margin:0 0 8px;font-size:21px;color:#14120f">${title}</h1>
<p style="margin:0;color:#14120f">${lead}</p>
<p dir="ltr" style="margin:20px 0;padding:16px;background:#f6f1ea;border-radius:12px;text-align:center;font-size:34px;font-weight:700;letter-spacing:8px;color:#14120f">${code}</p>
<p style="margin:0;color:#6b645a;font-size:14px">${note}</p></td></tr>
</table></td></tr></table></body></html>`;
  return { subject: `${code} · ${title}`, html, plain: `${title}: ${code}\n\n${note}\n` };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  const db = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: ready } = await db.rpc("login_code_ready");
  if (req.method === "GET") return json({ ready: ready === true });
  if (req.method !== "POST") return json({ err: "gen" }, 405);
  if (ready !== true) return json({ err: "off" }, 503);

  const b = (await req.json().catch(() => null)) as { email?: unknown; lang?: unknown } | null;
  const email = String(b?.email ?? "").trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@,;<>"]+@[^\s@,;<>"]+\.[^\s@,;<>"]+$/.test(email)) return json({ err: "email" }, 400);

  const ip = req.headers.get("cf-connecting-ip") ?? (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim();
  const { data: gate, error: gateErr } = await db.rpc("login_code_begin", { p_email: email, p_ip: ip });
  if (gateErr || !gate) return json({ err: "gen" }, 500);
  if (gate.err) return json({ err: gate.err }, 429);

  // Someone may have signed up earlier with this address and a password of their own, without proving the address is theirs. The code is about to
  // confirm that account for its real owner, so the earlier password must stop working first.
  if (gate.unconfirmed) {
    const { error } = await db.auth.admin.updateUserById(gate.unconfirmed, { password: `${crypto.randomUUID()}Aa1!` });
    if (error) return json({ err: "gen" }, 500);
  }

  // Creates the account when there is none yet, and returns the code instead of emailing it.
  const { data: link, error } = await db.auth.admin.generateLink({ type: "magiclink", email });
  const code = link?.properties?.email_otp;
  if (error || !code) {
    console.error("generateLink", error?.code, error?.message);
    return json({ err: error?.code === "email_address_invalid" || error?.code === "validation_failed" ? "email" : "gen" }, 400);
  }

  const { data: ses } = await db.rpc("ses_config");
  const m = compose(code, b?.lang !== "en");
  const utf8 = (Data: string) => ({ Data, Charset: "UTF-8" });
  const region = ses.ses_region;
  const aws = new AwsClient({ accessKeyId: ses.ses_access_key_id, secretAccessKey: ses.ses_secret_access_key, region, service: "ses", retries: 2 });
  const res = await aws.fetch(`${env("SES_ENDPOINT") || `https://email.${region}.amazonaws.com`}/v2/email/outbound-emails`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ FromEmailAddress: FROM, Destination: { ToAddresses: [email] }, Content: { Simple: { Subject: utf8(m.subject), Body: { Html: utf8(m.html), Text: utf8(m.plain) } } } }),
  });
  if (!res.ok) {
    console.error("ses", res.status, await res.text()); // never logs the code
    return json({ err: "gen" }, 502);
  }
  return json({ sent: true, length: code.length });
});
