import { createServerClient } from "@supabase/ssr";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { ADMIN_SECTION_VALUE, PUBLIC_SECTION_VALUE, SECTION_HEADER_NAME } from "@/i18n/config";
import { isAdminPath } from "@/i18n/section";
import { requireEnv } from "@/lib/env";

const supabaseUrl = requireEnv(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  "NEXT_PUBLIC_SUPABASE_URL"
);
const supabasePublishableKey = requireEnv(
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
);

/**
 * Two independent jobs, gated on one proxy invocation:
 *
 *   1. Refreshes the Supabase Auth session cookie for /admin requests.
 *
 *      This is Next.js 16's renamed `middleware.ts` convention — see
 *      node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md:
 *      "The middleware file convention is deprecated and has been renamed to
 *      proxy" (same request-interception mechanism and API, `middleware()` ->
 *      `proxy()`). Placed at src/proxy.ts, alongside src/app, per that doc's
 *      file placement guidance for a `src/` layout.
 *
 *      IMPORTANT: this is session-refresh ONLY, never authorization. It does
 *      not decide whether a request may proceed, and it must not be relied
 *      on as the sole gate for /admin — every protected server layout/page
 *      still calls requireAdmin() itself (src/lib/auth/admin.ts). Supabase's
 *      own SSR guidance is explicit that route interception can
 *      refresh/propagate cookies but cannot safely be trusted as the only
 *      authorization check, since not every deployment target is guaranteed
 *      to run it for every request path. Scoped to /admin ONLY (the
 *      `isAdminPath` branch below) — public pages never touch auth state,
 *      so this never constructs a Supabase client or makes a network call
 *      for them.
 *
 *   2. Stamps SECTION_HEADER_NAME ("x-cheapskit-section": "admin" | "public")
 *      onto every request, so the shared root layout (src/app/layout.tsx)
 *      can decide `<html lang>` without ever running geo/locale resolution
 *      for /admin — a layout has no other supported way to learn the
 *      current pathname. This is why `config.matcher` below was widened
 *      from "/admin/:path*" to run on every page request (excluding Next's
 *      own static/image assets): job 2 needs to run for public requests
 *      too, even though job 1 still does not.
 *
 * `request.headers.set(...)` mutates the SAME Headers instance job 1's
 * Supabase cookie adapter already mutates via `request.cookies.set()` (see
 * RequestCookies#set in
 * node_modules/next/dist/compiled/@edge-runtime/cookies/index.js, which
 * calls `this._headers.set("cookie", ...)` on this exact object) — so doing
 * it once, up front, is enough for every `NextResponse.next({ request })`
 * call below to carry it forward automatically; `handleMiddlewareField` in
 * node_modules/next/dist/esm/server/web/spec-extension/response.js reads
 * `request.headers` fresh at each call.
 */
export async function proxy(request: NextRequest) {
  const isAdmin = isAdminPath(request.nextUrl.pathname);

  request.headers.set(SECTION_HEADER_NAME, isAdmin ? ADMIN_SECTION_VALUE : PUBLIC_SECTION_VALUE);

  if (!isAdmin) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });

  const supabase = createServerClient(supabaseUrl, supabasePublishableKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet) {
        for (const { name, value } of cookiesToSet) {
          request.cookies.set(name, value);
        }

        response = NextResponse.next({ request });

        for (const { name, value, options } of cookiesToSet) {
          response.cookies.set(name, value, options);
        }
      },
    },
  });

  // getUser() (never getSession()) is what actually revalidates the token
  // against Supabase Auth — that revalidation is what triggers a refresh
  // when the access token has expired. See the same rule applied
  // server-side in src/lib/auth/session.ts.
  await supabase.auth.getUser();

  return response;
}

/**
 * Widened from "/admin/:path*" (see the module doc's job 2) to every page
 * request, excluding Next's own static/image assets and favicon.ico — the
 * standard negative-match pattern from
 * node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md
 * ("Consider using a negative match pattern to exclude these paths,
 * otherwise auth logic or redirects can unintentionally block CSS, JS, or
 * images from loading").
 */
export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon\\.ico).*)"],
};
