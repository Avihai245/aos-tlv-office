"use client";

import { fetchSlots, toSlots } from "./slots";
import type { Slot } from "./types";
import { hasSession } from "./viewer-client";

/**
 * Availability read from the browser. A signed-in visitor asks with their session (members may book the same day); everyone else uses a
 * plain request, so the Supabase library is not downloaded just for this. Returns null when the request failed.
 */
export async function liveSlots(roomId: string, from: string, days: number, pkg: string): Promise<Slot[] | null> {
  try {
    if (hasSession()) {
      const { createClient } = await import("./supabase/client");
      const list = await fetchSlots(createClient(), roomId, from, days, pkg);
      return list.length ? list : null;
    }
    const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
    const r = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/get_day_slots`, {
      method: "POST",
      headers: { apikey: key, "Content-Type": "application/json" },
      body: JSON.stringify({ p_room: roomId, p_from: from, p_days: days, p_pkg: pkg }),
    });
    const data = r.ok ? await r.json() : null;
    return Array.isArray(data) ? toSlots(data) : null;
  } catch {
    return null;
  }
}
