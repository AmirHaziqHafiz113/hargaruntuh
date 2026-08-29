"use server";

/**
 * Admin server actions for /admin/operations — acknowledgement only (task
 * section 8). No incident assignment/escalation, no deleting event history:
 * an event row is never deleted or have its factual fields rewritten here,
 * only `acknowledged_at`/`acknowledged_by` are ever set, and only once.
 *
 * Each action independently calls requireAdmin() — same prelude shape as
 * src/lib/admin/social/actions.ts: authorize, validate input shape, fresh
 * read where useful, conditional/guarded write.
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { applyOperationalEventFilters } from "./queries";
import { parseAdminOperationalEventFilters } from "./filters";
import type { AdminOperationsActionState } from "./types";
import { isValidUuid } from "./validation";

const NOT_FOUND: AdminOperationsActionState = { status: "error", message: "Peristiwa tidak dijumpai." };
const SAVE_FAILED: AdminOperationsActionState = { status: "error", message: "Perubahan gagal disimpan." };
const OK: AdminOperationsActionState = { status: "ok" };

function revalidateOperationsSurfaces(): void {
  revalidatePath("/admin/operations");
}

/**
 * Acknowledges exactly one event. Guarded by `.is("acknowledged_at", null)`
 * so a racing acknowledgement (this admin double-clicking, or a second
 * admin acting at the same moment) can never overwrite the first
 * acknowledgement's `acknowledged_by`/`acknowledged_at`. If the guard
 * matches zero rows, a follow-up read distinguishes "doesn't exist" from
 * "already acknowledged" — the latter is reported as success (OK), since
 * the admin's actual goal — this event being acknowledged — is already
 * true.
 */
export async function acknowledgeOperationalEvent(
  id: string,
  _prevState: AdminOperationsActionState,
  _formData: FormData
): Promise<AdminOperationsActionState> {
  const admin = await requireAdmin();

  if (!isValidUuid(id)) {
    return NOT_FOUND;
  }

  const { data, error } = await supabaseAdmin
    .from("operational_events")
    .update({ acknowledged_at: new Date().toISOString(), acknowledged_by: admin.userId })
    .eq("id", id)
    .is("acknowledged_at", null)
    .select("id");

  if (error) {
    console.error("[admin-operations] acknowledge update failed:", error.message);

    return SAVE_FAILED;
  }

  if (data && data.length > 0) {
    revalidateOperationsSurfaces();

    return OK;
  }

  const { data: existing, error: lookupError } = await supabaseAdmin
    .from("operational_events")
    .select("id")
    .eq("id", id)
    .maybeSingle();

  if (lookupError) {
    console.error("[admin-operations] acknowledge follow-up lookup failed:", lookupError.message);

    return SAVE_FAILED;
  }

  return existing ? OK : NOT_FOUND;
}

/**
 * Marks every event currently matching the page's active filters as
 * acknowledged, in one UPDATE — always scoped to unacknowledged rows only
 * (`.is("acknowledged_at", null)`, independent of whatever the `acknowledged`
 * filter itself says), so this can never re-stamp an already-acknowledged
 * row's `acknowledged_by`/`acknowledged_at` and lose who actually first
 * acknowledged it.
 *
 * Deliberately simplified vs. the full page query (task's own "if
 * safe/simple" permission): the free-text search filter is NOT honored here
 * — bulk-acknowledging based on a fuzzy, candidate-id-based text match is a
 * meaningfully bigger blast radius than acknowledging by the structured
 * filters (severity/type/source/time range), so a search is intentionally
 * ignored for this action rather than silently broadened.
 */
export async function acknowledgeAllFilteredOperationalEvents(
  _prevState: AdminOperationsActionState,
  formData: FormData
): Promise<AdminOperationsActionState> {
  const admin = await requireAdmin();

  const raw: Record<string, string> = {};
  for (const key of ["severity", "eventType", "sourceId", "acknowledged", "timeRange"]) {
    const value = formData.get(key);

    if (typeof value === "string" && value.length > 0) {
      raw[key] = value;
    }
  }

  const filters = parseAdminOperationalEventFilters(raw);

  let query = supabaseAdmin.from("operational_events").update({
    acknowledged_at: new Date().toISOString(),
    acknowledged_by: admin.userId,
  });

  query = applyOperationalEventFilters(query, filters, null);
  query = query.is("acknowledged_at", null);

  const { data, error } = await query.select("id");

  if (error) {
    console.error("[admin-operations] acknowledge-all update failed:", error.message);

    return SAVE_FAILED;
  }

  revalidateOperationsSurfaces();

  return { status: "ok", acknowledgedCount: (data ?? []).length };
}
