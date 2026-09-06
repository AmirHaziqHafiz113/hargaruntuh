/**
 * analyzeCartCapturedShopeeFacts — the second, cart-discount evidence path
 * (task: "we discovered an IMPORTANT real Shopee pricing case").
 *
 * Used ONLY when the normal product-page evidence path (analyzeShopeeAffiliateLink /
 * analyzeCapturedShopeeFacts) already returned `NOT_A_DEAL` with reason
 * `NO_REFERENCE_PRICE` — the product page genuinely does not expose a
 * struck-through/list price, but Shopee's own CART "Discount Detail" panel
 * can still prove a genuine PRODUCT-level markdown exists (as opposed to a
 * conditional voucher). The admin manually adds the item to their own
 * Shopee cart and opens Discount Detail; the extension
 * (tools/shopee-capture-extension/) reads the visible breakdown and this
 * module is the server-side trust boundary for it — see
 * validate-cart-facts.ts's own doc for the exact pricing semantics
 * (referencePrice / productDiscount / baseProductPrice / voucherDiscount /
 * checkoutPrice) and why `baseProductPrice`, never `checkoutPrice`, is what
 * flows into the deterministic filter/DealJudge as `currentPrice`.
 *
 * Same trust posture as analyze-captured.ts:
 *   1. the ORIGINAL affiliate URL is resolved AGAIN, from scratch, via the
 *      SAME unmodified resolve-link.ts — never a URL/identity claimed by
 *      the extension;
 *   2. IF the cart capture reported an item identity (best-effort — a
 *      Shopee cart page does not always expose it the way a product page's
 *      own URL does), it must match the server's own resolved identity;
 *   3. every captured scalar (subtotal/discounts/saved/total/quantity/
 *      payableSelectedCount) is re-validated and every arithmetic
 *      relationship is re-derived from scratch (validate-cart-facts.ts) —
 *      the extension's own conclusions are never trusted;
 *   4. from there, the EXACT same deterministic filter / DealJudge /
 *      deal-write pipeline runs via runShopeeDealPipeline — no second deal
 *      decision implementation, and DealJudge never sees the voucher
 *      figures at all (task section 10).
 *
 * Title/imageUrl are NOT re-read from the cart — they are passed through
 * from whatever the admin's client already established in the earlier,
 * already-completed product-evidence step (server extraction or a browser
 * product capture), re-validated here only for basic shape.
 */

import "server-only";

import type { DealJudge } from "@/watcher/types";

import type { ShopeeDealMetadata } from "./analyze";
import { runShopeeDealPipeline } from "./analyze";
import { resolveShopeeAffiliateLink, type ResolveShopeeLinkOptions } from "./resolve-link";
import type { AnalyzeShopeeLinkResult, ShopeeManualFactsWithPrice } from "./types";
import { validateShopeeCartFacts, type RawShopeeCartFacts } from "./validate-cart-facts";

const MAX_TITLE_LENGTH = 300;
const MAX_URL_LENGTH = 2048;

export interface AnalyzeCartCapturedShopeeFactsInput {
  /** The SAME affiliate URL already held by the admin's form/session state. */
  affiliateUrl: string;
  /** Already established by the earlier product-evidence step — never re-derived from the cart. */
  title: string;
  imageUrl: string | null;
  cart: RawShopeeCartFacts;
}

export interface AnalyzeCartCapturedShopeeFactsOptions {
  /** Overridable for tests — see resolve-link.ts. */
  fetcher?: ResolveShopeeLinkOptions["fetcher"];
  /** Overridable for tests. Defaults to createDeepSeekDealJudge() inside runShopeeDealPipeline. */
  judge?: DealJudge;
}

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);

    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function normalizeOptionalImageUrl(value: string | null): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 && trimmed.length <= MAX_URL_LENGTH && isHttpUrl(trimmed) ? trimmed : null;
}

export async function analyzeCartCapturedShopeeFacts(
  input: AnalyzeCartCapturedShopeeFactsInput,
  options: AnalyzeCartCapturedShopeeFactsOptions = {}
): Promise<AnalyzeShopeeLinkResult> {
  const affiliateUrl = input.affiliateUrl.trim();

  // Step 1: resolve the ORIGINAL affiliate URL again, from scratch.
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

  const title = typeof input.title === "string" ? input.title.trim().slice(0, MAX_TITLE_LENGTH) : "";

  if (title.length === 0) {
    return {
      status: "NEEDS_PRODUCT_DATA",
      reason: "Missing product title from the earlier product-evidence step.",
      shopId: resolution.shopId,
      itemId: resolution.itemId,
    };
  }

  // Step 3: every captured scalar/arithmetic relationship re-validated from scratch.
  const validated = validateShopeeCartFacts(input.cart);

  if (!validated.ok) {
    return { status: validated.code, reason: validated.reason };
  }

  // Step 2: identity cross-check — only when the cart capture managed to
  // report one at all (task section 6: "where identity is obtainable").
  // A cart page does not always expose it the way a product page's own URL
  // does, so a MISSING identity here is not itself an error.
  if (validated.value.itemShopId && validated.value.itemShopId !== resolution.shopId) {
    return {
      status: "CART_CAPTURE_IDENTITY_MISMATCH",
      reason: "The cart item's shop identity did not match this affiliate link's resolved product.",
    };
  }

  if (validated.value.itemItemId && validated.value.itemItemId !== resolution.itemId) {
    return {
      status: "CART_CAPTURE_IDENTITY_MISMATCH",
      reason: "The cart item's product identity did not match this affiliate link's resolved product.",
    };
  }

  const facts: ShopeeManualFactsWithPrice = {
    marketplace: "shopee",
    itemId: resolution.itemId,
    shopId: resolution.shopId,
    title,
    canonicalUrl: resolution.finalUrl,
    affiliateUrl,
    imageUrl: normalizeOptionalImageUrl(input.imageUrl),
    // The FACTUAL deal-evidence price is the base product price (Subtotal
    // minus the genuine Product Discount) — NEVER the voucher-adjusted
    // checkout price. See validate-cart-facts.ts's own doc.
    currentPrice: validated.value.baseProductPrice,
    referencePrice: validated.value.referencePrice,
    currency: "MYR",
    availability: null,
    shopName: null,
  };

  const dealMetadata: ShopeeDealMetadata = {
    evidenceSource: "cart_discount",
    voucherPrice: validated.value.checkoutPrice,
    voucherSavings: validated.value.voucherDiscount,
  };

  return runShopeeDealPipeline(facts, { judge: options.judge, dealMetadata });
}
