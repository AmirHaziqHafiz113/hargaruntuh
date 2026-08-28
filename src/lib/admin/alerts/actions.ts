"use server";

/**
 * Admin price-alert server actions for /admin/alerts.
 *
 * Each action independently calls requireAdmin() — the (protected) route
 * group's layout already gates the PAGE, but a Server Action is its own
 * entry point. Same prelude shape as src/lib/admin/social/actions.ts:
 * authorize, validate the id shape, fetch FRESH state, validate the
 * transition against that fresh state (never a hidden form field), apply a
 * conditionally-guarded update.
 *
 * Deliberately does NOT expose a "confirm this alert on the visitor's
 * behalf" action — this task's own "do NOT let admin arbitrarily confirm a
 * user's email unless there is a legitimate support workflow" rule. No such
 * workflow exists yet, so no such action exists yet either.
 */

import { revalidatePath } from "next/cache";

import { isAdminAlertActionAllowed, nextStatusForAdminAlertAction, type AdminAlertAction } from "@/alerts/lifecycle";
import { isValidUuid } from "@/alerts/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { supabaseAdmin } from "@/lib/supabase-admin";

import { loadAlertEmailForDetail, loadAlertForModeration, type AlertModerationContext } from "./queries";
import type { AlertActionState, RevealEmailState } from "./types";

const NOT_FOUND: AlertActionState = { status: "error", message: "Makluman tidak dijumpai." };
const NOT_ALLOWED: AlertActionState = { status: "error", message: "Tindakan tidak dibenarkan untuk status semasa." };
const CONFLICT: AlertActionState = {
  status: "error",
  message: "Rekod telah berubah sejak halaman dimuatkan. Sila muat semula.",
};
const SAVE_FAILED: AlertActionState = { status: "error", message: "Perubahan gagal disimpan." };
const OK: AlertActionState = { status: "ok" };

type Loaded = { ok: true; context: AlertModerationContext } | { ok: false; state: AlertActionState };

async function loadAndAuthorize(id: string): Promise<Loaded> {
  await requireAdmin();

  if (!isValidUuid(id)) {
    return { ok: false, state: NOT_FOUND };
  }

  const context = await loadAlertForModeration(id);

  if (!context) {
    return { ok: false, state: NOT_FOUND };
  }

  return { ok: true, context };
}

function revalidateAlertSurfaces(): void {
  revalidatePath("/admin/alerts");
}

function makeAdminAlertTransitionAction(action: AdminAlertAction) {
  return async function transitionAction(
    id: string,
    _prevState: AlertActionState,
    _formData: FormData
  ): Promise<AlertActionState> {
    const loaded = await loadAndAuthorize(id);

    if (!loaded.ok) {
      return loaded.state;
    }

    if (!isAdminAlertActionAllowed(loaded.context.status, action)) {
      return NOT_ALLOWED;
    }

    const { data, error } = await supabaseAdmin
      .from("price_alerts")
      .update({ status: nextStatusForAdminAlertAction(action), updated_at: new Date().toISOString() })
      .eq("id", loaded.context.id)
      .eq("status", loaded.context.status)
      .select("id");

    if (error) {
      console.error("[admin-alerts] update failed:", error.message);

      return SAVE_FAILED;
    }

    if (!data || data.length === 0) {
      return CONFLICT;
    }

    revalidateAlertSurfaces();

    return OK;
  };
}

export const pauseAlert = makeAdminAlertTransitionAction("pause");
export const resumeAlert = makeAdminAlertTransitionAction("resume");
export const unsubscribeAlertByAdmin = makeAdminAlertTransitionAction("unsubscribe");

/**
 * The explicit detail-view lookup for a full, unmasked email — never
 * exposed by the main table query (src/lib/admin/alerts/queries.ts's
 * getAdminAlertsPage always masks it). An admin must deliberately click
 * "reveal" per row; nothing shows the raw address by default.
 */
export async function revealAlertEmail(
  id: string,
  _prevState: RevealEmailState,
  _formData: FormData
): Promise<RevealEmailState> {
  await requireAdmin();

  if (!isValidUuid(id)) {
    return { status: "error", message: "Makluman tidak dijumpai." };
  }

  const email = await loadAlertEmailForDetail(id);

  if (email === null) {
    return { status: "error", message: "Makluman tidak dijumpai." };
  }

  return { status: "ok", email };
}
