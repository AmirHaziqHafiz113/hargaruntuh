/**
 * Validates and re-derives Shopee "Discount Detail" cart evidence.
 *
 * Pure and dependency-free — no database, no network. This is the
 * AUTHORITATIVE arithmetic/attribution boundary (task section 13: "Do not
 * trust extension arithmetic... Server: ... recomputes ALL arithmetic
 * itself, establishes referencePrice/baseProductPrice"). The browser
 * extension (tools/shopee-capture-extension/src/cart-extract.js) only ever
 * reads labelled numbers and a structural "how many payable items" count
 * off the page — every number is re-typed/re-validated here, and every
 * arithmetic relationship is re-checked from scratch, never assumed from
 * whatever the extension itself concluded.
 *
 * -----------------------------------------------------------------------------
 * Price semantics (task section 1) — read before touching this file
 * -----------------------------------------------------------------------------
 * Shopee's cart "Discount Detail" panel labels FIVE numbers:
 *   Subtotal          — the product's own pre-discount reference total.
 *   Product Discount  — a genuine, seller/product-level markdown. This is
 *                        the ONLY discount allowed to establish deal
 *                        evidence.
 *   Voucher Discount  — conditional, account/campaign-specific, may not
 *                        apply to every buyer. NEVER allowed to establish
 *                        whether a genuine product markdown exists.
 *   Saved             — Shopee's own stated total savings (should equal
 *                        Product Discount + Voucher Discount).
 *   Total Amount      — what the buyer would actually pay at checkout
 *                        (Subtotal - Product Discount - Voucher Discount).
 *
 * From these:
 *   referencePrice   = Subtotal
 *   baseProductPrice = Subtotal - Product Discount   <- the FACTUAL
 *                                                        deterministic
 *                                                        deal-filter/DealJudge
 *                                                        `currentPrice`
 *   checkoutPrice    = baseProductPrice - Voucher Discount (== Total Amount)
 *                                                     <- CONDITIONAL,
 *                                                        display-only
 *                                                        metadata
 *
 * `baseProductPrice` (never `checkoutPrice`) is what flows into
 * runShopeeDealPipeline as `currentPrice` — see analyze-cart-captured.ts.
 */

const ROUNDING_TOLERANCE = 0.02;
const CENT_EPSILON = 1e-6;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function approximatelyEqual(a: number, b: number, tolerance = ROUNDING_TOLERANCE): boolean {
  return Math.abs(a - b) <= tolerance;
}

/** Raw, untrusted extension payload — every field `unknown` on purpose, mirroring validate-captured-facts.ts's own convention. */
export interface RawShopeeCartFacts {
  subtotal?: unknown;
  productDiscount?: unknown;
  voucherDiscount?: unknown;
  saved?: unknown;
  totalAmount?: unknown;
  /** How many distinct, non-zero-price, currently-selected cart items this Discount Detail panel's totals cover — a free RM0 gift never counts. Required for attribution safety (task section 6). */
  payableSelectedCount?: unknown;
  /** The selected payable item's cart quantity, when a quantity control was readable. Absent/null is treated as 1 — the common default state for a cart line with no visible stepper. */
  quantity?: unknown;
  /** Best-effort Shopee identity read from the payable item's own link, when present. Cross-checked (never solely trusted) against the affiliate link's own server-resolved identity by the caller (analyze-cart-captured.ts). */
  itemShopId?: unknown;
  itemItemId?: unknown;
}

export interface ShopeeCartDiscountEvidence {
  /** = Subtotal. The product's own pre-discount reference total. */
  referencePrice: number;
  /** The genuine, seller/product-level markdown amount. Always > 0 — a payload with none is rejected as NO_PRODUCT_DISCOUNT before this type is ever constructed. */
  productDiscount: number;
  /** = referencePrice - productDiscount. The FACTUAL deal-evidence price. */
  baseProductPrice: number;
  /** Conditional voucher deduction, when present. Never used to derive referencePrice/baseProductPrice. */
  voucherDiscount: number | null;
  /** = baseProductPrice - voucherDiscount, when a voucher was present. Conditional, display-only. */
  checkoutPrice: number | null;
  itemShopId: string | null;
  itemItemId: string | null;
}

export type ValidateCartFactsFailureCode =
  | "CART_CAPTURE_INCOMPLETE"
  | "CART_CAPTURE_AMBIGUOUS"
  | "CART_CAPTURE_INCONSISTENT"
  | "NO_PRODUCT_DISCOUNT";

export type ValidateCartFactsResult =
  | { ok: true; value: ShopeeCartDiscountEvidence }
  | { ok: false; code: ValidateCartFactsFailureCode; reason: string };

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

/** Like toFinitePositiveNumber, but 0 is a legitimate value (used for productDiscount, where 0 is meaningful — it's exactly the NO_PRODUCT_DISCOUNT signal — rather than "absent"). */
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

function toPositiveInteger(value: unknown): number | null {
  if (typeof value === "number" && Number.isInteger(value) && value > 0) {
    return value;
  }

  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim());

    return parsed > 0 ? parsed : null;
  }

  return null;
}

function toDigitsOnlyId(value: unknown): string | null {
  if (typeof value === "string" && /^\d+$/.test(value.trim())) {
    return value.trim();
  }

  return null;
}

/** True when `total / quantity` divides to a clean 2-decimal-place amount — the "arithmetic divides cleanly/confidently" bar from task section 6, applied per numeric field being split across a multi-quantity cart line. */
function dividesCleanly(total: number, quantity: number): number | null {
  const perUnit = total / quantity;
  const cents = perUnit * 100;

  return Math.abs(cents - Math.round(cents)) < CENT_EPSILON ? round2(perUnit) : null;
}

/**
 * Validates one captured cart-discount payload. Never throws — every
 * structural or arithmetic problem resolves to a typed `{ok:false, code,
 * reason}`, exactly mirroring validate-captured-facts.ts's own contract.
 */
export function validateShopeeCartFacts(raw: RawShopeeCartFacts): ValidateCartFactsResult {
  if (raw === null || typeof raw !== "object") {
    return { ok: false, code: "CART_CAPTURE_INCOMPLETE", reason: "captured cart facts must be an object" };
  }

  const subtotal = toFinitePositiveNumber(raw.subtotal);
  const totalAmount = toFinitePositiveNumber(raw.totalAmount);

  if (subtotal === null) {
    return { ok: false, code: "CART_CAPTURE_INCOMPLETE", reason: "Subtotal was not a readable positive amount." };
  }

  const productDiscount = toFiniteNonNegativeNumber(raw.productDiscount);

  if (productDiscount === null) {
    return { ok: false, code: "CART_CAPTURE_INCOMPLETE", reason: "Product Discount was not a readable amount." };
  }

  // Attribution safety (task section 6): exactly ONE payable selected item
  // must underlie this Discount Detail's totals — never divide/allocate an
  // aggregate discount across unrelated products, and never guess when the
  // count itself could not be confidently read.
  const payableSelectedCount = toPositiveInteger(raw.payableSelectedCount);

  if (payableSelectedCount !== 1) {
    return {
      ok: false,
      code: "CART_CAPTURE_AMBIGUOUS",
      reason:
        payableSelectedCount === null
          ? "Could not confirm exactly one payable product was selected in the cart."
          : `${payableSelectedCount} payable products contributed to this cart total — cannot attribute the discount to a single product.`,
    };
  }

  // Absent/unreadable quantity defaults to 1 — the common, default cart-line
  // state (see RawShopeeCartFacts's own doc). An EXPLICIT quantity > 1
  // requires the per-unit split to divide cleanly, or this is ambiguous.
  const rawQuantity = toPositiveInteger(raw.quantity);
  const quantity = rawQuantity ?? 1;

  let perUnitSubtotal = subtotal;
  let perUnitProductDiscount = productDiscount;

  if (quantity > 1) {
    const cleanSubtotal = dividesCleanly(subtotal, quantity);
    const cleanDiscount = productDiscount === 0 ? 0 : dividesCleanly(productDiscount, quantity);

    if (cleanSubtotal === null || cleanDiscount === null) {
      return {
        ok: false,
        code: "CART_CAPTURE_AMBIGUOUS",
        reason: `Quantity ${quantity} does not divide the captured amounts into a confident per-unit value.`,
      };
    }

    perUnitSubtotal = cleanSubtotal;
    perUnitProductDiscount = cleanDiscount;
  }

  // The core rule (task section 9): a Product Discount of zero means
  // whatever savings exist are voucher-only — never presented as a genuine
  // product markdown.
  if (perUnitProductDiscount <= 0) {
    return {
      ok: false,
      code: "NO_PRODUCT_DISCOUNT",
      reason: "Shopee's cart shows no genuine Product Discount — any savings shown are voucher-only.",
    };
  }

  const referencePrice = perUnitSubtotal;
  const baseProductPrice = round2(referencePrice - perUnitProductDiscount);

  if (referencePrice <= 0 || baseProductPrice <= 0) {
    return {
      ok: false,
      code: "CART_CAPTURE_INCONSISTENT",
      reason: "The captured Product Discount is not smaller than the Subtotal.",
    };
  }

  const voucherDiscountRaw = toFiniteNonNegativeNumber(raw.voucherDiscount);
  const voucherDiscount =
    voucherDiscountRaw !== null && voucherDiscountRaw > 0
      ? quantity > 1
        ? dividesCleanly(voucherDiscountRaw, quantity)
        : voucherDiscountRaw
      : null;

  if (voucherDiscountRaw !== null && voucherDiscountRaw > 0 && quantity > 1 && voucherDiscount === null) {
    return {
      ok: false,
      code: "CART_CAPTURE_AMBIGUOUS",
      reason: `Quantity ${quantity} does not divide the captured Voucher Discount into a confident per-unit value.`,
    };
  }

  const checkoutPrice = voucherDiscount !== null ? round2(baseProductPrice - voucherDiscount) : null;

  // Required arithmetic validation (task section 8).
  if (checkoutPrice !== null && checkoutPrice <= 0) {
    return {
      ok: false,
      code: "CART_CAPTURE_INCONSISTENT",
      reason: "The captured Voucher Discount is not smaller than the base product price.",
    };
  }

  if (totalAmount !== null) {
    const perUnitTotalAmount = quantity > 1 ? dividesCleanly(totalAmount, quantity) : totalAmount;

    if (perUnitTotalAmount === null) {
      return {
        ok: false,
        code: "CART_CAPTURE_AMBIGUOUS",
        reason: `Quantity ${quantity} does not divide the captured Total Amount into a confident per-unit value.`,
      };
    }

    const expectedCheckout = checkoutPrice ?? baseProductPrice;

    if (!approximatelyEqual(expectedCheckout, perUnitTotalAmount)) {
      return {
        ok: false,
        code: "CART_CAPTURE_INCONSISTENT",
        reason: "Total Amount does not match Subtotal minus the captured discounts.",
      };
    }
  }

  const savedRaw = toFiniteNonNegativeNumber(raw.saved);

  if (savedRaw !== null) {
    const perUnitSaved = quantity > 1 ? dividesCleanly(savedRaw, quantity) : savedRaw;

    if (perUnitSaved === null) {
      return {
        ok: false,
        code: "CART_CAPTURE_AMBIGUOUS",
        reason: `Quantity ${quantity} does not divide the captured Saved amount into a confident per-unit value.`,
      };
    }

    const expectedSaved = round2(perUnitProductDiscount + (voucherDiscount ?? 0));

    if (!approximatelyEqual(expectedSaved, perUnitSaved)) {
      return {
        ok: false,
        code: "CART_CAPTURE_INCONSISTENT",
        reason: "Saved does not match Product Discount plus Voucher Discount.",
      };
    }
  }

  return {
    ok: true,
    value: {
      referencePrice,
      productDiscount: perUnitProductDiscount,
      baseProductPrice,
      voucherDiscount,
      checkoutPrice,
      itemShopId: toDigitsOnlyId(raw.itemShopId),
      itemItemId: toDigitsOnlyId(raw.itemItemId),
    },
  };
}
