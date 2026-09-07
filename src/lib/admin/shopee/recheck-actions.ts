"use server";

/**
 * Admin server actions for active Shopee deal revalidation (task Part B).
 * Same posture as actions.ts: thin, `requireAdmin()`-gated, delegates
 * everything to src/shopee/recheck.ts and src/shopee/analyze-captured.ts —
 * no second reanalysis implementation.
 *
 * Both actions here can ONLY ever run inside an already-authenticated admin
 * browser tab (a Server Action invocation, same as every other admin
 * action in this codebase) — see recheck.ts's own doc and this feature's
 * final report for why a Chrome-extension-only, no-tab-open trigger is not
 * something this change introduces.
 */

import { revalidatePath } from "next/cache";

import { requireAdmin } from "@/lib/auth/admin";
import { analyzeCapturedShopeeFacts } from "@/shopee/analyze-captured";
import {
  recheckShopeeDeal,
  resolveShopeeManualFacts,
  summarizeShopeeDealFreshness,
  type ShopeeDealFreshnessSummary,
} from "@/shopee/recheck";
import type { RawCapturedShopeeFacts } from "@/shopee/validate-captured-facts";

import type { ShopeeRecheckActionState } from "./types";

function revalidateIfPublicSurfaceChanged(outcome: ShopeeRecheckActionState): void {
  if (outcome.status !== "result" || outcome.outcome.outcome === "UNRESOLVED") {
    return;
  }

  // Every successful outcome (UNCHANGED included) touches last_evaluated_at
  // at minimum, and a REANALYZED/MARKET_REFRESHED one can also have
  // expired/published a deal or refreshed its stored market comparison —
  // revalidate both surfaces this page's own server-rendered data and
  // /admin/deals could now disagree with, same conservative posture as
  // actions.ts (never a narrower guess at exactly what changed).
  revalidatePath("/admin/sources/shopee");

  if (outcome.outcome.outcome === "REANALYZED" || outcome.outcome.outcome === "MARKET_REFRESHED") {
    revalidatePath("/admin/deals");
  }
}

export interface RecheckShopeeDealInput {
  dealId: string;
  currentPrice: number;
  affiliateUrl: string;
}

/**
 * The primary recheck path — a cheap server-side peek (resolveShopeeManualFacts,
 * no browser tab) followed by recheckShopeeDeal's own unchanged/changed gate
 * (task section 14). Mirrors exactly how the single-link intake form already
 * tries server-side extraction first, before ever falling back to browser
 * capture.
 */
export async function recheckShopeeDealAction(input: RecheckShopeeDealInput): Promise<ShopeeRecheckActionState> {
  await requireAdmin();

  try {
    const resolved = await resolveShopeeManualFacts(input.affiliateUrl);
    const outcome = await recheckShopeeDeal({ dealId: input.dealId, currentPrice: input.currentPrice }, resolved);
    const state: ShopeeRecheckActionState = { status: "result", outcome };

    revalidateIfPublicSurfaceChanged(state);

    return state;
  } catch (error) {
    console.error("[admin-shopee] recheck threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong rechecking this deal. Please try again." };
  }
}

/**
 * Browser-capture fallback for a recheck whose cheap server-side peek came
 * back NEEDS_PRODUCT_DATA/BROWSER_RESOLUTION_REQUIRED — reuses
 * analyzeCapturedShopeeFacts VERBATIM (same trust boundary/identity
 * cross-check as the single-link capture flow), so this branch always runs
 * the full pipeline rather than the cheap fast path — an accepted,
 * documented tradeoff for the uncommon case, not a second engine.
 */
export async function recheckShopeeDealWithCapturedFactsAction(
  affiliateUrl: string,
  capture: RawCapturedShopeeFacts
): Promise<ShopeeRecheckActionState> {
  await requireAdmin();

  try {
    const result = await analyzeCapturedShopeeFacts({ affiliateUrl, capture });
    const state: ShopeeRecheckActionState = { status: "result", outcome: { outcome: "REANALYZED", result } };

    revalidateIfPublicSurfaceChanged(state);

    return state;
  } catch (error) {
    console.error("[admin-shopee] captured recheck threw unexpectedly:", error);

    return { status: "error", message: "Something went wrong rechecking the captured product. Please try again." };
  }
}

/**
 * Powers the "Shopee Deal Freshness" admin section — read-only, safe to call
 * on every page load of /admin/sources/shopee.
 */
export async function loadShopeeDealFreshnessAction(): Promise<ShopeeDealFreshnessSummary | { error: string }> {
  await requireAdmin();

  try {
    return await summarizeShopeeDealFreshness();
  } catch (error) {
    console.error("[admin-shopee] freshness summary load threw unexpectedly:", error);

    return { error: "Could not load Shopee deal freshness right now." };
  }
}
