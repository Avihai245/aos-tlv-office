"use client";

import { useEffect } from "react";
import { finishGoogle } from "@/lib/google-signin";

// Kept outside the component: the answer from Google can be used once, and React runs effects twice in development.
let finishing: Promise<string> | null = null;

/** Where Google returns to. The token arrives after the # in the address, which browsers never send to a server. */
export default function GoogleReturn() {
  useEffect(() => {
    finishing ??= finishGoogle(window.location.hash).catch(() => "/he/account?auth=failed");
    // A full load, so the server sees the new session. It also replaces this address, and the token in it, in the history.
    void finishing.then((path) => window.location.replace(path));
  }, []);
  return (
    <p role="status" style={{ margin: 0, padding: 24, textAlign: "center" }}>
      רגע, משלימים את הכניסה…
      <br />
      <span lang="en" dir="ltr">Signing you in…</span>
    </p>
  );
}
