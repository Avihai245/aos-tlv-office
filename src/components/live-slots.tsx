"use client";

import Link from "next/link";
import { createContext, useContext, useEffect, useMemo, useState } from "react";
import type { Dict, Lang } from "@/i18n";
import { slotsView } from "@/lib/availability";
import { todayKey } from "@/lib/format";
import { liveSlots } from "@/lib/slots-client";
import type { Slot } from "@/lib/types";
import { hasSession } from "@/lib/viewer-client";

type View = ReturnType<typeof slotsView>;

const Ctx = createContext<View | null>(null);
export const useSlotsView = () => useContext(Ctx);

/** The HTML may have waited in the CDN; past this age the availability in it is read again. */
const FRESH_MS = 2 * 60_000;

/** Holds the availability rendered into the page and replaces it with a live reading when the page is not fresh. */
export function LiveSlots({ lang, t, roomId, roomHref, initial, renderedAt, children }: { lang: Lang; t: Dict; roomId: string | null; roomHref: string; initial: View; renderedAt: number; children: React.ReactNode }) {
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const known = initial.next.length > 0;
  useEffect(() => {
    if (!roomId || (known && Date.now() - renderedAt < FRESH_MS && !hasSession())) return;
    let live = true;
    void liveSlots(roomId, todayKey(), 62, "p3").then((s) => live && s && setSlots(s));
    return () => {
      live = false;
    };
  }, [roomId, renderedAt, known]);
  const view = useMemo(() => (slots ? slotsView(slots, t, lang, roomHref) : initial), [slots, initial, t, lang, roomHref]);
  return <Ctx.Provider value={view}>{children}</Ctx.Provider>;
}

export function HeroNext({ label }: { label: string }) {
  const n = useSlotsView()?.next[0];
  if (!n) return null;
  return (
    <Link href={n.href} className="hero-next">
      <i className="dot" style={{ background: "#4cc38a" }} />
      {label} · {n.day} · {n.time}
    </Link>
  );
}

export function NextSlots({ title }: { title: string }) {
  const next = useSlotsView()?.next ?? [];
  if (!next.length) return null;
  return (
    <div>
      <p style={{ margin: "0 0 10px", fontSize: 15, fontWeight: 600, color: "#fff" }}>{title}</p>
      <div className="next-slots">
        {next.map((x) => (
          <Link key={x.href} href={x.href}>
            <span>{x.day}</span>
            <span>{x.time}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}
