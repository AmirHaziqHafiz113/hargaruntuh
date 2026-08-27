/**
 * Admin authorization — the ONLY code path allowed to decide whether a
 * signed-in Supabase user has HargaRuntuh admin access.
 *
 * Authentication (proven by getCurrentUser/Supabase Auth) is deliberately
 * NOT authorization here: a role is never read from a cookie payload, form
 * field, URL parameter, localStorage, or Supabase user metadata. The only
 * source of truth is a matching, active row in `public.admin_users` (see
 * supabase/migrations/0006_admin_auth.sql), read through `supabaseAdmin`
 * because that table has no public read policy at all.
 */

import "server-only";

import { redirect } from "next/navigation";
import { cache } from "react";

import { supabaseAdmin } from "@/lib/supabase-admin";

import { getCurrentUser } from "./session";
import type { AdminIdentity, AdminRole } from "./types";

interface AdminUserRow {
  role: AdminRole;
  is_active: boolean;
}

/**
 * The current user's admin authorization, or null when they are not
 * authenticated at all, or ARE authenticated but have no active row in
 * `admin_users`. A lookup failure also resolves to null (logged
 * server-side) rather than throwing — "can't confirm you're an admin"
 * and "you're not an admin" must fail the exact same safe way.
 *
 * Wrapped in `React.cache()` so a layout and a page that both need this
 * within the same request share one `admin_users` lookup.
 */
export const getCurrentAdmin = cache(async (): Promise<AdminIdentity | null> => {
  const user = await getCurrentUser();

  if (!user) {
    return null;
  }

  const { data, error } = await supabaseAdmin
    .from("admin_users")
    .select("role, is_active")
    .eq("user_id", user.id)
    .maybeSingle();

  if (error) {
    console.error("[auth] admin_users lookup failed:", error.message);

    return null;
  }

  const row = data as AdminUserRow | null;

  if (!row || !row.is_active) {
    return null;
  }

  return { userId: user.id, email: user.email, role: row.role };
});

/**
 * Call at the top of every protected /admin server layout/page.
 *
 * - Not authenticated at all -> redirect to /admin/login.
 * - Authenticated but not an active admin -> redirect to
 *   /admin/login?denied=1, a safe, generic denial that never states WHY, and
 *   never implies anything about whether some OTHER email is an admin.
 * - Active admin -> returns their identity.
 */
export async function requireAdmin(): Promise<AdminIdentity> {
  const user = await getCurrentUser();

  if (!user) {
    redirect("/admin/login");
  }

  const admin = await getCurrentAdmin();

  if (!admin) {
    redirect("/admin/login?denied=1");
  }

  return admin;
}
