"use server";

/**
 * "Find Deal Pages" admin action for /admin/sources (Part D/L — AI Retailer
 * Scout). Calls requireAdmin() first, same posture as discoverSiteAction/
 * addWatchUrlAction; everything else is delegated to
 * src/ai/retailer-scout/run-retailer-scout.ts, which owns loading the
 * source, running the deterministic prefilter + evidence build, calling
 * DeepSeek, and registering anything that clears every gate. This file only
 * translates the typed result into display text/counts.
 */

import { revalidatePath } from "next/cache";

import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { runRetailerScout } from "@/ai/retailer-scout/run-retailer-scout";

import type { FindDealPagesActionState } from "./scout-types";

const NOT_FOUND: FindDealPagesActionState = { status: "error", message: "Source not found." };
const NOT_WEB_CRAWL: FindDealPagesActionState = { status: "error", message: "This source is not a website source." };
const INVALID_CONFIG: FindDealPagesActionState = {
  status: "error",
  message: "This source's website configuration is incomplete.",
};
const AI_NOT_CONFIGURED: FindDealPagesActionState = {
  status: "error",
  message: "AI Retailer Scout is not configured (no DEEPSEEK_API_KEY set). Deterministic discovery and Add Watch URL still work normally.",
};
const GENERIC_ERROR: FindDealPagesActionState = { status: "error", message: "Find Deal Pages failed. Please try again." };

function revalidateAfterScout(sourceId: string): void {
  revalidatePath("/admin/sources");
  revalidatePath(`/admin/sources/${sourceId}/discovery`);
}

export async function findDealPagesAction(
  sourceId: string,
  _prevState: FindDealPagesActionState,
  _formData: FormData
): Promise<FindDealPagesActionState> {
  await requireAdmin();

  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  const outcome = await runRetailerScout(sourceId);

  switch (outcome.status) {
    case "not_found":
      return NOT_FOUND;
    case "not_web_crawl":
      return NOT_WEB_CRAWL;
    case "invalid_configuration":
      return INVALID_CONFIG;
    case "ai_not_configured":
      return AI_NOT_CONFIGURED;
    case "ai_unavailable":
      return { status: "error", message: `AI Retailer Scout is temporarily unavailable (${outcome.reason}). Please try again later.` };
    case "error":
      return GENERIC_ERROR;
    case "ok": {
      revalidateAfterScout(sourceId);

      const result = outcome.result;

      return {
        status: "ok",
        summary: {
          candidatesAnalyzed: result.candidatesAnalyzed,
          verdicts: result.verdicts,
          registered: result.registered,
          failedFinalQualification: result.failedFinalQualification,
          aiProvider: result.usage.aiProvider,
          aiModel: result.usage.aiModel,
        },
      };
    }
  }
}
