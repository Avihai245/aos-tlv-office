import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { absoluteRedirect } from "@/lib/redirect";

const LOCALES = ["he", "en"] as const;
const DEFAULT_LOCALE = "he";

/** Pages rendered for the signed-in visitor. */
const PRIVATE = /^\/(?:he|en)\/(?:account|booking|membership)(?:\/|$)/;

function pickLocale(request: NextRequest) {
  const saved = request.cookies.get("aos_lang")?.value;
  if (saved === "he" || saved === "en") return saved;
  return DEFAULT_LOCALE;
}

/** Lets the CDN answer a redirect for everyone. It must not depend on cookies; <SavedLang> honours the visitor's saved language. */
function shared(response: NextResponse) {
  response.headers.set("Cache-Control", "public, max-age=0, s-maxage=3600, stale-while-revalidate=604800");
  return response;
}

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  // /auth is the email-link callback and /admin is the Hebrew-only back office: neither takes a language prefix.
  const isAuthRoute = pathname.startsWith("/auth/") || pathname === "/admin" || pathname.startsWith("/admin/");
  const hasLocale = LOCALES.some((l) => pathname === `/${l}` || pathname.startsWith(`/${l}/`));

  // The short campaign address: /lp (or /he/lp, /en/lp) opens the meeting-room landing page and keeps the campaign tags.
  const lp = pathname.match(/^(?:\/(he|en))?\/lp\/?$/);
  if (lp) return shared(absoluteRedirect(request.url, `/${lp[1] ?? DEFAULT_LOCALE}/lp/meeting-room${request.nextUrl.search}`));
  if (pathname === "/") return shared(absoluteRedirect(request.url, `/${DEFAULT_LOCALE}${request.nextUrl.search}`));

  if (!hasLocale && !isAuthRoute) {
    return absoluteRedirect(request.url, `/${pickLocale(request)}${pathname}${request.nextUrl.search}`);
  }

  // Let Server Components know the requested path (used by the not-found page).
  request.headers.set("x-pathname", pathname);
  // Public pages are cached for everyone, so a response there must never carry a refreshed session cookie; the browser keeps its own
  // session fresh on them.
  if (!isAuthRoute && !PRIVATE.test(pathname)) return NextResponse.next({ request });

  // Refresh the Supabase session.
  let response = NextResponse.next({ request });
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => response.cookies.set(name, value, options));
        },
      },
    },
  );
  await supabase.auth.getClaims();
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|uploads/|.*\\.(?:svg|png|jpg|jpeg|gif|webp|avif|ico|txt|xml|webmanifest)$).*)"],
};
