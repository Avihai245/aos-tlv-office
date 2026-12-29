"use client";

import { useEffect, useState } from "react";
import { errText, type Dict, type Lang } from "@/i18n";
import { x } from "@/i18n/extra";
import { authMethods, sendLoginCode, type AuthMethods } from "@/lib/auth-methods";
import { emailOk, phoneOk } from "@/lib/format";
import { createClient } from "@/lib/supabase/client";

/** "code" asks for an email address, "verify" for the code sent to it, "details" for the name and phone of someone new. */
type Mode = "in" | "up" | "forgot" | "code" | "verify" | "details";
const RESEND_SECONDS = 60;

/** Maps a Supabase Auth error to one of the prototype's user-facing codes. */
function authCode(err: { code?: string; message?: string; status?: number }): string {
  const c = err.code ?? "";
  const m = (err.message ?? "").toLowerCase();
  if (c === "invalid_credentials" || m.includes("invalid login")) return "bad";
  if (c === "user_already_exists" || m.includes("already registered")) return "exists";
  if (c === "weak_password" || m.includes("password")) return "weak";
  if (c === "email_not_confirmed") return "notConfirmed";
  if (c.includes("rate_limit") || err.status === 429) return "locked";
  if (c === "email_address_invalid") return "email";
  return "gen";
}

function GoogleLogo() {
  return (
    <svg width="20" height="20" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export function AuthPanel({
  lang,
  t,
  idp,
  next,
  onSuccess,
  start = "in",
  afterEmail,
  askPhone = true,
}: {
  lang: Lang;
  t: Dict;
  /** id prefix so two panels never share input ids */
  idp: string;
  /** where an email link should send the user back to */
  next: string;
  onSuccess: () => void;
  /** the tab shown first: booking flows open on sign-up, since most visitors there have no account yet */
  start?: Mode;
  /** added to the "check your email" note, e.g. that the link brings the visitor back to the chosen slot */
  afterEmail?: string;
  /** whether someone new is asked for a phone number; booking the meeting room asks for it later */
  askPhone?: boolean;
}) {
  const [mode, setMode] = useState<Mode>(start);
  const [ways, setWays] = useState<AuthMethods | null>(null);
  const [f, setF] = useState({ name: "", phone: "", email: "", pw: "", code: "" });
  const [codeLen, setCodeLen] = useState(0);
  const [wait, setWait] = useState(0);
  const [err, setErr] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => {
    setF((s) => ({ ...s, [k]: e.target.value }));
    setErr("");
  };
  const go = (m: Mode) => {
    setMode(m);
    setErr("");
    setNote("");
  };

  // Find out which ways to sign in are on; the emailed code, when it is, comes before the password.
  useEffect(() => {
    let live = true;
    void authMethods().then((w) => {
      if (!live) return;
      setWays(w);
      if (w.code) setMode("code");
    });
    return () => {
      live = false;
    };
  }, []);

  // Seconds until another code may be asked for.
  useEffect(() => {
    if (wait <= 0) return;
    const id = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(id);
  }, [wait]);

  const text = (code: string) => (code === "notConfirmed" ? x("notConfirmed", lang) : errText(code, lang));

  const callback = () => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`;

  /** Runs one step with the button busy, turning anything unexpected into the general error. */
  async function run(step: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setErr("");
    try {
      await step();
    } catch {
      setErr(text("gen"));
    } finally {
      setBusy(false);
    }
  }

  const google = () =>
    run(async () => {
      const { error } = await createClient().auth.signInWithOAuth({ provider: "google", options: { redirectTo: callback() } });
      if (error) setErr(text(authCode(error)));
    });

  const sendCode = () =>
    run(async () => {
      const email = f.email.trim().toLowerCase();
      if (!emailOk(email)) return setErr(text("email"));
      const r = await sendLoginCode(email, lang);
      if ("err" in r) return setErr(text(r.err));
      setCodeLen(r.length);
      setWait(RESEND_SECONDS);
      setF((s) => ({ ...s, code: "" }));
      setMode("verify");
    });

  const verify = (code: string) =>
    run(async () => {
      if (code.length < 6) return setErr(x("codeBad", lang));
      const supabase = createClient();
      const { data, error } = await supabase.auth.verifyOtp({ email: f.email.trim().toLowerCase(), token: code, type: "email" });
      if (error || !data.user) return setErr(error && authCode(error) === "locked" ? text("locked") : x("codeBad", lang));
      const { data: p } = await supabase.from("profiles").select("name,phone").eq("id", data.user.id).maybeSingle();
      if (p?.name) return onSuccess();
      setF((s) => ({ ...s, phone: p?.phone ?? "" }));
      setMode("details");
    });

  const saveDetails = () =>
    run(async () => {
      if (!f.name.trim()) return setErr(text("name"));
      if (askPhone && !phoneOk(f.phone)) return setErr(text("phone"));
      const supabase = createClient();
      const { data } = await supabase.auth.getUser();
      if (!data.user) return go("code");
      const { error } = await supabase.from("profiles").update({ name: f.name.trim().slice(0, 80), ...(askPhone && { phone: f.phone.trim() }) }).eq("id", data.user.id);
      if (error) return setErr(text("gen"));
      onSuccess();
    });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    if (mode === "code") return void sendCode();
    if (mode === "verify") return void verify(f.code);
    if (mode === "details") return void saveDetails();
    const email = f.email.trim().toLowerCase();
    if (!emailOk(email)) return setErr(text("email"));
    if (mode === "up") {
      if (!f.name.trim()) return setErr(text("name"));
      if (askPhone && !phoneOk(f.phone)) return setErr(text("phone"));
    }
    if (mode !== "forgot" && f.pw.length < 8 && mode === "up") return setErr(text("weak"));
    if (mode === "in" && !f.pw) return setErr(text("bad"));

    setBusy(true);
    setErr("");
    setNote("");
    const supabase = createClient();
    try {
      if (mode === "forgot") {
        await supabase.auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(`/${lang}/account/password`)}` });
        setNote(x("resetSent", lang));
      } else if (mode === "in") {
        const { error } = await supabase.auth.signInWithPassword({ email, password: f.pw });
        if (error) setErr(text(authCode(error)));
        else onSuccess();
      } else {
        const { data, error } = await supabase.auth.signUp({
          email,
          password: f.pw,
          options: { data: { name: f.name.trim(), phone: f.phone.trim() }, emailRedirectTo: callback() },
        });
        if (error) setErr(text(authCode(error)));
        else if (data.user && data.user.identities && data.user.identities.length === 0) setErr(text("exists"));
        else if (data.session) onSuccess();
        else setNote(afterEmail ? `${x("checkEmail", lang)} ${afterEmail}` : x("checkEmail", lang));
      }
    } catch {
      setErr(text("gen"));
    } finally {
      setBusy(false);
    }
  }

  const tabs: [Mode, string][] = [
    ["in", t.inTab],
    ["up", t.upTab],
  ];
  const up = mode === "up";
  const pwTabs = mode === "in" || mode === "up";
  const emailField = (
    <div className="field full">
      <label htmlFor={`${idp}-email`}>{t.fEmail}</label>
      <input id={`${idp}-email`} className="input ltr-in" type="email" dir="ltr" autoComplete="email" value={f.email} onChange={set("email")} />
    </div>
  );
  const contactFields = (
    <>
      <div className={askPhone ? "field" : "field full"}>
        <label htmlFor={`${idp}-name`}>{t.fName}</label>
        <input id={`${idp}-name`} className="input" autoComplete="name" value={f.name} onChange={set("name")} />
      </div>
      {askPhone && (
        <div className="field">
          <label htmlFor={`${idp}-phone`}>{t.fPhone}</label>
          <input id={`${idp}-phone`} className="input ltr-in" type="tel" inputMode="tel" dir="ltr" autoComplete="tel" value={f.phone} onChange={set("phone")} />
        </div>
      )}
    </>
  );
  const label = { in: t.doIn, up: t.doUp, forgot: x("resetSend", lang), code: x("codeSend", lang), verify: x("codeDo", lang), details: x("goOn", lang) }[mode];

  if (!ways) return <div className="auth-box auth-wait" role="status" aria-label={t.busyL} />;
  return (
    <div className="auth-box">
      {ways.google && (pwTabs || mode === "code") && (
        <>
          <button type="button" className="btn btn-line btn-google" disabled={busy} onClick={() => void google()}>
            <GoogleLogo />
            {x("google", lang)}
          </button>
          <div className="or">
            <i />
            {x("or", lang)}
            <i />
          </div>
        </>
      )}
      {pwTabs && (
        <div role="group" aria-label={t.authTitle} className="seg">
          {tabs.map(([k, name]) => (
            <button key={k} type="button" aria-pressed={mode === k} onClick={() => go(k)}>
              {name}
            </button>
          ))}
        </div>
      )}
      {mode === "forgot" && <b style={{ fontSize: 18 }}>{x("resetTitle", lang)}</b>}
      {mode === "details" && <b style={{ fontSize: 18 }}>{askPhone ? x("almost", lang) : lang === "he" ? "איך קוראים לכם?" : "What is your name?"}</b>}
      {mode === "verify" && (
        <p className="auth-sent" role="status">
          {x("codeSent", lang)} <bdi>{f.email.trim().toLowerCase()}</bdi>. {x("codeSpam", lang)}
        </p>
      )}
      {note ? (
        <div role="status" className="ok-note">
          {note}
        </div>
      ) : (
        <form onSubmit={submit} noValidate className="auth-form">
          {(up || mode === "details") && contactFields}
          {(pwTabs || mode === "forgot" || mode === "code") && emailField}
          {pwTabs && (
            <div className="field full">
              <label htmlFor={`${idp}-pw`}>{t.pw}</label>
              <input id={`${idp}-pw`} className="input ltr-in" type="password" dir="ltr" autoComplete={up ? "new-password" : "current-password"} value={f.pw} onChange={set("pw")} />
              {up && <span className="auth-hint">{t.pwHint}</span>}
            </div>
          )}
          {mode === "verify" && (
            <div className="field full">
              <label htmlFor={`${idp}-code`}>{x("codeLabel", lang)}</label>
              <input
                id={`${idp}-code`}
                className="input auth-code"
                dir="ltr"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={10}
                autoFocus
                value={f.code}
                onChange={(e) => {
                  const code = e.target.value.replace(/\D/g, "");
                  setF((s) => ({ ...s, code }));
                  setErr("");
                  // The last digit (or a pasted code) signs in without another tap.
                  if (codeLen && code.length === codeLen) void verify(code);
                }}
              />
            </div>
          )}
          {err && (
            <div role="alert" className="alert full">
              {err}
            </div>
          )}
          <button type="submit" disabled={busy} className="btn btn-dark full" style={{ height: 54, fontSize: 16 }}>
            {busy ? t.busyL : label}
          </button>
          {mode === "code" && <span className="auth-hint full">{x("codeHint", lang)}</span>}
        </form>
      )}
      <div className="auth-links">
        {mode === "verify" && (
          <>
            <button type="button" className="link-btn" disabled={busy || wait > 0} onClick={() => void sendCode()}>
              {x("codeAgain", lang)}
              {wait > 0 && ` (${wait})`}
            </button>
            <button type="button" className="link-btn" onClick={() => go("code")}>
              {x("codeOther", lang)}
            </button>
          </>
        )}
        {mode === "code" && (
          <button type="button" className="link-btn" onClick={() => go("in")}>
            {x("usePw", lang)}
          </button>
        )}
        {pwTabs && ways.code && (
          <button type="button" className="link-btn" onClick={() => go("code")}>
            {x("useCode", lang)}
          </button>
        )}
        {mode === "in" && (
          <button type="button" className="link-btn" onClick={() => go("forgot")}>
            {x("forgot", lang)}
          </button>
        )}
        {mode === "forgot" && (
          <button type="button" className="link-btn" onClick={() => go("in")}>
            {x("backToSignIn", lang)}
          </button>
        )}
      </div>
    </div>
  );
}
