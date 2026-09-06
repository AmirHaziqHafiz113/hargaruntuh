/**
 * analyzeCapturedShopeeFacts — the server-side trust boundary for the
 * browser-capture bridge (task: "Browser-captured facts are NOT
 * automatically trusted").
 *
 * Used in TWO situations, both driven entirely by what
 * analyzeShopeeAffiliateLink (analyze.ts) already returned for this
 * affiliate link:
 *
 *   VERIFIED_IDENTITY_CAPTURE — analyze.ts returned NEEDS_PRODUCT_DATA:
 *     the server's OWN resolver already confirmed shopId/itemId, but
 *     server-side extraction couldn't read Shopee's client-rendered page
 *     facts. The admin's browser capture is only trusted once it AGREES
 *     with that already-known identity.
 *
 *   DISCOVER_IDENTITY_CAPTURE — analyze.ts returned BROWSER_RESOLUTION_REQUIRED:
 *     the server's redirect-following resolved to a real Shopee page but
 *     could not identify a product at all (e.g. a category/landing page
 *     carrying only affiliate-attribution query state). The admin's own
 *     browser followed the ORIGINAL affiliate URL through Shopee's normal
 *     SPA flow and landed on a genuine product page; the extension read
 *     shopId/itemId from THAT page's URL. Since the server never had a
 *     prior identity to compare against, trust instead comes from
 *     independently re-parsing the captured page's OWN final URL
 *     server-side (parseShopeeProductIdentityFromUrl) and requiring it to
 *     agree EXACTLY with what the extension separately derived — two
 *     independent parses of the same evidence agreeing, never the
 *     extension's bare claim taken at face value.
 *
 * Either way, the extension's own output is treated exactly like any other
 * untrusted external input:
 *   1. the ORIGINAL affiliate URL is resolved AGAIN, from scratch, using the
 *      SAME unmodified resolve-link.ts this whole flow already relies on —
 *      never the extension's own claimed canonicalUrl;
 *   2. if the server's fresh resolution DID find an identity, the browser
 *      capture's own claimed identity must exactly match it
 *      (CAPTURE_IDENTITY_MISMATCH otherwise); if the server STILL can't
 *      resolve one, the captured canonicalUrl is independently re-parsed
 *      server-side and must exactly match the captured shopId/itemId
 *      (CAPTURE_IDENTITY_MISMATCH otherwise) — nothing is ever accepted on
 *      the extension's bare word alone;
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

import { parseShopeeProductIdentityFromUrl, resolveShopeeAffiliateLink, type ResolveShopeeLinkOptions } from "./resolve-link";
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

const IDENTITY_MISMATCH_RESULT: AnalyzeShopeeLinkResult = {
  status: "CAPTURE_IDENTITY_MISMATCH",
  reason: "The captured Shopee page did not match this affiliate link's resolved product. Re-open the link and try Capture from Shopee again.",
};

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
      // Absent (undefined, never guessed) in DISCOVER_IDENTITY_CAPTURE,
      // where the server never had a prior identity to echo.
      ...(resolution.status === "ok" ? { shopId: resolution.shopId, itemId: resolution.itemId } : {}),
    };
  }

  // Step 2: resolve trusted identity, one of two ways.
  let shopId: string;
  let itemId: string;
  let canonicalUrl: string;

  if (resolution.status === "ok") {
    // VERIFIED_IDENTITY_CAPTURE — the server's own fresh resolution is
    // authoritative; the browser's own claimed identity is only ever a
    // cross-check, never trusted on its own.
    if (validated.value.shopId !== resolution.shopId || validated.value.itemId !== resolution.itemId) {
      return IDENTITY_MISMATCH_RESULT;
    }

    shopId = resolution.shopId;
    itemId = resolution.itemId;
    // The server's OWN resolved URL is the canonical identity URL — never
    // the extension's claimed canonicalUrl, which is discarded once
    // identity is confirmed this way.
    canonicalUrl = resolution.finalUrl;
  } else {
    // DISCOVER_IDENTITY_CAPTURE (resolution.status === "IDENTITY_UNRESOLVED")
    // — the server's own redirect-following still could not identify a
    // product. The only trust path left: independently re-parse the
    // captured page's OWN final URL server-side and require it to agree
    // EXACTLY with what the extension separately derived. Never accepts
    // the extension's claimed shopId/itemId on their own — a captured
    // canonicalUrl that doesn't even parse to a recognised Shopee product
    // pattern, or one whose parsed ids disagree with what was captured, is
    // refused exactly like a genuine mismatch.
    const parsed = validated.value.canonicalUrl ? parseShopeeProductIdentityFromUrl(validated.value.canonicalUrl) : null;

    if (!parsed || parsed.shopId !== validated.value.shopId || parsed.itemId !== validated.value.itemId) {
      return IDENTITY_MISMATCH_RESULT;
    }

    shopId = parsed.shopId;
    itemId = parsed.itemId;
    // The captured URL IS the only canonical identity URL available here —
    // it was independently re-parsed and confirmed immediately above, so
    // it is no longer merely "the extension's claim".
    canonicalUrl = validated.value.canonicalUrl as string;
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
        // Identity is now confirmed either way — lets the admin UI offer
        // "Capture from Shopee" again without re-submitting the link.
        ...(breakdown.code === "NEEDS_PRODUCT_DATA" ? { shopId, itemId } : {}),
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
    itemId,
    shopId,
    title: validated.value.title,
    canonicalUrl,
    // The admin's original link, preserved verbatim — NEVER the browser's
    // final/canonical URL, in either identity path above.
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
