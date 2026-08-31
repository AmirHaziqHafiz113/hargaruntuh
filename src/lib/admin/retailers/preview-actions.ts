"use server";

/**
 * "Preview Products" admin action for /admin/sources/[id]/discovery
 * (Promo Discovery Phase 3). Calls requireAdmin() first — the (protected)
 * route group's layout gates the PAGE, but a Server Action is its own
 * entry point. Everything else is delegated to
 * src/operations/retailers/preview-runner.ts, which owns loading the
 * source/marketplace and running the collector; this file only translates
 * its typed result into a safe display shape.
 *
 * No `revalidatePath()` call anywhere here — this action never writes
 * anything an admin surface could show differently afterward (task item
 * 16: no products/listings/price_history/deals/social_posts row is ever
 * touched by this call chain).
 */

import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { runProductPreview } from "@/operations/retailers/preview-runner";

import type { AdminProductPreviewRow, PreviewProductsActionState } from "./preview-types";

const NOT_FOUND: PreviewProductsActionState = { status: "error", message: "Source not found." };
const NOT_WEB_CRAWL: PreviewProductsActionState = { status: "error", message: "This source is not a website source." };
const INVALID_CONFIG: PreviewProductsActionState = {
  status: "error",
  message: "This source's website configuration is incomplete.",
};
const MARKETPLACE_MISSING: PreviewProductsActionState = {
  status: "error",
  message: "This retailer's marketplace record could not be found.",
};
const GENERIC_ERROR: PreviewProductsActionState = { status: "error", message: "Preview failed. Please try again." };

export async function previewProductsAction(
  sourceId: string,
  _prevState: PreviewProductsActionState,
  _formData: FormData
): Promise<PreviewProductsActionState> {
  await requireAdmin();

  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  const outcome = await runProductPreview(sourceId);

  switch (outcome.status) {
    case "not_found":
      return NOT_FOUND;
    case "not_web_crawl":
      return NOT_WEB_CRAWL;
    case "invalid_configuration":
      return INVALID_CONFIG;
    case "marketplace_missing":
      return MARKETPLACE_MISSING;
    case "error":
      return GENERIC_ERROR;
    case "ok": {
      const rows: AdminProductPreviewRow[] = outcome.result.items.map((item) => ({
        discoveredPageId: item.discoveredPageId,
        pageUrl: item.pageUrl,
        status: item.status,
        discoveryPageType: item.discoveryPageType,
        discoveryConfidence: item.discoveryConfidence,
        productOutcome: item.productOutcome,
        confirmationConfidence: item.confirmationConfidence,
        confirmationEvidence: item.confirmationEvidence,
        priceObservable: item.priceObservable,
        currentPrice: item.currentPrice,
        referencePrice: item.referencePrice,
        currency: item.currency,
        priceReason: item.priceReason,
        title: item.title,
        identity: item.identity,
        sku: item.sku,
        availability: item.availability,
        extractionMethod: item.extractionMethod,
        ingestionReady: item.ingestionReady,
        message: item.message,
      }));

      return {
        status: "ok",
        rows,
        summary: {
          totalEligiblePages: outcome.result.totalEligiblePages,
          previewedCount: outcome.result.items.length,
          confirmedCount: outcome.result.items.filter((item) => item.productOutcome === "confirmed_product").length,
          probableCount: outcome.result.items.filter((item) => item.productOutcome === "probable_product").length,
          ingestionReadyCount: outcome.result.items.filter((item) => item.ingestionReady).length,
        },
      };
    }
  }
}
