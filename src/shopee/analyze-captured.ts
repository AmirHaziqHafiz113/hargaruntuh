/**
 * analyzeCapturedShopeeFacts — the server-side trust boundary for the
 * browser-capture bridge (task: "Browser-captured facts are NOT
 * automatically trusted").
 *
 * Used ONLY when analyzeShopeeAffiliateLink (analyze.ts) already returned
 * NEEDS_PRODUCT_DATA for this affiliate link — server-side extraction could
 * not read Shopee's client-rendered page, so the admin explicitly opened it
 * in their own browser and Cheapskit's dev-only capture extension
 * (tools/shopee-capture-extension/) read the rendered DOM instead.
 *
 * The extension's own output is treated exactly like any other untrusted
 * external input:
 *   1. the ORIGINAL affiliate URL is resolved AGAIN, from scratch, using the
 *      SAME unmodified resolve-link.ts this whole flow already relies on —
 *      never the extension's own claimed canonicalUrl;
 *   2. the server's OWN freshly-resolved shopId/itemId must exactly match
 *      what the extension captured — any mismatch is refused
 *      (CAPTURE_IDENTITY_MISMATCH), nothing is analyzed or persisted;
 *   3. every captured scalar is re-validated/re-normalized
 *      (validate-captured-facts.ts) — never trusted as already-clean;
 *   4. from there, the EXACT same deterministic filter / DealJudge /
 *      deal-write pipeline runs via runShopeeDealPipeline (analyze.ts) —
 *      no second deal-decision implementation.
 *
 * The extension never talks to this server action's database, or to any
 * database at all — it only ever hands facts to the admin's own already-
 * authenticated browser tab, which submits them through this action like
 * any other admin-initiated request.
 */

import "server-only";

import type { DealJudge } from "@/watcher/types";

import { resolveShopeeAffiliateLink, type ResolveShopeeLinkOptions } from "./resolve-link";
import type { AnalyzeShopeeLinkResult, ShopeeManualFactsWithPrice } from "./types";
import { runShopeeDealPipeline, type ShopeeDealMetadata } from "./analyze";
import { validateCapturedShopeeFacts, type RawCapturedShopeeFacts } from "./validate-captured-facts";
import { validateShopeePriceBreakdown, type RawShopeePriceBreakdown } from "./validate-price-breakdown";

export interface AnalyzeCapturedShopeeFactsInput {
  /** The SAME affiliate URL already held by the admin's form/session state — never re-typed, never taken from the captured payload. */
  affiliateUrl: string;
  capture: RawCapturedShopeeFacts;
}

export interface AnalyzeCapturedShopeeFactsOptions {
  /** Overridable for tests — see resolve-link.ts. */
  fetcher?: ResolveShopeeLinkOptions["fetcher"];
  /** Overridable for tests. Defaults to createDeepSeekDealJudge() inside runShopeeDealPipeline. */
  judge?: DealJudge;
}

export async function analyzeCapturedShopeeFacts(
  input: AnalyzeCapturedShopeeFactsInput,
  options: AnalyzeCapturedShopeeFactsOptions = {}
): Promise<AnalyzeShopeeLinkResult> {
  const affiliateUrl = input.affiliateUrl.trim();

  // Step 1: resolve the ORIGINAL affiliate URL again, from scratch. The
  // extension's own claimed shopId/itemId/canonicalUrl are never trusted as
  // identity truth on their own — only as something to CROSS-CHECK below.
  const resolution = await resolveShopeeAffiliateLink(affiliateUrl, { fetcher: options.fetcher });

  if (resolution.status === "INVALID_URL") {
    return { status: "INVALID_URL", reason: "That doesn't look like a valid URL." };
  }

  if (resolution.status === "NOT_SHOPEE") {
    return { status: "NOT_SHOPEE", reason: "That link does not resolve to a Shopee product page." };
  }

  if (resolution.status === "RESOLUTION_FAILED") {
    return { status: "RESOLUTION_FAILED", reason: resolution.reason, diagnostic: resolution.diagnostic };
  }

  // Step 3 (validated before the identity check so a structurally broken
  // payload is reported as NEEDS_PRODUCT_DATA rather than a misleading
  // identity-mismatch message).
  const validated = validateCapturedShopeeFacts(input.capture);

  if (!validated.ok) {
    return {
      status: "NEEDS_PRODUCT_DATA",
      reason: `The captured product data was incomplete or invalid: ${validated.reason}`,
      // Identity already resolved successfully above — lets the admin UI
      // offer "Capture from Shopee" again without re-submitting the link.
      shopId: resolution.shopId,
      itemId: resolution.itemId,
    };
  }

  // Step 2: identity must match EXACTLY — the server's own resolution is
  // authoritative, never the browser's.
  if (validated.value.shopId !== resolution.shopId || validated.value.itemId !== resolution.itemId) {
    return {
      status: "CAPTURE_IDENTITY_MISMATCH",
      reason:
        "The captured Shopee page did not match this affiliate link's resolved product. Re-open the link and try Capture from Shopee again.",
    };
  }

  // Step 4 (task Part A): the product-page Price Breakdown popup, when
  // captured, is the PREFERRED reference-price evidence — it PROVES a
  // genuine Product Discount rather than merely a struck-through display
  // price. Absent entirely (the extension never attaches this field unless
  // its own `originalPrice` was readable) -> fall back to the plain
  // currentPrice/referencePrice above, unchanged from before this feature.
  // Present but arithmetically broken on re-validation -> reported directly,
  // NEVER silently downgraded to the fallback (a captured-but-broken
  // breakdown is a data-integrity problem worth surfacing, not hiding).
  let currentPrice = validated.value.currentPrice;
  let referencePrice = validated.value.referencePrice;
  let dealMetadata: ShopeeDealMetadata | undefined;

  if (input.capture.priceBreakdown !== undefined && input.capture.priceBreakdown !== null) {
    const breakdown = validateShopeePriceBreakdown(input.capture.priceBreakdown as RawShopeePriceBreakdown);

    if (!breakdown.ok) {
      return {
        status: breakdown.code,
        reason: breakdown.reason,
        // Identity already resolved successfully above (same convention as
        // every other NEEDS_PRODUCT_DATA return in this file) — lets the
        // admin UI offer "Capture from Shopee" again without re-submitting
        // the link.
        ...(breakdown.code === "NEEDS_PRODUCT_DATA" ? { shopId: resolution.shopId, itemId: resolution.itemId } : {}),
      };
    }

    // marketplaceBasePrice (never conditionalCheckoutPrice) is the FACTUAL
    // deal-evidence price — see validate-price-breakdown.ts's own doc for
    // why (the Razer worked example: RM649 -> RM92.91, not the
    // voucher-conditional RM88.91).
    currentPrice = breakdown.value.marketplaceBasePrice;
    referencePrice = breakdown.value.marketplaceReferencePrice;
    dealMetadata = {
      evidenceSource: "price_breakdown",
      voucherPrice: breakdown.value.conditionalCheckoutPrice,
      voucherSavings: breakdown.value.conditionalVoucherSavings,
    };
  }

  const facts: ShopeeManualFactsWithPrice = {
    marketplace: "shopee",
    itemId: resolution.itemId,
    shopId: resolution.shopId,
    title: validated.value.title,
    // The server's OWN resolved URL is the canonical identity URL — never
    // the extension's claimed canonicalUrl, which is discarded once
    // identity is confirmed.
    canonicalUrl: resolution.finalUrl,
    // The admin's original link, preserved verbatim.
    affiliateUrl,
    imageUrl: validated.value.imageUrl,
    currentPrice,
    referencePrice,
    currency: validated.value.currency,
    availability: validated.value.availability,
    shopName: null,
  };

  return runShopeeDealPipeline(facts, { judge: options.judge, dealMetadata });
}
