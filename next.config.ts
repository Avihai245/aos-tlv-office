import type { NextConfig } from "next";

/**
 * Pages that are the same for every visitor. The CDN keeps them for a minute, and for a day after that it answers at once from its copy
 * while it fetches a new one, so visitors do not wait for the server or the database. They must never read the visitor's session on the
 * server (see src/lib/viewer-client.ts). Browsers always ask the CDN again.
 */
const PUBLIC_PAGES = [
  "/:lang(he|en)",
  "/:lang(he|en)/:page(offices|rooms|privacy|terms|accessibility)",
  "/:lang(he|en)/:kind(room|office)/:slug",
  "/:lang(he|en)/lp/:page(meeting-room|offices)",
];
/** Sent by the Next.js router only. A plain page request that carries one is odd, and its answer is not shared. */
const ROUTER_HEADERS = ["rsc", "next-router-state-tree", "next-router-prefetch", "next-router-segment-prefetch"];
const SHARED = [{ key: "Cache-Control", value: "public, max-age=0, s-maxage=60, stale-while-revalidate=86400" }];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // Page titles, descriptions and canonical links come from the database, so Next would otherwise stream them into the
  // body for browsers. Search and AI crawlers (and Lighthouse) read the <head>, so every client gets them there.
  htmlLimitedBots: /.*/,
  // The stylesheet is small; inlining it removes a render-blocking round trip on mobile connections.
  // Navigation data asked for with headers that do not match its address is refused, so it can never be stored as the page itself.
  // Pages visited in the last half minute open again without a request.
  experimental: { inlineCss: true, validateRSCRequestHeaders: true, staleTimes: { dynamic: 30 } },
  images: {
    formats: ["image/avif", "image/webp"],
    // Optimized variants are kept for a month; the source photos rarely change.
    minimumCacheTTL: 2_678_400,
    // Photos uploaded from the admin live in the project's public Storage bucket.
    remotePatterns: [{ protocol: "https", hostname: "*.supabase.co", pathname: "/storage/v1/object/public/**" }],
  },
  async headers() {
    const security = [
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
      { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "Cross-Origin-Opener-Policy", value: "same-origin" },
      // Nothing may frame the site, inject a <base>, load plugins or post a form to another site.
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'; base-uri 'self'; object-src 'none'; form-action 'self'" },
    ];
    return [
      { source: "/:path*", headers: security },
      // A page, or the data for navigating to it: each only under its own address, so one is never served in place of the other.
      ...PUBLIC_PAGES.flatMap((source) => [
        { source, headers: SHARED, missing: [...ROUTER_HEADERS.map((key) => ({ type: "header" as const, key })), { type: "query" as const, key: "_rsc" }] },
        { source, headers: SHARED, has: [{ type: "header" as const, key: "rsc" }, { type: "query" as const, key: "_rsc" }] },
      ]),
      // Site photos, icons and the hero loop: cached for a month, revalidated in the background for another day.
      { source: "/uploads/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=2592000, stale-while-revalidate=86400" }] },
      // The back office and the email-link callback must never be indexed.
      { source: "/admin/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      { source: "/auth/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
    ];
  },
};

export default nextConfig;
