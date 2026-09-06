/**
 * Validates and re-derives Shopee's product-page "Price Breakdown" popup
 * evidence — the PREFERRED reference-price evidence source (task:
 * production evidence — "Shopee product page itself exposes a visible
 * Price Breakdown popup"). Pure and dependency-free, mirroring
 * validate-cart-facts.ts's own re-derive-everything posture: the browser
 * extension (tools/shopee-capture-extension/src/price-breakdown-extract.js)
 * only ever reads labelled numbers off the page; every arithmetic
 * relationship here is re-checked from scratch, never assumed from
 * whatever the extension itself concluded.
 *
 * -----------------------------------------------------------------------------
 * Price semantics — read before touching this file
 * -----------------------------------------------------------------------------
 * Shopee's Price Breakdown popup labels up to five numbers:
 *   Original Price          — the seller's own declared reference/list price.
 *   Product Discount        — a genuine, seller/product-level markdown. The
 *                              ONLY discount allowed to establish deal
 *                              evidence.
 *   Shop Voucher Discount   — a seller-specific voucher.
 *   Voucher Discount        — a platform/other voucher.
 *   Estimated Price         — what the buyer would see as their estimated
 *                              total (Original Price - Product Discount -
 *                              every voucher discount).
 *
 * From these:
 *   marketplaceReferencePrice = Original Price
 *   marketplaceBasePrice      = Original Price - Product Discount   <- the
 *                                                  FACTUAL deterministic
 *                                                  deal-filter/DealJudge
 *                                                  `currentPrice`
 *   conditionalVoucherSavings = Shop Voucher Discount + Voucher Discount
 *   conditionalCheckoutPrice  = marketplaceBasePrice - conditionalVoucherSavings
 *                                                  <- CONDITIONAL,
 *                                                     display-only metadata
 *
 * `marketplaceBasePrice` (never `conditionalCheckoutPrice`) is what flows
 * into runShopeeDealPipeline as `currentPrice` — see analyze-captured.ts.
 * Shopee's "Original Price" proves ONLY that the seller/Shopee declares
 * that figure as the reference price — it does NOT prove the product
 * normally costs that much across Malaysia. That separate claim is the
 * job of src/shopee/market/ (the Malaysia market benchmark), never this
 * module.
 */

const ROUNDING_TOLERANCE = 0.02;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function approximatelyEqual(a: number, b: number): boolean {
  return Math.abs(a - b) <= ROUNDING_TOLERANCE;
}

/** Raw, untrusted extension payload — every field `unknown` on purpose, mirroring validate-cart-facts.ts's own convention. */
export interface RawShopeePriceBreakdown {
  originalPrice?: unknown;
  productDiscount?: unknown;
  shopVoucherDiscount?: unknown;
  voucherDiscount?: unknown;
  estimatedPrice?: unknown;
}

export interface ShopeePriceBreakdownEvidence {
  /** = Original Price. The seller's own declared reference/list price. */
  marketplaceReferencePrice: number;
  /** The genuine, seller/product-level markdown amount. Always > 0 — a payload with none is rejected as NO_PRODUCT_DISCOUNT before this type is ever constructed. */
  productDiscount: number;
  /** = marketplaceReferencePrice - productDiscount. The FACTUAL deal-evidence price. */
  marketplaceBasePrice: number;
  /** Shop Voucher Discount + Voucher Discount, when either was present. Never used to derive marketplaceReferencePrice/marketplaceBasePrice. */
  conditionalVoucherSavings: number | null;
  /** = marketplaceBasePrice - conditionalVoucherSavings, when a voucher was present. Conditional, display-only. */
  conditionalCheckoutPrice: number | null;
}

export type ValidatePriceBreakdownFailureCode = "NEEDS_PRODUCT_DATA" | "PRICE_BREAKDOWN_INCONSISTENT" | "NO_PRODUCT_DISCOUNT";

export type ValidatePriceBreakdownResult =
  | { ok: true; value: ShopeePriceBreakdownEvidence }
  | { ok: false; code: ValidatePriceBreakdownFailureCode; reason: string };

function toFinitePositiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return round2(value);
  }

  if (typeof value === "string") {
    const parsed = Number(value.trim());

    return Number.isFinite(parsed) && parsed > 0 ? round2(parsed) : null;
  }

  return null;
}

function toFiniteNonNegativeNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value >= 0) {
    return round2(value);
  }

  if (typeof value === "string") {
    const parsed = Number(value.trim());

    return Number.isFinite(parsed) && parsed >= 0 ? round2(parsed) : null;
  }

  return null;
}

/**
 * Validates one captured Price Breakdown payload. Never throws — every
 * structural or arithmetic problem resolves to a typed `{ok:false, code,
 * reason}`.
 */
export function validateShopeePriceBreakdown(raw: RawShopeePriceBreakdown): ValidatePriceBreakdownResult {
  if (raw === null || typeof raw !== "object") {
    return { ok: false, code: "NEEDS_PRODUCT_DATA", reason: "captured price breakdown must be an object" };
  }

  const marketplaceReferencePrice = toFinitePositiveNumber(raw.originalPrice);

  if (marketplaceReferencePrice === null) {
    return { ok: false, code: "NEEDS_PRODUCT_DATA", reason: "Original Price was not a readable positive amount." };
  }

  const productDiscount = toFiniteNonNegativeNumber(raw.productDiscount);

  if (productDiscount === null) {
    return { ok: false, code: "NEEDS_PRODUCT_DATA", reason: "Product Discount was not a readable amount." };
  }

  if (productDiscount <= 0) {
    return {
      ok: false,
      code: "NO_PRODUCT_DISCOUNT",
      reason: "Shopee's Price Breakdown shows no genuine Product Discount — any savings shown are voucher-only.",
    };
  }

  const marketplaceBasePrice = round2(marketplaceReferencePrice - productDiscount);

  if (marketplaceBasePrice <= 0) {
    return {
      ok: false,
      code: "PRICE_BREAKDOWN_INCONSISTENT",
      reason: "The captured Product Discount is not smaller than the Original Price.",
    };
  }

  const shopVoucherDiscount = toFiniteNonNegativeNumber(raw.shopVoucherDiscount) ?? 0;
  const voucherDiscount = toFiniteNonNegativeNumber(raw.voucherDiscount) ?? 0;
  const totalVoucherSavings = round2(shopVoucherDiscount + voucherDiscount);
  const conditionalVoucherSavings = totalVoucherSavings > 0 ? totalVoucherSavings : null;

  const conditionalCheckoutPrice =
    conditionalVoucherSavings !== null ? round2(marketplaceBasePrice - conditionalVoucherSavings) : null;

  if (conditionalCheckoutPrice !== null && conditionalCheckoutPrice <= 0) {
    return {
      ok: false,
      code: "PRICE_BREAKDOWN_INCONSISTENT",
      reason: "The captured voucher discounts are not smaller than the base product price.",
    };
  }

  const estimatedPrice = toFinitePositiveNumber(raw.estimatedPrice);

  if (estimatedPrice !== null) {
    const expected = conditionalCheckoutPrice ?? marketplaceBasePrice;

    if (!approximatelyEqual(expected, estimatedPrice)) {
      return {
        ok: false,
        code: "PRICE_BREAKDOWN_INCONSISTENT",
        reason: "Estimated Price does not match Original Price minus the captured discounts.",
      };
    }
  }

  return {
    ok: true,
    value: { marketplaceReferencePrice, productDiscount, marketplaceBasePrice, conditionalVoucherSavings, conditionalCheckoutPrice },
  };
}
