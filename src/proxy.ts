import { createServerClient } from "@supabase/ssr";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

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
 * Refreshes the Supabase Auth session cookie for /admin requests.
 *
 * This is Next.js 16's renamed `middleware.ts` convention — see
 * node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/proxy.md:
 * "The middleware file convention is deprecated and has been renamed to
 * proxy" (same request-interception mechanism and API, `middleware()` ->
 * `proxy()`). Placed at src/proxy.ts, alongside src/app, per that doc's file
 * placement guidance for a `src/` layout.
 *
 * IMPORTANT: this is session-refresh ONLY, never authorization. It does not
 * decide whether a request may proceed, and it must not be relied on as the
 * sole gate for /admin — every protected server layout/page still calls
 * requireAdmin() itself (src/lib/auth/admin.ts). Supabase's own SSR guidance
 * is explicit that route interception can refresh/propagate cookies but
 * cannot safely be trusted as the only authorization check, since not every
 * deployment target is guaranteed to run it for every request path.
 *
 * Scoped to /admin only (see `config.matcher`) — public pages never touch
 * auth state today, so running this on every request would add cost for no
 * benefit and risks accidentally coupling unrelated routes to auth cookies.
 */
export async function proxy(request: NextRequest) {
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

export const config = {
  matcher: ["/admin/:path*"],
};
