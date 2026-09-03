"use server";

/**
 * The ONE "Scan" admin action (Step 0 Part 3) — replaces the old separate
 * "Discover Site" + "Find Deal Pages" admin actions for normal use. Used
 * both by AddRetailerButton (automatic post-create scan, Part 2) and
 * ScanNowButton (manual rescan/repair, Part 3). Delegates entirely to
 * src/operations/retailers/scan.ts's scanRetailerForDeals — this file only
 * owns requireAdmin()/revalidation/presentation, same split as every other
 * admin action in this codebase.
 */

import { refresh, revalidatePath } from "next/cache";

import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { scanRetailerForDeals } from "@/operations/retailers/scan";

import type { ScanRetailerActionState } from "./scan-types";

const NOT_FOUND: ScanRetailerActionState = { status: "error", message: "Source not found." };
const NOT_WEB_CRAWL: ScanRetailerActionState = { status: "error", message: "This source is not a website source." };
const INVALID_CONFIG: ScanRetailerActionState = {
  status: "error",
  message: "This source's website configuration is incomplete.",
};
const GENERIC_ERROR: ScanRetailerActionState = { status: "error", message: "Scan failed. Please try again." };

function revalidateSources(sourceId: string): void {
  revalidatePath("/admin");
  revalidatePath("/admin/sources");
  revalidatePath(`/admin/sources/${sourceId}/discovery`);
  refresh();
}

function aiUnavailableMessage(reason: string): string {
  if (reason === "not_configured") {
    return "Automatic AI scanning could not complete (DeepSeek is not configured). You can retry Scan Now later.";
  }

  return `Automatic AI scanning could not complete (${reason}). You can retry Scan Now later.`;
}

export async function scanRetailerForDealsAction(
  sourceId: string,
  _prevState: ScanRetailerActionState,
  _formData: FormData
): Promise<ScanRetailerActionState> {
  await requireAdmin();

  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  const outcome = await scanRetailerForDeals(sourceId);

  switch (outcome.status) {
    case "not_found":
      return NOT_FOUND;
    case "not_web_crawl":
      return NOT_WEB_CRAWL;
    case "invalid_configuration":
      return INVALID_CONFIG;
    case "error":
      return GENERIC_ERROR;
    case "ai_unavailable": {
      revalidateSources(sourceId);

      return {
        status: "ai_unavailable",
        message: aiUnavailableMessage(outcome.reason),
        pagesDiscovered: outcome.discovery.pagesDiscovered,
      };
    }
    case "ok": {
      revalidateSources(sourceId);

      return {
        status: "ok",
        summary: {
          pagesDiscovered: outcome.result.discovery.pagesDiscovered,
          candidatesAnalyzed: outcome.result.candidatesAnalyzed,
          candidatesDeferred: outcome.result.candidatesDeferred,
          dealPagesRegistered: outcome.result.dealPagesRegistered,
          verdicts: outcome.result.verdicts,
          aiProvider: outcome.result.aiProvider,
          aiModel: outcome.result.aiModel,
        },
      };
    }
  }
}
