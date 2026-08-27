/**
 * Pure country detection/normalization. No database, no external
 * geolocation API, no browser GPS — country comes ONLY from a header,
 * exactly per this task's requirement.
 */

import { COUNTRY_HEADER_NAME, DEV_COUNTRY_OVERRIDE_HEADER_NAME, type CountryBucket } from "./config";

const VALID_COUNTRY_CODE_PATTERN = /^[A-Z]{2}$/;

/**
 * Uppercases and validates a raw country-code-shaped string. Returns null
 * for anything that isn't exactly two letters (missing, empty, malformed,
 * or Cloudflare's own "XX"/"T1" sentinel values for unknown/Tor traffic —
 * those are two characters but not a real ISO code; they are deliberately
 * NOT special-cased here, since bucketing them into OTHER by simply not
 * matching CN/MY below has the exact same correct effect).
 */
export function normalizeCountryCode(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }

  const upper = raw.trim().toUpperCase();

  return VALID_COUNTRY_CODE_PATTERN.test(upper) ? upper : null;
}

/** Buckets a normalized (or raw) country code into the three groups this task defines. Unknown/missing/malformed all fall to "OTHER". */
export function bucketCountry(rawCountryCode: string | null | undefined): CountryBucket {
  const normalized = normalizeCountryCode(rawCountryCode);

  if (normalized === "CN") {
    return "CN";
  }

  if (normalized === "MY") {
    return "MY";
  }

  return "OTHER";
}

/** Minimal shape both `next/headers`' ReadonlyHeaders and a plain Request's Headers satisfy — case-insensitive `.get()`. */
export interface HeaderReader {
  get(name: string): string | null;
}

/**
 * Resolves the visitor's country bucket from request headers only.
 *
 * Production: `CF-IPCountry`, set by Cloudflare at the edge before the
 * request ever reaches Next.js.
 *
 * Development: `x-cheapskit-dev-country` is honored ONLY when
 * `isDevelopment` is true — the caller must pass `process.env.NODE_ENV ===
 * "development"` explicitly (never inferred here) so this can be unit
 * tested without depending on process.env at all. This header is never
 * read at all outside development, so it cannot be smuggled into
 * production by a crafted request no matter what NODE_ENV ends up being at
 * runtime — the "never honor in production" rule is enforced by the
 * ISDEVELOPMENT GATE, not by the header's obscurity.
 */
export function resolveVisitorCountry(headers: HeaderReader, isDevelopment: boolean): CountryBucket {
  if (isDevelopment) {
    const devOverride = headers.get(DEV_COUNTRY_OVERRIDE_HEADER_NAME);

    if (devOverride !== null) {
      return bucketCountry(devOverride);
    }
  }

  return bucketCountry(headers.get(COUNTRY_HEADER_NAME));
}
