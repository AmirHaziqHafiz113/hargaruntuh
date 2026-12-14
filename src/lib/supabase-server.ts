import "server-only";

import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

import { requireEnv } from "@/lib/env";
import { meteredFetch } from "@/lib/observability/request-meter";

const supabaseUrl = requireEnv(
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  "NEXT_PUBLIC_SUPABASE_URL"
);
const supabasePublishableKey = requireEnv(
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"
);

/**
 * Supabase Auth client for Server Components, Server Actions and Route
 * Handlers. Reads/writes the session via request cookies (through
 * `@supabase/ssr`) using the same publishable key/URL as the plain data
 * client (src/lib/supabase.ts) — never `SUPABASE_SECRET_KEY`. Session
 * cookies are not a secret credential in the same sense; they identify a
 * browser's own logged-in session, which is exactly what this client is
 * for.
 *
 * A NEW client must be created per request (never module-level/shared,
 * unlike src/lib/supabase.ts and src/lib/supabase-admin.ts) — it is bound to
 * that one request's cookie jar.
 *
 * `setAll` is wrapped in try/catch: Server Components are not allowed to set
 * cookies at all (Next.js throws if you try) — expected and safe to ignore
 * here, since a read-only session check in a Server Component has nothing
 * new to persist. What DOES need to persist a refreshed session is
 * src/proxy.ts, which runs before every /admin request and can actually
 * write the response — see its own doc comment.
 */
export async function createSupabaseServerClient() {
  const cookieStore = await cookies();

  return createServerClient(supabaseUrl, supabasePublishableKey, {
    // Counted by the per-invocation request meter (requireAdmin's auth lookup) — see request-meter.ts.
    global: { fetch: meteredFetch },
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, options);
          }
        } catch {
          // Called from a Server Component — see the function doc above.
        }
      },
    },
  });
}
