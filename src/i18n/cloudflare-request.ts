/**
 * Cloudflare Worker request trust boundary for country detection.
 *
 * Pure Request/Headers manipulation only — no Cloudflare Workers runtime
 * dependency (@cloudflare/workers-types is not installed; CloudflareRequestProperties
 * below is a minimal structural type covering only what this module reads,
 * matching the same convention vinext's own ExecutionContextLike already
 * uses). Extracted out of worker/index.ts specifically so it can be
 * unit-tested under plain Vitest, which cannot resolve worker/index.ts's
 * "vinext/server/fetch-handler" import (a Vite-only virtual module — see
 * vitest.config.mts, which has no vinext/Cloudflare plugin wired in).
 */

import { TRUSTED_COUNTRY_HEADER_NAME } from "./config";
import { normalizeCountryCode } from "./country";

/** The subset of Cloudflare's `IncomingRequestCfProperties` this module actually reads. */
export interface CloudflareRequestProperties {
  country?: string;
}

/**
 * Returns a new Request carrying a TRUSTED `x-cheapskit-country` header —
 * Cloudflare's own `request.cf.country`, normalized to uppercase, when
 * present and well-formed; otherwise no header at all.
 *
 * Always strips any client-supplied `x-cheapskit-country` FIRST, regardless
 * of whether Cloudflare metadata is available — this header must never be
 * something a client can set directly, and Cloudflare does not protect a
 * custom (non "CF-"-prefixed) header for us the way it does `CF-IPCountry`
 * itself. When `cf.country` is missing or malformed, the header is removed
 * entirely (never set to an empty or passthrough value) so downstream
 * country resolution (resolveVisitorCountry, country.ts) correctly falls
 * through to its next source (CF-IPCountry, then OTHER) instead of trusting
 * a stale or spoofed value.
 *
 * The original `request` is left untouched — Request objects are immutable
 * once constructed, and cloning via `new Request(request, { headers })` is
 * the standard, spec-compliant way to change headers while preserving
 * method/body/url.
 */
export function withTrustedCountryHeader(
  request: Request,
  cf: CloudflareRequestProperties | undefined
): Request {
  const headers = new Headers(request.headers);

  headers.delete(TRUSTED_COUNTRY_HEADER_NAME);

  const normalized = normalizeCountryCode(cf?.country);

  if (normalized) {
    headers.set(TRUSTED_COUNTRY_HEADER_NAME, normalized);
  }

  return new Request(request, { headers });
}
