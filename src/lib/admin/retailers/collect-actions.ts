"use server";

/**
 * "Collect Products" admin Server Action for a Website source.
 *
 * Deliberately thin and fast: validates the id, delegates to
 * requestProductCollection() (src/operations/retailers/collect-runner.ts),
 * and returns immediately with a "queued" state — it never waits for a
 * single retailer page fetch. See that module's doc for why: this action
 * used to run the full collection synchronously here, which could take
 * minutes and risked a Cloudflare Worker request timeout.
 */

import { revalidatePath } from "next/cache";

import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { requestProductCollection } from "@/operations/retailers/collect-runner";

import type { CollectProductsActionState } from "./collect-types";

const NOT_FOUND: CollectProductsActionState = { status: "error", message: "Source not found." };
const NOT_WEB_CRAWL: CollectProductsActionState = {
  status: "error",
  message: "This source is not a Website source.",
};
const INVALID_CONFIG: CollectProductsActionState = {
  status: "error",
  message: "This source's configuration is incomplete.",
};
const NO_PRODUCTS_DISCOVERED: CollectProductsActionState = {
  status: "error",
  message: 'No product pages have been discovered yet — run "Discover Deals" first.',
};
const MARKETPLACE_MISSING: CollectProductsActionState = {
  status: "error",
  message: "This source has no marketplace configured.",
};
const GENERIC_ERROR: CollectProductsActionState = {
  status: "error",
  message: "Could not queue collection. Please try again.",
};

/** A newly queued row changes source/import listings immediately; the run itself completes later in the background and its own admin surfaces (already reused, not new) reflect that on their own next load. */
function revalidateAfterQueueing(): void {
  revalidatePath("/admin");
  revalidatePath("/admin/imports");
  revalidatePath("/admin/sources");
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

  const outcome = await requestProductCollection(sourceId);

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
    case "already_queued":
      return { status: "already_queued", importRunId: outcome.importRunId };
    case "queued":
      revalidateAfterQueueing();

      return { status: "queued", importRunId: outcome.importRunId };
  }
}
