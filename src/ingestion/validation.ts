/**
 * Validation for normalized listings.
 *
 * Pure and dependency-free: no database, no network, no validation library.
 * The checks are runtime checks even though the input is typed, because
 * adapters translate untrusted external payloads and a `number` field can still
 * arrive as `NaN`.
 */

import {
  DEFAULT_VARIANT_ID,
  type NormalizedListing,
  type ValidatedListing,
  type ValidationIssue,
  type ValidationResult,
} from "./types";

const MAX_RATING = 5;

function isString(value: unknown): value is string {
  return typeof value === "string";
}

function isNumber(value: unknown): value is number {
  return typeof value === "number";
}

/** Trimmed string, or undefined when absent/blank. */
function optionalText(value: unknown): string | undefined {
  if (!isString(value)) {
    return undefined;
  }

  const trimmed = value.trim();

  return trimmed.length > 0 ? trimmed : undefined;
}

function isHttpUrl(value: string): boolean {
  let parsed: URL;

  try {
    parsed = new URL(value);
  } catch {
    return false;
  }

  return parsed.protocol === "http:" || parsed.protocol === "https:";
}

/**
 * Collects issues for a required string field and returns its trimmed value.
 * Returns an empty string when invalid; the caller relies on `issues` rather
 * than on the return value in that case.
 */
function requireText(
  field: string,
  value: unknown,
  issues: ValidationIssue[]
): string {
  if (value === undefined || value === null) {
    issues.push({
      field,
      code: "required",
      message: `${field} is required`,
    });

    return "";
  }

  if (!isString(value)) {
    issues.push({
      field,
      code: "invalid_type",
      message: `${field} must be a string`,
    });

    return "";
  }

  const trimmed = value.trim();

  if (trimmed.length === 0) {
    issues.push({
      field,
      code: "blank",
      message: `${field} must not be blank`,
    });
  }

  return trimmed;
}

/** Validates a required, finite, non-negative number. */
function requireMoney(
  field: string,
  value: unknown,
  issues: ValidationIssue[]
): number {
  if (value === undefined || value === null) {
    issues.push({ field, code: "required", message: `${field} is required` });

    return 0;
  }

  if (!isNumber(value)) {
    issues.push({
      field,
      code: "invalid_type",
      message: `${field} must be a number`,
    });

    return 0;
  }

  if (!Number.isFinite(value)) {
    issues.push({
      field,
      code: "not_finite",
      message: `${field} must be a finite number`,
    });

    return 0;
  }

  if (value < 0) {
    issues.push({
      field,
      code: "negative",
      message: `${field} must not be negative`,
    });
  }

  return value;
}

/** Validates an optional, finite, non-negative number. */
function optionalMoney(
  field: string,
  value: unknown,
  issues: ValidationIssue[]
): number | undefined {
  if (value === undefined || value === null) {
    return undefined;
  }

  return requireMoney(field, value, issues);
}

/** Validates a required URL field. */
function requireUrl(
  field: string,
  value: unknown,
  issues: ValidationIssue[]
): string {
  const text = requireText(field, value, issues);

  if (text.length > 0 && !isHttpUrl(text)) {
    issues.push({
      field,
      code: "invalid_url",
      message: `${field} must be a valid http(s) URL`,
    });
  }

  return text;
}

/**
 * Validates an optional URL field. An invalid URL is an issue rather than a
 * silently dropped value: a malformed URL means the adapter is wrong, and that
 * should surface rather than quietly degrade the record.
 */
function optionalUrl(
  field: string,
  value: unknown,
  issues: ValidationIssue[]
): string | undefined {
  const text = optionalText(value);

  if (text === undefined) {
    return undefined;
  }

  if (!isHttpUrl(text)) {
    issues.push({
      field,
      code: "invalid_url",
      message: `${field} must be a valid http(s) URL when provided`,
    });
  }

  return text;
}

/**
 * Validates and normalizes one listing.
 *
 * On success the returned listing has trimmed strings, an uppercase currency,
 * blank optionals dropped, and a guaranteed `externalVariantId`.
 */
export function validateListing(input: NormalizedListing): ValidationResult {
  const issues: ValidationIssue[] = [];

  if (input === null || typeof input !== "object") {
    return {
      ok: false,
      issues: [
        {
          field: "listing",
          code: "invalid_type",
          message: "listing must be an object",
        },
      ],
    };
  }

  const marketplaceSlug = requireText(
    "marketplaceSlug",
    input.marketplaceSlug,
    issues
  );
  const externalProductId = requireText(
    "externalProductId",
    input.externalProductId,
    issues
  );
  const externalMerchantId = requireText(
    "externalMerchantId",
    input.externalMerchantId,
    issues
  );
  // Required because `merchants.name` is NOT NULL.
  const merchantName = requireText("merchantName", input.merchantName, issues);
  const title = requireText("title", input.title, issues);
  const currency = requireText("currency", input.currency, issues);
  const productUrl = requireUrl("productUrl", input.productUrl, issues);

  const currentPrice = requireMoney("currentPrice", input.currentPrice, issues);
  const originalPrice = optionalMoney(
    "originalPrice",
    input.originalPrice,
    issues
  );

  const affiliateUrl = optionalUrl("affiliateUrl", input.affiliateUrl, issues);
  const defaultAffiliateUrl = optionalUrl("defaultAffiliateUrl", input.defaultAffiliateUrl, issues);
  const imageUrl = optionalUrl("imageUrl", input.imageUrl, issues);
  const merchantStoreUrl = optionalUrl(
    "merchantStoreUrl",
    input.merchantStoreUrl,
    issues
  );

  let rating: number | undefined;

  if (input.rating !== undefined && input.rating !== null) {
    if (!isNumber(input.rating)) {
      issues.push({
        field: "rating",
        code: "invalid_type",
        message: "rating must be a number",
      });
    } else if (!Number.isFinite(input.rating)) {
      issues.push({
        field: "rating",
        code: "not_finite",
        message: "rating must be a finite number",
      });
    } else if (input.rating < 0 || input.rating > MAX_RATING) {
      issues.push({
        field: "rating",
        code: "out_of_range",
        message: `rating must be between 0 and ${MAX_RATING}`,
      });
    } else {
      rating = input.rating;
    }
  }

  let reviewCount: number | undefined;

  if (input.reviewCount !== undefined && input.reviewCount !== null) {
    if (!isNumber(input.reviewCount)) {
      issues.push({
        field: "reviewCount",
        code: "invalid_type",
        message: "reviewCount must be a number",
      });
    } else if (!Number.isInteger(input.reviewCount)) {
      issues.push({
        field: "reviewCount",
        code: "not_finite",
        message: "reviewCount must be an integer",
      });
    } else if (input.reviewCount < 0) {
      issues.push({
        field: "reviewCount",
        code: "negative",
        message: "reviewCount must not be negative",
      });
    } else {
      reviewCount = input.reviewCount;
    }
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  const value: ValidatedListing = {
    marketplaceSlug,
    externalProductId,
    // A source with no variant concept still needs a stable, non-null variant
    // id: the listings unique constraint would not dedupe NULLs.
    externalVariantId: optionalText(input.externalVariantId) ?? DEFAULT_VARIANT_ID,
    title,
    externalMerchantId,
    merchantName,
    currentPrice,
    currency: currency.toUpperCase(),
    productUrl,
  };

  if (merchantStoreUrl !== undefined) {
    value.merchantStoreUrl = merchantStoreUrl;
  }

  if (typeof input.merchantIsOfficial === "boolean") {
    value.merchantIsOfficial = input.merchantIsOfficial;
  }

  const brand = optionalText(input.brand);

  if (brand !== undefined) {
    value.brand = brand;
  }

  const categorySlug = optionalText(input.categorySlug);

  if (categorySlug !== undefined) {
    value.categorySlug = categorySlug;
  }

  const description = optionalText(input.description);

  if (description !== undefined) {
    value.description = description;
  }

  if (originalPrice !== undefined) {
    value.originalPrice = originalPrice;
  }

  if (affiliateUrl !== undefined) {
    value.affiliateUrl = affiliateUrl;
  }

  if (defaultAffiliateUrl !== undefined) {
    value.defaultAffiliateUrl = defaultAffiliateUrl;
  }

  if (imageUrl !== undefined) {
    value.imageUrl = imageUrl;
  }

  const stockStatus = optionalText(input.stockStatus);

  if (stockStatus !== undefined) {
    value.stockStatus = stockStatus;
  }

  if (rating !== undefined) {
    value.rating = rating;
  }

  if (reviewCount !== undefined) {
    value.reviewCount = reviewCount;
  }

  return { ok: true, value };
}
