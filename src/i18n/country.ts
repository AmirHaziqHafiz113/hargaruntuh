/**
 * Pure country detection/normalization. No database, no external
 * geolocation API, no browser GPS — country comes ONLY from a header,
 * exactly per this task's requirement.
 */

import {
  COUNTRY_HEADER_NAME,
  DEV_COUNTRY_OVERRIDE_HEADER_NAME,
  TRUSTED_COUNTRY_HEADER_NAME,
  type CountryBucket,
} from "./config";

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
 * Priority:
 *   1. (development only) `x-cheapskit-dev-country` — lets a developer force
 *      any bucket for local testing. Checked first so it can actually
 *      override everything else in a dev environment that also happens to
 *      have real Cloudflare headers present (e.g. via a tunnel).
 *   2. `x-cheapskit-country` — the TRUSTED internal header worker/index.ts
 *      derives from Cloudflare's `request.cf.country` (always available in a
 *      Worker) and injects on every request, overwriting/removing any
 *      client-supplied value first. This is the primary production signal.
 *   3. `CF-IPCountry` — Cloudflare's own raw header, present only when the
 *      zone has "add visitor location headers" enabled. Fallback for when
 *      the trusted header is absent (e.g. a request that reached Next.js
 *      without going through the Worker's header injection, such as local
 *      `next dev`/`vinext dev`).
 *   4. Missing/malformed everywhere above -> "OTHER" (bucketCountry's own
 *      default).
 *
 * `isDevelopment` must be passed explicitly by the caller
 * (`process.env.NODE_ENV === "development"`), never inferred here, so this
 * stays unit-testable without depending on process.env — and so the "never
 * honor the dev override in production" rule is enforced by the
 * ISDEVELOPMENT GATE itself, not by the header's obscurity. A client cannot
 * smuggle the dev override into production no matter what header it sends.
 */
export function resolveVisitorCountry(headers: HeaderReader, isDevelopment: boolean): CountryBucket {
  if (isDevelopment) {
    const devOverride = headers.get(DEV_COUNTRY_OVERRIDE_HEADER_NAME);

    if (devOverride !== null) {
      return bucketCountry(devOverride);
    }
  }

  const trusted = headers.get(TRUSTED_COUNTRY_HEADER_NAME);

  if (trusted !== null) {
    return bucketCountry(trusted);
  }

  return bucketCountry(headers.get(COUNTRY_HEADER_NAME));
}
