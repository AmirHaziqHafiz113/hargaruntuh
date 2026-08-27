/**
 * Pure authorization rule for stuck-run recovery. No database — kept
 * separate from recovery.ts (which imports the Supabase client at module
 * scope) purely so this one decision can be unit tested without a live
 * client.
 */

import type { AdminRole } from "@/lib/auth/types";

/**
 * Only `super_admin` may recover a stuck run — it overrides worker
 * ownership entirely and can be wrong if the worker is not actually dead,
 * unlike Request Cancel (safe for both `admin` and `super_admin`, since it
 * only ever asks a live worker to stop). The role passed in must always
 * come from requireAdmin() itself, never a browser-supplied value — see
 * src/lib/admin/imports/actions.ts.
 */
export function isAuthorizedToRecoverStuckRun(role: AdminRole): boolean {
  return role === "super_admin";
}
