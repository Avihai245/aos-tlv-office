# AOS database (Supabase project `AOS-TLV`, ref `mehghpqxlxoduxzhegsf`)

Server-side port of `project/aos-data.js`. The browser never writes bookings, payments or memberships directly:
it reads what RLS allows and calls the RPCs below. Migrations in `migrations/` are exactly what was applied.

## Model
- `profiles` (1:1 with `auth.users`, created by trigger; `role` is `customer` | `admin`, never taken from user metadata).
- Public catalogue: `rooms`, `room_hours` (no row = closed), `packages` (`p3` 3h, `half` 5h: every half hour; `day` 9h: from 09:00), `offices`, `settings`.
- `bookings`: one calendar for every channel (web, landing pages, member, tenant hourly, manual). Times are `timestamptz`, interpreted in `Asia/Jerusalem`.
  `bookings_no_overlap` (GiST exclusion) makes double booking impossible for holds and confirmed bookings, and keeps 15 minutes between two meetings (`private.busy`); a block may touch a meeting; triggers make blocks and bookings mutually exclusive.
  Hours are reserved only once paid, and a booking can no longer be requested without paying; an older request (`pending_payment`) does not close the calendar, and the first payment or office confirmation gets the hours (the other gets `conflict`).
  A hold is not renewed by asking again, the same hours are held for one person at most 4 times a day, and an office block or manual booking takes over a hold nobody is paying for.
  Expired holds are released by `private.sweep_expired()` (every write path + pg_cron every minute).
- Private to admins: `office_admin` (tenant contact, notes), `price_rules`, `blocks`, `ticket_internal`, `inquiries`, `audit_log`, `lp_views`.
- `payment_methods.token` is never readable by browser roles (column grants).

## RPC contract (all return jsonb `{...}` or `{ "err": "<code>" }`)
| Function | Caller | Error codes |
|---|---|---|
| `get_day_slots(room, from, days, pkg)` → rows `day,start_hour,end_hour,pkg,state,price,total` | anon, authenticated | – (state: free, held, booked, blocked, past, members_only) |
| `quote_booking(room, date, start, end)` | anon, authenticated | room, slot |
| `create_hold(room, date, start, end, source, utm)` | authenticated | closed (card payment is off), auth, room, price, slot, window, sameday, lead, taken, limit, rate |
| `release_hold(id)` | owner | auth, nf, expired |
| `cancel_booking(id, reason)` | owner or admin | auth, nf, status, late |
| `tenant_book(date, start, hours)` | office tenant | auth, tenant, room, slot, window, taken, hours (more than the rent includes) |
| `request_membership()`, `cancel_membership()`, `resume_membership()` | customer | auth, nf, status |
| `open_ticket(kind, subject, msg, images)`, `post_ticket_msg(id, text)` | tenant (post: or admin) | auth, tenant, subject, msg, nf |
| `set_auto_pay(on)`, `remove_payment_method()` | customer | auth, card |
| `add_inquiry(kind, office, interest, name, phone, email, msg, source, utm)`, `lp_view(lp, utm)` | anon, authenticated | name, contact, email, office, busy |
| `record_payment(booking, amount, ref, method)` | admin **or service role (payment webhook)** | auth, nf, already, amount, status, conflict; `dup:true` when `ref` already recorded |
| `confirm_unpaid`, `mark_refunded`, `admin_create_booking`, `admin_add_block`, `admin_set_membership`, `admin_update_ticket`, `admin_update_customer`, `admin_set_office_available`, `admin_link_tenant`, `admin_unlink_tenant` | admin | auth + the codes of the prototype |
| `admin_set_role(user, role)` | admin | auth, role, self, nf, unconfirmed |
| `save_payment_method(user, token, brand, last4, exp)` | **service role only** | auth, card |

Plain table writes by admins (rooms, room_hours, packages, price_rules, offices, office_admin, blocks delete, settings, inquiries status/notes) go straight through RLS.
`customers_v` gives the admin the customer kind: tenant > member > onetime > registered.

## Security tests
`tests/security.sql` attacks the rules above as a visitor, a customer, a tenant and an administrator, inside a transaction that is rolled back. Run it after every migration that touches bookings or access.

## First admin
Admins are never created through sign-up. Create the account in Supabase Dashboard → Authentication → Add user (strong password; enable MFA),
then promote it once, from the SQL editor:

```sql
update public.profiles set role = 'admin' where email = 'office@sabatiers.com';
```

Further admins and tenant accounts are added from the back office (`/admin/team`, `/admin/offices`). The Next.js server action `createAccount` makes the auth user with the service role key (`SUPABASE_SERVICE_ROLE_KEY`), then the admin's own session calls `admin_set_role` or `admin_link_tenant`. Without the key, only people who already have an account can be promoted or linked.

## Storage
`site-images` is a public bucket for photos uploaded from the back office (5 MB, JPEG/PNG/WebP). Only admins can write to it.

## Email alerts for new requests
Every new row in `inquiries` and every booking that becomes `pending_payment` is posted (`pg_net`, triggers `inquiries_notify` and `bookings_notify`)
to the address kept in Vault as `notify_webhook_url` (a secret, never commit it). A failed alert never blocks the visitor.
The Edge Function `functions/notify-office` sends the email through Amazon SES, from office@aostlv.com to the office. Its key and region are in Vault
(`ses_access_key_id`, `ses_secret_access_key`, `ses_region`) and are put there by `functions/ses-setup`: a one-time command, run in AWS CloudShell, sets up
aostlv.com in SES (DKIM, MAIL FROM `bounce.aostlv.com`), creates the IAM user `aos-office-mailer`, which may only send as that address, and hands over its key.
A new setup command needs a new token: insert its SHA-256 into `private.ses_setup` with an expiry.
The database proves itself to the function with the Vault secret `notify_secret`. `notify_webhook_url` points to
`https://<project ref>.supabase.co/functions/v1/notify-office`. Results: `select * from net._http_response order by created desc`.

## Card payment (Cardcom)
The Edge Function `functions/cardcom` (deploy with JWT verification off) opens Cardcom's hosted payment page for a booking and confirms the booking once it is paid.
Card details never pass through the site. Customers book only by paying: while it is off, `create_hold` answers `closed` and the site shows a form for the visitor's details instead of the calendar; switching it on opens booking again (within a minute or two).
- **Flow:** `create_hold` → `start` (keeps the time for at least 25 more minutes, `LowProfile/Create`) → the customer pays at Cardcom → webhook, and also the return to
  `/booking/<ref>?pay=done` → `LowProfile/GetLpResult` → `card_deal_settle` → `record_payment`. The webhook and the return address are only a hint; what counts is `GetLpResult`.
- **Never charged for nothing:** a payment that cannot become a confirmed booking (time taken meanwhile, cancelled, paid twice) is recorded, marked in the back office for a refund
  and emailed to the office.
- **Customer's confirmation:** `confirmation.ts` builds the email sent once, when a card payment confirms the booking, in the language the customer paid in. It mentions the invoice
  only when `CARDCOM_DOCUMENT` is set, and links to "Invoices" in the account.
  A payment the office records by hand sends it too, in Hebrew and without an invoice (trigger `payments_paid_by_hand` → `cardcom?paid=`): not for a booking confirmed without payment,
  a meeting that has started, or a booking in an administrator's name. Blocks never send anything.
- **Refunds:** the booking's details in the back office list its card payments, each with a full refund button (administrators only). It needs the secret `CARDCOM_API_PASSWORD`,
  from a Cardcom key that is allowed to refund. A refund is reserved in `private.card_refunds` before Cardcom is asked, so it cannot be sent twice; one that got no clear answer
  stays blocked until an administrator has looked in Cardcom and says whether it went through. Partial refunds, and refunds of payments made outside the site, are done in Cardcom.
- **Invoices:** the document's number comes with `GetLpResult` and is kept in `payments.doc_number`; the customer opens it from "Invoices" in their account.
  The address is asked for again on every opening. The credit document of a refund is opened with `Documents/CreateDocumentUrl`, which needs the API password.
  If Cardcom issued an invoice, a full refund must cancel the document too (`Documents/CancelDoc`: refund and credit document together). Refunding only the transaction
  (`RefundByTransactionId`) issues no document, so after a partial refund the credit document is issued separately.
- **Page lifetime:** Cardcom closes the page 20 minutes after it is opened (Settings → 4 → 1, by language). Keep it at 20 or less: the time is held for 25.
  Paying again first closes the earlier page (`Interface/RevokeLowProfileDeal.aspx`, from Cardcom's older interface; not in the v11 reference).
- **Phone:** asked for on Cardcom's page (required, filled in when known) and saved to the booking and the account if they had none.
- **Webhook:** Cardcom posts JSON from 82.80.227.17/29 and 82.80.222.124/29. The body is not used and the addresses are not checked, because every result is asked for again with `GetLpResult`.
- **Turn on:** Edge Functions → Secrets: `CARDCOM_TERMINAL`, `CARDCOM_API_NAME`, and `CARDCOM_DOCUMENT=TaxInvoiceAndReceipt` if Cardcom should issue the invoice (needs its Documents module).
  Then `update private.switches set is_on = true where name = 'card_payment'`. Setting it back to `false` stops new payments; one already under way is still recorded.
- **Try it first:** once the two secrets are in and while the switch is still off, an administrator who is signed in on the site pays for a booking as a customer would.
  Cardcom charges 5 ₪ for real, whatever the room costs, and the booking is confirmed; then refund it in Cardcom and cancel the booking. Other visitors see no change.
  A Cardcom test company works too: its terminal and API name in the same secrets. `SITE_URL` changes where customers return to.
- The API password is needed only for refunds and for opening credit documents.
- Pages opened are in `private.card_deals`; Cardcom's transaction number is in `payments.ref` as `CC-<number>`.

## Ways to sign in
The sign-in panel asks what is on and shows only that, so nothing needs a deploy to appear or disappear (`src/lib/auth-methods.ts`).
- **Google**: on as soon as the provider is enabled in Auth → Providers → Google with a Client ID and secret. Authorized redirect URI in Google: `https://<project ref>.supabase.co/auth/v1/callback`. The site's address must be in Auth → URL Configuration → Redirect URLs. Hidden inside other apps' browsers (Instagram, Facebook), where Google refuses sign-in.
- **Code by email**: Edge Function `functions/login-code` (deploy with JWT verification off) gets a one-time code from Supabase Auth and sends it through Amazon SES. It needs the SES key in Vault (see `functions/ses-setup`), aostlv.com verified and SES out of its sandbox, or codes reach only confirmed addresses. Then: `update private.switches set is_on = true where name = 'login_code'`. Limits: one a minute and 6 an hour per address, 20 an hour per visitor, 300 a day.
- **Password**: always there.

## Before launch
- Auth → SMTP: connect a real email provider (the built-in sender only reaches team members and is rate limited). Keep email confirmation on.
- Auth → Providers → Google: add the Client ID/secret (see Ways to sign in).
- Card payment: see Card payment above.
- Confirm prices (`rooms.price`, `price_half`, `price_day`) and VAT (`settings.tax_mode`, currently `none`) with the accountant.
- The Supabase linter reports `*_security_definer_function_executable` warnings for the RPCs above. This is intentional: each one checks `auth.uid()` / `private.is_admin()` itself.
