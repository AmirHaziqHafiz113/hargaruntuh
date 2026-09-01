"use server";

/**
 * "Add Retailer" admin action for /admin/sources (Promo Discovery Phase 1).
 *
 * Calls requireAdmin() first, same rule as every other action in this admin
 * area — the (protected) route group's layout gates the PAGE, but a Server
 * Action is its own entry point. Everything else is delegated to
 * src/operations/retailers/onboard.ts, which owns validation, identity
 * resolution, and the actual writes; this file only translates browser
 * FormData into that call and its typed result into display text.
 *
 * -----------------------------------------------------------------------------
 * revalidatePath alone is NOT enough on an always-dynamic page — read before
 * removing the refresh() call below
 * -----------------------------------------------------------------------------
 * This was the real cause of "a newly-added retailer didn't show up in
 * Sources": `revalidatePath` (vinext's next/cache shim) invalidates a
 * CACHED render for the given path/tag — but /admin/sources is rendered
 * under `export const dynamic = "force-dynamic"` (the (protected) layout),
 * so it was never cached in the first place, and invalidating a
 * non-existent cache entry has no visible effect on the browser's
 * currently-mounted page. `refresh()` (also from next/cache) is the
 * SEPARATE primitive that actually triggers the client router to re-fetch
 * and show the current route's fresh data immediately — vinext's own shim
 * doc: "calling refresh() inside a Server Action triggers a client-side
 * router refresh so the user immediately sees updated data." Without it, a
 * successful "created" result was correctly written to the database and
 * the admin's request also correctly returned "ok", but nothing told the
 * already-rendered /admin/sources page to re-render with it — only a hard
 * browser reload (which re-runs the force-dynamic page from scratch
 * regardless) would ever have shown the new row. `revalidatePath` is kept
 * alongside it because it is still correct/needed for any OTHER page that
 * might cache data derived from this path in the future.
 */

import { refresh, revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { onboardRetailer } from "@/operations/retailers/onboard";

import { type AddRetailerActionState } from "./types";

const GENERIC_ERROR: AddRetailerActionState = {
  status: "error",
  message: "Could not add retailer. Please try again.",
};

function revalidateAfterOnboarding(): void {
  revalidatePath("/admin");
  revalidatePath("/admin/sources");
  refresh();
}

export async function addRetailerAction(
  _prevState: AddRetailerActionState,
  formData: FormData
): Promise<AddRetailerActionState> {
  await requireAdmin();

  const rawName = formData.get("name");
  const rawRootUrl = formData.get("rootUrl");

  const result = await onboardRetailer({
    name: typeof rawName === "string" ? rawName : "",
    rootUrl: typeof rawRootUrl === "string" ? rawRootUrl : "",
  });

  switch (result.status) {
    case "created":
      revalidateAfterOnboarding();

      return {
        status: "ok",
        message: `${result.dataSourceName} added.`,
        dataSourceId: result.dataSourceId,
      };
    case "already_exists":
      return { status: "ok", message: "Retailer already exists.", dataSourceId: null };
    case "invalid":
    case "conflict":
      return { status: "error", message: result.reason };
    case "error":
      return GENERIC_ERROR;
  }
}
