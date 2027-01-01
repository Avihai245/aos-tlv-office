// The email a customer gets once the meeting room is paid for: the room is reserved, when and where, and the invoice in their personal area.
// Only builds the message, so it can be looked at without sending anything.

export type Lang = "he" | "en";
export type Paid = { ref: string; name: string; amount: number; /** DD.MM.YYYY */ date: string; start: string; end: string };
/** ready: the account has it; later: Cardcom issues invoices but has not returned this one yet; none: invoices are not switched on. */
export type Invoice = "ready" | "later" | "none";

const esc = (v: unknown) => String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function confirmation(b: Paid, o: { lang: Lang; invoice: Invoice; /** false: booked by the office for someone with no account, so there is nothing to open */ account: boolean; address: string; site: string }) {
  const he = o.lang === "he";
  const t = (h: string, e: string) => (he ? h : e);
  const [d, m, y] = b.date.split(".").map(Number);
  const day = new Date(Date.UTC(y, m - 1, d)).toLocaleDateString(he ? "he-IL" : "en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
  const first = b.name.trim().split(/\s+/)[0];

  const title = t("חדר הישיבות שלכם שוריין", "Your meeting room is reserved");
  const lead = `${first ? t(`שלום ${first}, `, `Hello ${first}, `) : ""}${t("התשלום התקבל והחדר שמור עבורכם. נתראה!", "your payment was received and the room is yours. See you soon!")}`;
  const invoice = {
    ready: t("החשבונית נמצאת באזור האישי שלכם באתר.", "Your invoice is in your personal area on the site."),
    later: t("החשבונית תופיע באזור האישי שלכם באתר.", "Your invoice will appear in your personal area on the site."),
    none: "",
  }[o.invoice];
  const account = o.invoice === "none" ? `${o.site}/${o.lang}/account` : `${o.site}/${o.lang}/account?tab=pay`;
  const button = o.invoice === "none" ? t("לאזור האישי", "My personal area") : t("לחשבונית באזור האישי", "See my invoice");
  const booking = `${o.site}/${o.lang}/booking/${encodeURIComponent(b.ref)}`;
  const more = t("לפרטי ההזמנה", "Booking details");
  // Hours, amounts and references read left to right in Hebrew too.
  const rows: [string, string, boolean][] = [
    [t("כתובת", "Address"), o.address, false],
    [t("שולם", "Paid"), `₪${b.amount.toLocaleString("en-US")}`, true],
    [t("מספר הזמנה", "Booking no."), b.ref, true],
  ];
  const shown = rows.filter(([, v]) => v);

  const dir = he ? "rtl" : "ltr";
  const side = he ? "right" : "left";
  const cells = shown
    .map(([k, v, ltr]) => `<tr><td style="padding:12px 0;border-bottom:1px solid #ece5da;color:#6b645a;width:120px;vertical-align:top">${k}</td><td style="padding:12px 0;border-bottom:1px solid #ece5da;color:#14120f;font-weight:600;text-align:${side}"><span dir="${ltr ? "ltr" : "auto"}">${esc(v)}</span></td></tr>`)
    .join("");
  const html = `<!doctype html><html lang="${o.lang}" dir="${dir}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><meta name="color-scheme" content="light"><title>${title}</title></head>
<body style="margin:0;background:#f6f1ea;font-family:Arial,sans-serif;font-size:16px;line-height:1.5">
<div style="display:none;max-height:0;overflow:hidden">${esc(day)}, ${b.start}-${b.end}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" dir="${dir}" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#fff;border-radius:16px;overflow:hidden;text-align:${side}">
<tr><td style="background:#14120f;color:#fff;padding:20px 24px;font-family:Georgia,serif;font-size:24px;letter-spacing:5px;text-align:center">AOS</td></tr>
<tr><td style="background:#14120f;font-size:0;line-height:0"><img src="${o.site}/uploads/og-room.jpg" width="560" alt="${t("חדר הישיבות של AOS", "The AOS meeting room")}" style="display:block;width:100%;height:auto;border:0;color:#fff;font-size:14px;line-height:1.5;text-align:center"></td></tr>
<tr><td style="padding:28px 24px 30px">
<h1 style="margin:0 0 8px;font-size:25px;line-height:1.25;color:#14120f">${title}</h1>
<p style="margin:0;color:#4a453d">${esc(lead)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:22px 0 10px"><tr><td style="background:#f6f1ea;border-${side}:4px solid #c9a565;border-radius:10px;padding:16px 18px">
<div style="color:#4a453d">${esc(day)}</div>
<div style="font-size:28px;line-height:1.3;font-weight:700;color:#14120f"><span dir="ltr">${b.start} - ${b.end}</span></div></td></tr></table>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0">${cells}</table>
${invoice ? `<p style="margin:22px 0 0;color:#14120f">${invoice}</p>` : ""}
${o.account ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:${invoice ? 14 : 24}px"><tr><td align="center" style="background:#c9a565;border-radius:12px"><a href="${account}" style="display:block;padding:15px 20px;color:#14120f;text-decoration:none;font-weight:700;font-size:17px">${button}</a></td></tr></table>
<p style="margin:16px 0 0;text-align:center"><a href="${booking}" style="color:#6b645a">${more}</a></p>` : ""}
</td></tr></table></td></tr></table></body></html>`;
  const plain = [title, "", lead, "", `${day}, ${b.start}-${b.end}`, ...shown.map(([k, v]) => `${k}: ${v}`), "", ...(invoice ? [invoice] : []), ...(o.account ? [`${button}: ${account}`, `${more}: ${booking}`] : [])].join("\n");
  return { subject: `${title}: ${b.date} ${b.start}`, html, plain };
}
