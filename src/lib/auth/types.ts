/**
 * Pure types for the admin auth foundation. No database, no network.
 */

/** Mirrors admin_users_role_check in supabase/migrations/0006_admin_auth.sql. */
export type AdminRole = "admin" | "super_admin";

/**
 * A verified, currently-authorized admin identity — the return value of
 * getCurrentAdmin()/requireAdmin() (src/lib/auth/admin.ts). Never
 * constructed from anything other than a trusted server-side `admin_users`
 * lookup: not from a cookie payload, form field, URL parameter, or
 * localStorage.
 */
export interface AdminIdentity {
  userId: string;
  email: string | null;
  role: AdminRole;
}
