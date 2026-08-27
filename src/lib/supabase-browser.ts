import { createBrowserClient } from "@supabase/ssr";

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
 * Supabase Auth client for CLIENT COMPONENTS. Same publishable key/URL as
 * the plain data client (src/lib/supabase.ts), but session-aware: it
 * persists the Auth session via cookies (through `@supabase/ssr`) so a
 * server-rendered page reads the exact same session
 * src/lib/supabase-server.ts sees — never `SUPABASE_SECRET_KEY`, which this
 * file cannot reach at all (no `NEXT_PUBLIC_` prefix means it is never
 * bundled into client code in the first place).
 *
 * Not used by today's /admin/login or logout — both are implemented as
 * Server Actions (see src/lib/auth/actions.ts) with no client JS at all.
 * This factory exists as the foundation for future admin UI that genuinely
 * needs a client-side auth call, rather than being introduced ad hoc later.
 */
export function createSupabaseBrowserClient() {
  return createBrowserClient(supabaseUrl, supabasePublishableKey);
}
