"use client";

import Link from "@/components/admin/link";
import { usePathname, useRouter } from "next/navigation";
import { useState } from "react";
import { createClient } from "@/lib/supabase/client";

export type Badges = { bookings: number; tickets: number; inquiries: number };

type Item = { href: string; label: string; badge?: keyof Badges };
const GROUPS: { title?: string; items: Item[] }[] = [
  { items: [{ href: "/admin", label: "סקירה" }] },
  {
    title: "חדר הישיבות",
    items: [
      { href: "/admin/calendar", label: "יומן" },
      { href: "/admin/bookings", label: "הזמנות", badge: "bookings" },
      { href: "/admin/room", label: "מחירים, שעות והגדרות" },
      { href: "/admin/customers", label: "לקוחות החדר" },
    ],
  },
  {
    title: "משרדים",
    items: [
      { href: "/admin/offices", label: "כל המשרדים" },
      { href: "/admin/tenants", label: "שוכרים ושעות" },
      { href: "/admin/tickets", label: "קריאות שירות", badge: "tickets" },
    ],
  },
  {
    title: "כללי",
    items: [
      { href: "/admin/inquiries", label: "פניות", badge: "inquiries" },
      { href: "/admin/marketing", label: "שיווק ודפי נחיתה" },
      { href: "/admin/team", label: "צוות ניהול" },
      { href: "/admin/settings", label: "תוכן והגדרות" },
    ],
  },
];

const current = (path: string, href: string) => (href === "/admin" ? path === "/admin" : path === href || path.startsWith(href + "/"));

export function AdminSide({ email, badges }: { email: string; badges: Badges }) {
  const path = usePathname();
  const router = useRouter();
  const out = async () => {
    await createClient().auth.signOut();
    router.refresh();
  };
  const [open, setOpen] = useState(false);
  const here = GROUPS.flatMap((g) => g.items).find((i) => current(path, i.href));
  const waiting = badges.bookings + badges.tickets + badges.inquiries;
  const links = GROUPS.map((g) => (
    <div key={g.title ?? "top"} className="set">
      {g.title && <div className="grp">{g.title}</div>}
      {g.items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={current(path, i.href) ? "page" : undefined} onClick={() => setOpen(false)}>
          {i.label}
          {i.badge && badges[i.badge] > 0 && <span className="badge">{badges[i.badge]}</span>}
        </Link>
      ))}
    </div>
  ));
  const me = (
    <div className="me">
      <span>{email}</span>
      <div>
        <a href="/he" target="_blank" rel="noopener">
          לאתר ↗
        </a>
        <button type="button" onClick={out}>
          יציאה
        </button>
      </div>
    </div>
  );
  return (
    <>
      <aside className="adm-side" aria-label="ניווט ניהול">
        <div className="adm-brand">
          <span className="adm-logo">AOS</span>
          <span className="adm-chip">ADMIN</span>
        </div>
        <nav className="adm-nav">{links}</nav>
        {me}
      </aside>
      <header className="adm-top">
        <div className="adm-topbar">
          <span className="adm-logo" style={{ fontSize: 22, letterSpacing: "0.3em" }}>
            AOS
          </span>
          <b>{here?.label}</b>
          <button type="button" className="adm-menu" aria-expanded={open} aria-controls="adm-sheet" onClick={() => setOpen(!open)}>
            {open ? "סגירה" : "תפריט"}
            {!open && waiting > 0 && <span className="badge">{waiting}</span>}
          </button>
        </div>
        {open && (
          <div id="adm-sheet" className="adm-sheet">
            <nav className="adm-nav" aria-label="ניווט ניהול">
              {links}
            </nav>
            {me}
          </div>
        )}
      </header>
    </>
  );
}
