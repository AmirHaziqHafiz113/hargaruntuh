/**
 * Observability for canonical-identity resolutions (task section 17).
 * Structured, single-line, `[product-identity]`-tagged — never logs a raw
 * AI prompt, a full title corpus, or any other sensitive content, only the
 * decision shape itself.
 */

import type { ResolveCanonicalProductIdentityResult } from "./resolve-canonical-product-identity";

export function logProductIdentityResolution(source: string, resolution: ResolveCanonicalProductIdentityResult): void {
  const fields = [
    `source=${source}`,
    `result=${resolution.result}`,
    `basis=${resolution.basis}`,
    `candidateCount=${resolution.candidateCount}`,
    resolution.matchedProductId ? `matchedProductId=${resolution.matchedProductId}` : null,
  ].filter((field): field is string => field !== null);

  console.info(`[product-identity] ${fields.join(" ")}`);
}
