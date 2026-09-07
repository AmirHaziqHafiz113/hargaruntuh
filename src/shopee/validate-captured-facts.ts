/**
 * Validates/normalizes a browser-captured Shopee facts payload.
 *
 * Pure and dependency-free — no database, no network, no browser extension
 * dependency. Deliberately paranoid: a captured payload comes from a
 * browser extension the server does not control (task section 11: "Browser-
 * captured facts are NOT automatically trusted"), so every field is
 * re-type-checked and re-normalized here exactly the same way
 * src/ingestion/validation.ts treats untrusted adapter output, even though
 * the extension's OWN extraction logic (tools/shopee-capture-extension/)
 * already tries to be conservative.
 *
 * This does NOT verify identity (shopId/itemId against the affiliate link's
 * own server-side resolution) — that cross-check requires resolving the
 * link, which is analyze-captured.ts's job, one layer up.
 */

const NUMERIC_ID_PATTERN = /^\d+$/;
const MAX_TITLE_LENGTH = 300;
const MAX_URL_LENGTH = 2048;

export const CAPTURE_AVAILABILITY_VALUES = ["in_stock", "out_of_stock", "unknown"] as const;
export type CaptureAvailability = (typeof CAPTURE_AVAILABILITY_VALUES)[number];

export const CAPTURE_PRICE_QUALIFIER_VALUES = ["NORMAL", "AFTER_VOUCHER", "UNKNOWN"] as const;
export type CapturePriceQualifier = (typeof CAPTURE_PRICE_QUALIFIER_VALUES)[number];

/** The raw, untrusted shape a capture payload arrives in (from `window.postMessage`, relayed through the extension, into the server action). Every field is `unknown` on purpose. */
export interface RawCapturedShopeeFacts {
  shopId?: unknown;
  itemId?: unknown;
  title?: unknown;
  currentPrice?: unknown;
  /** "After Voucher" price safety (task: AFTER-VOUCHER SAFETY) — the extension's own DOM-scan qualifier for `currentPrice`. Unrecognised/absent values normalize to "UNKNOWN", never silently coerced to "NORMAL". */
  priceQualifier?: unknown;
  referencePrice?: unknown;
  currency?: unknown;
  availability?: unknown;
  imageUrl?: unknown;
  canonicalUrl?: unknown;
  /**
   * The product-page "Price Breakdown" popup, when the admin's capture saw
   * one (task Part A) — intentionally left as `unknown` here and NOT
   * validated by this function. `validateShopeePriceBreakdown` (its own
   * module) is the one place that validates/derives numbers from it;
   * keeping that a separate step lets analyze-captured.ts distinguish
   * "no popup was present" (this field absent/undefined — fall back to the
   * plain reference-price path) from "a popup was present but its own
   * numbers don't add up" (present but fails validation — must be reported,
   * never silently downgraded to the fallback).
   */
  priceBreakdown?: unknown;
}

export interface ValidatedCapturedShopeeFacts {
  shopId: string;
  itemId: string;
  title: string;
  currentPrice: number;
  priceQualifier: CapturePriceQualifier;
  referencePrice: number | null;
  currency: string;
  availability: CaptureAvailability;
  imageUrl: string | null;
  canonicalUrl: string | null;
}

export type ValidateCapturedFactsResult =
  | { ok: true; value: ValidatedCapturedShopeeFacts }
  | { ok: false; reason: string };

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);

    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function toNumericId(value: unknown, field: string): { ok: true; value: string } | { ok: false; reason: string } {
  if (typeof value !== "string" || !NUMERIC_ID_PATTERN.test(value)) {
    return { ok: false, reason: `${field} must be a digits-only string` };
  }

  return { ok: true, value };
}

function toFinitePositiveNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value) && value > 0) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number(value.trim());

    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }

  return null;
}

function toOptionalUrl(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 && trimmed.length <= MAX_URL_LENGTH && isHttpUrl(trimmed) ? trimmed : null;
}

function toAvailability(value: unknown): CaptureAvailability {
  return typeof value === "string" && (CAPTURE_AVAILABILITY_VALUES as readonly string[]).includes(value)
    ? (value as CaptureAvailability)
    : "unknown";
}

/** Unrecognised/absent normalizes to "UNKNOWN" — never silently coerced to "NORMAL" (task: AFTER-VOUCHER SAFETY — an unreadable qualifier must never be assumed unconditional). */
function toPriceQualifier(value: unknown): CapturePriceQualifier {
  return typeof value === "string" && (CAPTURE_PRICE_QUALIFIER_VALUES as readonly string[]).includes(value)
    ? (value as CapturePriceQualifier)
    : "UNKNOWN";
}

/**
 * Validates one captured-facts payload. Returns `ok: false` (never throws)
 * for anything structurally wrong — the caller (analyze-captured.ts) maps a
 * failure here to `NEEDS_PRODUCT_DATA`, the same status server-side
 * extraction itself already uses for "no reliable facts", rather than
 * inventing a parallel error taxonomy for what is conceptually the same
 * outcome.
 */
export function validateCapturedShopeeFacts(raw: RawCapturedShopeeFacts): ValidateCapturedFactsResult {
  if (raw === null || typeof raw !== "object") {
    return { ok: false, reason: "captured facts must be an object" };
  }

  const shopId = toNumericId(raw.shopId, "shopId");

  if (!shopId.ok) {
    return shopId;
  }

  const itemId = toNumericId(raw.itemId, "itemId");

  if (!itemId.ok) {
    return itemId;
  }

  if (typeof raw.title !== "string" || raw.title.trim().length === 0) {
    return { ok: false, reason: "title must be a non-blank string" };
  }

  const title = raw.title.trim().slice(0, MAX_TITLE_LENGTH);

  const currentPrice = toFinitePositiveNumber(raw.currentPrice);

  if (currentPrice === null) {
    return { ok: false, reason: "currentPrice must be a finite, positive number" };
  }

  // referencePrice is optional; an invalid (non-numeric, non-positive) value
  // degrades to null rather than rejecting the whole payload — the same
  // "no trustworthy reference means null, never a rejection" rule
  // extract-product-facts.ts already applies to server-side extraction.
  const referencePriceRaw = toFinitePositiveNumber(raw.referencePrice);
  const referencePrice = referencePriceRaw !== null && referencePriceRaw > currentPrice ? referencePriceRaw : null;

  const currency =
    typeof raw.currency === "string" && raw.currency.trim().length > 0 ? raw.currency.trim().toUpperCase() : "MYR";

  return {
    ok: true,
    value: {
      shopId: shopId.value,
      itemId: itemId.value,
      title,
      currentPrice,
      priceQualifier: toPriceQualifier(raw.priceQualifier),
      referencePrice,
      currency,
      availability: toAvailability(raw.availability),
      imageUrl: toOptionalUrl(raw.imageUrl),
      canonicalUrl: toOptionalUrl(raw.canonicalUrl),
    },
  };
}
