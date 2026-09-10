/**
 * The visitor's raw 2-letter country code for /go click analytics — reuses
 * the EXACT same trusted-header mechanism src/i18n/country.ts already
 * built for locale detection (worker/index.ts injects a trusted
 * `x-cheapskit-country` header from Cloudflare's `request.cf.country`,
 * falling back to Cloudflare's own raw `CF-IPCountry` header) rather than
 * inventing a second one. No geolocation API is ever called — section 8's
 * own requirement.
 *
 * Deliberately distinct from src/i18n/country.ts's own
 * `resolveVisitorCountry`, which returns a coarse i18n BUCKET ("CN" | "MY"
 * | "OTHER") for content localization — click analytics needs the actual
 * raw code (e.g. "SG", "ID", "TH"), not that bucket, so this calls
 * `normalizeCountryCode` directly instead.
 */

import { COUNTRY_HEADER_NAME, TRUSTED_COUNTRY_HEADER_NAME } from "@/i18n/config";
import { normalizeCountryCode } from "@/i18n/country";

export interface HeaderReader {
  get(name: string): string | null;
}

/**
 * The trusted internal header wins when present (it's already validated/
 * normalized by worker/index.ts's withTrustedCountryHeader and cannot be
 * client-spoofed); Cloudflare's own raw header is the fallback for
 * environments that reach Next.js without going through that Worker step
 * (e.g. local `next dev`/`vinext dev` behind a tunnel that sets
 * CF-IPCountry directly). Returns null when neither is present or
 * well-formed — never guessed.
 */
export function resolveClickCountryCode(headers: HeaderReader): string | null {
  const trusted = normalizeCountryCode(headers.get(TRUSTED_COUNTRY_HEADER_NAME));

  if (trusted) {
    return trusted;
  }

  return normalizeCountryCode(headers.get(COUNTRY_HEADER_NAME));
}
