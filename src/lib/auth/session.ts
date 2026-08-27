/**
 * Supabase Auth session reads for Server Components/Actions/Route Handlers.
 * Says nothing about admin access — see src/lib/auth/admin.ts for that.
 */

import "server-only";

import { cache } from "react";

import { createSupabaseServerClient } from "@/lib/supabase-server";

export interface CurrentUser {
  id: string;
  email: string | null;
}

/**
 * The currently authenticated Supabase Auth user, or null.
 *
 * Uses `getUser()`, never `getSession()`: `getUser()` revalidates the token
 * against the Supabase Auth server itself, where `getSession()` only
 * decodes whatever the cookie already claims — a distinction that matters
 * specifically because this result gates admin access (see
 * src/lib/auth/admin.ts).
 *
 * Wrapped in `React.cache()` so multiple calls within the same request
 * (e.g. a layout AND a page both calling requireAdmin()) share one Auth
 * round trip instead of repeating it.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const supabase = await createSupabaseServerClient();
  const { data, error } = await supabase.auth.getUser();

  if (error || !data.user) {
    return null;
  }

  return { id: data.user.id, email: data.user.email ?? null };
});
