"use server";

/**
 * "Collect Products" admin action for /admin/sources (Promo Discovery
 * Phase 4 — task item 6). Calls requireAdmin() first — the (protected)
 * route group's layout gates the PAGE, but a Server Action is its own
 * entry point. Everything else is delegated to
 * src/operations/retailers/collect-runner.ts, which owns loading the
 * source/marketplace, running the preview pass for the summary, and
 * running the REAL ingestion pass through the existing pipeline; this
 * file only translates its typed result into a safe display shape.
 *
 * Revalidates the same admin surfaces run-source-triggered actions
 * already revalidate (src/lib/admin/imports/actions.ts) — a real
 * ingestion pass here can create/update products/listings/price_history
 * exactly like any other source's "Run Now".
 */

import { revalidatePath } from "next/cache";

import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { runProductCollection } from "@/operations/retailers/collect-runner";

import type { CollectProductsActionState } from "./collect-types";

const NOT_FOUND: CollectProductsActionState = { status: "error", message: "Source not found." };
const NOT_WEB_CRAWL: CollectProductsActionState = { status: "error", message: "This source is not a website source." };
const INVALID_CONFIG: CollectProductsActionState = {
  status: "error",
  message: "This source's website configuration is incomplete.",
};
const NO_PRODUCTS_DISCOVERED: CollectProductsActionState = {
  status: "error",
  message: "No product pages have been discovered yet — run Discover Site first.",
};
const MARKETPLACE_MISSING: CollectProductsActionState = {
  status: "error",
  message: "This retailer's marketplace record could not be found.",
};
const GENERIC_ERROR: CollectProductsActionState = { status: "error", message: "Collection failed. Please try again." };

function revalidateAfterCollection(): void {
  revalidatePath("/admin");
  revalidatePath("/admin/imports");
  revalidatePath("/admin/sources");
  revalidatePath("/admin/products");
  revalidatePath("/admin/listings");
}

export async function collectProductsAction(
  sourceId: string,
  _prevState: CollectProductsActionState,
  _formData: FormData
): Promise<CollectProductsActionState> {
  await requireAdmin();

  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  const outcome = await runProductCollection(sourceId);

  switch (outcome.status) {
    case "not_found":
      return NOT_FOUND;
    case "not_web_crawl":
      return NOT_WEB_CRAWL;
    case "invalid_configuration":
      return INVALID_CONFIG;
    case "no_products_discovered":
      return NO_PRODUCTS_DISCOVERED;
    case "marketplace_missing":
      return MARKETPLACE_MISSING;
    case "error":
      return GENERIC_ERROR;
    case "ok": {
      revalidateAfterCollection();

      const { summary, ingestion } = outcome;
      const ingested = ingestion.status === "ok" ? ingestion.created + ingestion.updated : 0;

      return {
        status: "ok",
        summary: {
          pagesChecked: summary.pagesChecked,
          confirmedProducts: summary.confirmedProducts,
          priceObservable: summary.priceObservable,
          skippedNoPrice: summary.skippedNoPrice,
          extractionFailures: summary.extractionFailures,
          errors: summary.errors + (ingestion.status === "error" ? 1 : 0),
          ingested,
          qualityFlagged: summary.qualityFlagged,
          qualityReason: summary.qualityReason,
        },
      };
    }
  }
}
