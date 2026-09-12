"use server";

/**
 * Admin server actions for the Shopee Priority Refresh Queue's browser
 * runner (task: "FINALIZE SHOPEE REFRESH AUTOMATION"). Thin, requireAdmin()-
 * gated, delegates entirely to src/shopee/refresh-queue.ts — no second
 * failure/backoff implementation.
 *
 * Completion on SUCCESS never needs an action here at all: it already
 * happens automatically, server-side, inside runShopeeDealPipeline
 * (src/shopee/analyze.ts) the moment analyzeShopeeLinkForQueueAction /
 * analyzeCapturedShopeeLinkAction persist a fresh observation — the exact
 * same existing actions the refresh runner calls to actually process a
 * Shopee URL. This file only covers the one case that pipeline can't
 * signal on its own: a capture/analysis attempt that never reached a
 * successful observation at all.
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { recordShopeeRefreshFailure, type ShopeeRefreshFailureKind } from "@/shopee/refresh-queue";

export async function recordShopeeRefreshFailureAction(listingId: string, kind: ShopeeRefreshFailureKind): Promise<void> {
  await requireAdmin();

  if (typeof listingId !== "string" || listingId.length === 0) {
    return;
  }

  try {
    await recordShopeeRefreshFailure(listingId, kind);
  } catch (error) {
    console.error("[admin-shopee-refresh-queue] recordShopeeRefreshFailureAction threw unexpectedly:", error);
  }

  revalidatePath("/admin/sources/shopee");
}
