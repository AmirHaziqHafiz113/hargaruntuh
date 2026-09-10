"use server";

/**
 * Production-safe admin workflow for removing dummy/demo/test PRODUCTS
 * (see src/ingestion/dummy-product-cleanup.ts for the full identification
 * rationale and safety guarantees). Both actions here are
 * `requireAdmin()`-gated exactly like every other admin action in this
 * codebase, and delegate entirely to `runDummyProductCleanup` — no second
 * identification rule, no second archive mechanism.
 *
 * Dry Run performs zero writes (`runDummyProductCleanup({ dryRun: true })`
 * never reaches its own UPDATE branch). Apply requires a separate, explicit
 * server action call — never triggered by rendering or by the dry run
 * itself — matching this task's "show N found, then require an explicit
 * confirm click before archiving" requirement. Apply only ever archives the
 * exact product ids THIS run's own scan just re-identified — never a
 * caller-supplied id list.
 */

import { revalidatePath } from "next/cache";

import { DUMMY_PRODUCT_REASON_LABELS, runDummyProductCleanup } from "@/ingestion/dummy-product-cleanup";
import { requireAdmin } from "@/lib/auth/admin";

import type { DummyProductCleanupApplyState, DummyProductCleanupDryRunState } from "./dummy-product-cleanup-types";

/** Enough to give the admin a concrete sense of what will be archived, without dumping the entire scan onto the page. */
const MAX_EXAMPLES = 10;

export async function runDummyProductCleanupDryRunAction(
  _prevState: DummyProductCleanupDryRunState,
  _formData: FormData
): Promise<DummyProductCleanupDryRunState> {
  await requireAdmin();

  try {
    const result = await runDummyProductCleanup({ dryRun: true });

    return {
      status: "ok",
      scanned: result.scanned,
      found: result.candidates.length,
      examples: result.candidates.slice(0, MAX_EXAMPLES).map((candidate) => ({
        productName: candidate.productName,
        productSlug: candidate.productSlug,
        reasons: candidate.reasons.map((reason) => DUMMY_PRODUCT_REASON_LABELS[reason]),
      })),
    };
  } catch (error) {
    console.error("[admin-catalog] dummy product cleanup dry run threw unexpectedly:", error);

    return { status: "error", message: "Could not scan for dummy/test products right now." };
  }
}

/**
 * The only code path that actually archives a dummy/test product. Archives
 * via `products.status = 'archived'` only — never deletes, never cascades to
 * listings/deals/price_history. Running this twice in a row is safe (the
 * second run finds nothing left to archive, since archived products are
 * excluded from the scan itself).
 */
export async function applyDummyProductCleanupAction(
  _prevState: DummyProductCleanupApplyState,
  _formData: FormData
): Promise<DummyProductCleanupApplyState> {
  await requireAdmin();

  try {
    const result = await runDummyProductCleanup({ dryRun: false });

    revalidatePath("/admin/products");
    revalidatePath("/");
    revalidatePath("/products");
    revalidatePath("/deals");
    revalidatePath("/search");

    return { status: "ok", archived: result.applied, skipped: result.skipped };
  } catch (error) {
    console.error("[admin-catalog] dummy product cleanup apply threw unexpectedly:", error);

    return { status: "error", message: "Could not archive dummy/test products right now." };
  }
}
