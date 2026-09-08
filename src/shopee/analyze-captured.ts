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

import type { MarketPriceProviderResult, MarketPriceQuery } from "./market/types";
import { parseShopeeProductIdentityFromUrl, resolveShopeeAffiliateLink, type ResolveShopeeLinkOptions } from "./resolve-link";
import type { AnalyzeShopeeLinkResult, ShopeeManualFactsWithPrice } from "./types";
import { runShopeeDealPipeline, type ShopeeDealMetadata } from "./analyze";
import { validateCapturedShopeeFacts, type RawCapturedShopeeFacts, type ValidatedCapturedShopeeFacts } from "./validate-captured-facts";
import { validateShopeePriceBreakdown, type RawShopeePriceBreakdown } from "./validate-price-breakdown";

export interface AnalyzeCapturedShopeeFactsInput {
  /** The SAME affiliate URL already held by the admin's form/session state — never re-typed, never taken from the captured payload. Always stored verbatim as the deal's affiliate_url, in every identity path below. */
  affiliateUrl: string;
  capture: RawCapturedShopeeFacts;
  /**
   * File-import identity hardening (production bug: alternating
   * CAPTURE_IDENTITY_MISMATCH). When the caller already holds a verified
   * expected identity from the file's OWN Product Link (never from a
   * server-side redirect resolution of the Offer Link — see
   * shopee-queue-controller.ts's `ShopeeQueueItem.expectedShopId`/
   * `expectedItemId`, sourced from `import-file-parser.ts`'s Product-Link
   * parsing), pass it here to skip the redundant
   * `resolveShopeeAffiliateLink(affiliateUrl)` re-resolution entirely —
   * both its network cost (task: "skip entirely to save a network
   * request") and the exact shortlink-resolution ambiguity this fix
   * removes (the server's per-request Offer Link resolution was confirmed,
   * by production investigation, to occasionally disagree with the
   * genuinely correct product even when the affiliate link itself is
   * fine). The browser capture's own claimed identity is still required to
   * exactly match this trusted identity — the same non-negotiable "never
   * trust the extension's bare claim" safety property as the existing
   * VERIFIED_IDENTITY_CAPTURE path, just sourced from the file instead of
   * a second live HTTP resolution. Absent for paste-link items, which fall
   * through to the existing, completely unchanged resolve-and-compare
   * behaviour below.
   */
  trustedIdentity?: { shopId: string; itemId: string };
}

export interface AnalyzeCapturedShopeeFactsOptions {
  /** Overridable for tests — see resolve-link.ts. */
  fetcher?: ResolveShopeeLinkOptions["fetcher"];
  /** Overridable for tests. Defaults to createDeepSeekDealJudge() inside runShopeeDealPipeline. */
  judge?: DealJudge;
  /** Overridable for tests — see market-qualify.ts. */
  fetchMarketObservations?: (query: MarketPriceQuery) => Promise<MarketPriceProviderResult>;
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

  if (input.trustedIdentity) {
    return analyzeCapturedShopeeFactsAgainstTrustedIdentity(affiliateUrl, input.trustedIdentity, input.capture, options);
  }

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

  return buildFactsAndRunPipeline(affiliateUrl, shopId, itemId, canonicalUrl, input.capture, validated.value, options);
}

/**
 * File-import identity hardening — the trusted-identity path (task
 * "removing affiliate shortlinks from the browser-capture path"). Used only
 * when the CALLER already holds a verified expected identity sourced from
 * the file's own Product Link (see AnalyzeCapturedShopeeFactsInput's own
 * doc) — never for a paste-link item, which always goes through the
 * resolve-and-compare path above unchanged.
 *
 * Makes ZERO network calls: no `resolveShopeeAffiliateLink`, no fetch of
 * any kind. The browser capture's own claimed identity is compared
 * DIRECTLY against the trusted identity — the exact same non-negotiable
 * "the extension's claim is never trusted alone" property as
 * VERIFIED_IDENTITY_CAPTURE above, just without a redundant second live
 * HTTP resolution of the Offer Link that production investigation
 * confirmed can occasionally disagree with the genuinely correct product.
 */
async function analyzeCapturedShopeeFactsAgainstTrustedIdentity(
  affiliateUrl: string,
  trustedIdentity: { shopId: string; itemId: string },
  capture: RawCapturedShopeeFacts,
  options: AnalyzeCapturedShopeeFactsOptions
): Promise<AnalyzeShopeeLinkResult> {
  const validated = validateCapturedShopeeFacts(capture);

  if (!validated.ok) {
    return {
      status: "NEEDS_PRODUCT_DATA",
      reason: `The captured product data was incomplete or invalid: ${validated.reason}`,
      shopId: trustedIdentity.shopId,
      itemId: trustedIdentity.itemId,
    };
  }

  if (validated.value.shopId !== trustedIdentity.shopId || validated.value.itemId !== trustedIdentity.itemId) {
    return IDENTITY_MISMATCH_RESULT;
  }

  // The captured page's own final URL is the best canonical identity URL
  // available here — there is no server-side resolution to prefer instead
  // (unlike VERIFIED_IDENTITY_CAPTURE's `resolution.finalUrl` above), and it
  // was just confirmed to match the trusted identity, so it is no longer
  // merely "the extension's claim".
  const canonicalUrl = validated.value.canonicalUrl ?? affiliateUrl;

  return buildFactsAndRunPipeline(affiliateUrl, trustedIdentity.shopId, trustedIdentity.itemId, canonicalUrl, capture, validated.value, options);
}

/**
 * Step 4 onward (task: "STOP trying to make Shopee's Product Discount /
 * Original Price popup a required source of truth"): the product-page
 * Price Breakdown popup is PURELY OPTIONAL, SECONDARY metadata — the
 * "Shopee-listed reference" the admin UI shows alongside, never required,
 * and never allowed to block analysis. `currentPrice` for qualification
 * purposes is ALWAYS the plain captured Shopee price (`validated.currentPrice`)
 * — never overridden by the popup, even when one was captured and
 * validates successfully. A captured-but-broken breakdown (arithmetically
 * inconsistent, or showing no genuine Product Discount) simply contributes
 * no secondary evidence and is otherwise ignored — it is NOT reported as a
 * failure status. Shared by both the resolve-and-compare identity path and
 * the trusted-identity (file-import) path above — identity is already
 * fully decided by the time this runs, this only ever builds facts from
 * already-validated captured data and hands them to the one shared
 * deterministic deal pipeline.
 */
function buildFactsAndRunPipeline(
  affiliateUrl: string,
  shopId: string,
  itemId: string,
  canonicalUrl: string,
  capture: RawCapturedShopeeFacts,
  validated: ValidatedCapturedShopeeFacts,
  options: AnalyzeCapturedShopeeFactsOptions
): Promise<AnalyzeShopeeLinkResult> {
  const currentPrice = validated.currentPrice;
  let sellerOriginalPrice = validated.referencePrice;
  let dealMetadata: ShopeeDealMetadata | undefined;

  if (capture.priceBreakdown !== undefined && capture.priceBreakdown !== null) {
    const breakdown = validateShopeePriceBreakdown(capture.priceBreakdown as RawShopeePriceBreakdown);

    if (breakdown.ok) {
      sellerOriginalPrice = breakdown.value.marketplaceReferencePrice;
      dealMetadata = {
        evidenceSource: "price_breakdown",
        sellerProductDiscount: breakdown.value.productDiscount,
        voucherPrice: breakdown.value.conditionalCheckoutPrice,
        voucherSavings: breakdown.value.conditionalVoucherSavings,
      };
    }
  }

  const facts: ShopeeManualFactsWithPrice = {
    marketplace: "shopee",
    itemId,
    shopId,
    title: validated.title,
    canonicalUrl,
    // The admin's original link, preserved verbatim — NEVER the browser's
    // final/canonical URL, in any identity path above.
    affiliateUrl,
    imageUrl: validated.imageUrl,
    currentPrice,
    priceQualifier: validated.priceQualifier,
    referencePrice: sellerOriginalPrice,
    currency: validated.currency,
    availability: validated.availability,
    shopName: null,
  };

  return runShopeeDealPipeline(facts, { judge: options.judge, dealMetadata, fetchMarketObservations: options.fetchMarketObservations });
}
