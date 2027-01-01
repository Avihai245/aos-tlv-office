import "server-only";
import { createClient as createAnonClient, type SupabaseClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { loadViewer } from "./viewer";
import type { Img, Office, Pkg, Room, Settings, Site, SiteContent, Viewer } from "./types";

const EMPTY_CONTENT: SiteContent = {
  addressHe: "", addressEn: "", hoursAHe: "", hoursAEn: "", hoursBHe: "", hoursBEn: "",
  heroAHe: "", heroAEn: "", heroBHe: "", heroBEn: "", heroSubHe: "", heroSubEn: "",
  phone: "", email: "", whatsapp: "", lat: "", lng: "",
};

const imgs = (v: unknown): Img[] => (Array.isArray(v) ? (v as Img[]).filter((x) => x && typeof x.src === "string") : []);

/** Reads the public catalogue: settings, the visible room(s) with opening hours, packages and offices. */
async function loadSite(supabase: SupabaseClient): Promise<Site> {
  const [s, r, h, p, o] = await Promise.all([
    supabase.from("settings").select("*").eq("id", 1).maybeSingle(),
    supabase.from("rooms").select("*").eq("visible", true).eq("status", "active").order("sort_order"),
    supabase.from("room_hours").select("*"),
    supabase.from("packages").select("*").order("sort_order"),
    supabase.from("offices").select("*").eq("visible", true).neq("status", "unavailable").order("sort_order"),
  ]);
  // A failed read must not be cached (here or by the CDN) as an empty catalogue.
  const failed = [s, r, h, p, o].find((x) => x.error);
  if (failed) throw new Error(`catalogue: ${failed.error?.message}`);
  const row = s.data;
  const settings: Settings = {
    content: { ...EMPTY_CONTENT, ...((row?.content as Partial<SiteContent>) ?? {}) },
    holdMinutes: row?.hold_minutes ?? 10,
    requestHours: row?.request_hours ?? 24,
    cancelHours: row?.cancel_hours ?? 24,
    windowDays: row?.window_days ?? 60,
    taxMode: (row?.tax_mode as Settings["taxMode"]) ?? "none",
    taxPct: Number(row?.tax_pct ?? 0),
    memberPrice: Number(row?.member_price ?? 120),
    memberDiscount: Number(row?.member_discount ?? 0.2),
    samedayLeadHours: Number(row?.sameday_lead_hours ?? 1),
  };
  const hours = h.data ?? [];
  const rooms: Room[] = (r.data ?? []).map((x) => ({
    id: x.id,
    slug: x.slug,
    code: x.code,
    nameHe: x.name_he,
    nameEn: x.name_en,
    descHe: x.desc_he,
    descEn: x.desc_en,
    capacity: x.capacity,
    price: Number(x.price),
    priceHalf: Number(x.price_half),
    priceDay: Number(x.price_day),
    equipHe: x.equip_he ?? [],
    equipEn: x.equip_en ?? [],
    amenitiesHe: x.amenities_he ?? [],
    amenitiesEn: x.amenities_en ?? [],
    images: imgs(x.images),
    hours: Object.fromEntries(
      hours.filter((z) => z.room_id === x.id).map((z) => [z.dow, { open: Number(z.open_hour), close: Number(z.close_hour) }]),
    ),
  }));
  const packages: Pkg[] = (p.data ?? []).map((x) => ({
    id: x.id,
    hours: Number(x.hours),
    nameHe: x.name_he,
    nameEn: x.name_en,
    starts: (x.starts ?? []).map(Number),
  }));
  const offices: Office[] = (o.data ?? []).map((x) => ({
    id: x.id,
    slug: x.slug,
    code: x.code,
    nameHe: x.name_he,
    nameEn: x.name_en,
    descHe: x.desc_he,
    descEn: x.desc_en,
    amenitiesHe: x.amenities_he ?? [],
    amenitiesEn: x.amenities_en ?? [],
    images: imgs(x.images),
    price: x.price === null ? null : Number(x.price),
    mgmtFee: x.mgmt_fee === null ? null : Number(x.mgmt_fee),
    freeHours: Number(x.free_hours ?? 0),
    status: x.status as Office["status"],
  }));
  return { settings, rooms, offices, packages };
}

/** A client without a session, for data every visitor sees (so it can be cached across requests). */
export const anonClient = () =>
  createAnonClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

// One more try before giving up: a page that fails to render could be kept by the CDN for a minute.
const cachedSite = unstable_cache(async () => loadSite(anonClient()).catch(() => loadSite(anonClient())), ["site-v2"], { revalidate: 60, tags: ["site"] });

/**
 * The public catalogue as every visitor sees it. Shared between requests for up to a minute, which removes the database round trips
 * from almost every page view; the back office clears it (tag "site") after saving.
 */
export const getSite = cache(cachedSite);

/** The same catalogue read fresh with the current session, for the back office. */
export const getSiteLive = cache(async () => loadSite(await createClient()));

/** The id of the signed-in user, verified from the JWT without a database call, or null. */
export const getUid = cache(async (): Promise<string | null> => {
  const { data } = await (await createClient()).auth.getClaims();
  return data?.claims?.sub ?? null;
});

/**
 * The signed-in user with membership and tenancy, or null. Only for pages that are rendered per visitor (account, booking, membership,
 * admin): the public pages in next.config.ts are cached for everyone and use useViewer() in the browser instead.
 */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const uid = await getUid();
  return uid ? loadViewer(await createClient(), uid) : null;
});

const askCard = unstable_cache(
  async (): Promise<boolean> => {
    const r = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/functions/v1/cardcom`, { headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY! }, signal: AbortSignal.timeout(3000) });
    const { ready } = (await r.json()) as { ready?: unknown };
    // Thrown, so that a failed answer is not kept.
    if (typeof ready !== "boolean") throw new Error(`cardcom: ${r.status}`);
    return ready;
  },
  ["card-on"],
  { revalidate: 60 },
);

/** Whether customers can pay by card, and so book the room on the site (see src/components/book-room.tsx); null when it could not be asked. */
export const canPayByCard = cache(() => askCard().catch(() => null));
