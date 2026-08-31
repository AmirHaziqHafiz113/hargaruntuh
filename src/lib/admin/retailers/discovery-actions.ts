"use server";

/**
 * "Discover Site" admin action for /admin/sources (Promo Discovery Phase
 * 2). Calls requireAdmin() first — the (protected) route group's layout
 * gates the PAGE, but a Server Action is its own entry point. Everything
 * else is delegated to src/operations/retailers/discovery-runner.ts, which
 * owns loading the source, validating it, and running discovery; this file
 * only translates its typed result into display text/counts.
 */

import { revalidatePath } from "next/cache";

import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { runRetailerDiscovery } from "@/operations/retailers/discovery-runner";

import type { DiscoverSiteActionState } from "./discovery-types";

const NOT_FOUND: DiscoverSiteActionState = { status: "error", message: "Source not found." };
const NOT_WEB_CRAWL: DiscoverSiteActionState = { status: "error", message: "This source is not a website source." };
const INVALID_CONFIG: DiscoverSiteActionState = {
  status: "error",
  message: "This source's website configuration is incomplete.",
};
const GENERIC_ERROR: DiscoverSiteActionState = { status: "error", message: "Discovery failed. Please try again." };

function revalidateAfterDiscovery(sourceId: string): void {
  revalidatePath("/admin/sources");
  revalidatePath(`/admin/sources/${sourceId}/discovery`);
}

export async function discoverSiteAction(
  sourceId: string,
  _prevState: DiscoverSiteActionState,
  _formData: FormData
): Promise<DiscoverSiteActionState> {
  await requireAdmin();

  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  const outcome = await runRetailerDiscovery(sourceId);

  switch (outcome.status) {
    case "not_found":
      return NOT_FOUND;
    case "not_web_crawl":
      return NOT_WEB_CRAWL;
    case "invalid_configuration":
      return INVALID_CONFIG;
    case "error":
      return GENERIC_ERROR;
    case "ok": {
      revalidateAfterDiscovery(sourceId);

      const result = outcome.result;

      return {
        status: "ok",
        summary: {
          pagesFound: result.pagesDiscovered,
          productCandidates: result.productCandidates,
          categoryCandidates: result.categoryCandidates,
          saleCandidates: result.saleCandidates,
          blocked: result.blockedByRobots,
          errorCount: result.errors.length,
        },
      };
    }
  }
}
