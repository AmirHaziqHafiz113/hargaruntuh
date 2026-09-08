/**
 * Known-retailer-URL reuse (task Part B section 13/14) — the "this URL was
 * previously useful" cache, deliberately NOT "this price is permanently
 * true": every reused URL is still fetched and re-verified (same identity
 * gate, same credibility classification) before it can count as evidence
 * again — see retail-benchmark-provider.ts's Stage B0.
 *
 * Storage: reuses the EXISTING `deals.reason.marketBenchmark.observations`
 * array (deal-write.ts) — already populated with `{merchantName, price,
 * url, observedAt, identityConfidence}` for every accepted observation, for
 * an unrelated purpose (admin transparency). No new column, no migration —
 * this module only reads that array back for a NEW purpose.
 */

export interface KnownRetailerUrl {
  url: string;
  merchantName: string;
  /** The candidate's title at accept-time — used to build a candidateIdentityFingerprint for the DeepSeek product-match cache (task Part B section 16), never for anything else. */
  productTitle?: string;
  /** The DeepSeek match outcome that accepted this URL, when it was an AI-resolved MEDIUM match — undefined for a deterministic HIGH match, which has no AI decision to cache. */
  aiOutcome?: string;
  /** The queried (Shopee-side) product identity's fingerprint at accept-time — see market/identity-fingerprint.ts. */
  sourceIdentityFingerprint?: string;
}

/**
 * Pure, defensive parse — never throws on a malformed/absent `reason`.
 * Deduplicates by URL (first occurrence wins). Deliberately does NOT filter
 * by any stored "source type" (the existing `marketBenchmark.observations`
 * shape doesn't carry one) — every reused URL is re-fetched and re-verified
 * regardless of where it originally came from, so a stale/irrelevant URL
 * degrades to "this candidate is rejected on re-verification," never to
 * silently-wrong evidence.
 */
export function extractKnownRetailerUrls(reason: unknown): KnownRetailerUrl[] {
  if (typeof reason !== "object" || reason === null) {
    return [];
  }

  const marketBenchmark = (reason as Record<string, unknown>).marketBenchmark;

  if (typeof marketBenchmark !== "object" || marketBenchmark === null) {
    return [];
  }

  const observations = (marketBenchmark as Record<string, unknown>).observations;

  if (!Array.isArray(observations)) {
    return [];
  }

  const seen = new Set<string>();
  const result: KnownRetailerUrl[] = [];

  for (const entry of observations) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }

    const record = entry as Record<string, unknown>;
    const url = typeof record.url === "string" ? record.url.trim() : "";
    const merchantName = typeof record.merchantName === "string" ? record.merchantName : "";

    if (!url || seen.has(url)) {
      continue;
    }

    seen.add(url);
    result.push({
      url,
      merchantName,
      ...(typeof record.productTitle === "string" ? { productTitle: record.productTitle } : {}),
      ...(typeof record.aiOutcome === "string" ? { aiOutcome: record.aiOutcome } : {}),
      ...(typeof record.sourceIdentityFingerprint === "string" ? { sourceIdentityFingerprint: record.sourceIdentityFingerprint } : {}),
    });
  }

  return result;
}
