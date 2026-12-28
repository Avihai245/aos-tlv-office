import "server-only";
import { unstable_cache } from "next/cache";
import { anonClient } from "./data";
import { toSlots } from "./slots";
import type { Slot } from "./types";

/**
 * Availability as a visitor who is not signed in sees it: identical for everyone, so it is shared between requests for a few seconds.
 * The browser reads it again for signed-in visitors (members can book same-day) and whenever the page has aged. The database stays the
 * authority when a hold is created.
 */
const shared = unstable_cache(
  async (roomId: string, from: string, days: number, pkg: string): Promise<Slot[]> => {
    const { data, error } = await anonClient().rpc("get_day_slots", { p_room: roomId, p_from: from, p_days: days, p_pkg: pkg });
    // Thrown, so that a failed read is not kept as an empty calendar.
    if (error || !Array.isArray(data)) throw new Error(`get_day_slots: ${error?.message ?? "no rows"}`);
    return toSlots(data);
  },
  ["slots-v2"],
  { revalidate: 15, tags: ["slots"] },
);

/** Empty when the database could not be read: the page still renders, and the browser asks for the availability itself. */
export const availability = (roomId: string, from: string, days: number, pkg: string) => shared(roomId, from, days, pkg).catch((): Slot[] => []);
