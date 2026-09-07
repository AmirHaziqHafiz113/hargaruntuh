/**
 * Broad Malaysia retail URL DISCOVERY contracts — pure types only. This is
 * a THIRD, separate concept from the other two provider contracts in this
 * directory:
 *   - `RetailUrlDiscoveryProvider` (this file): finds CANDIDATE product-page
 *     URLs — title/url/domain only, no price, no identity verification.
 *   - `MalaysiaRetailAcquisitionProvider` (retail-types.ts): fetches a
 *     candidate URL and extracts real product facts (title/price/
 *     availability) — RetailCandidate.
 *   - `MalaysiaMarketPriceProvider` (types.ts): normalized, ACCEPTED
 *     observations feeding the benchmark.
 *
 * A URL a discovery provider finds is NEVER treated as evidence by itself —
 * see tavily/tavily-retail-url-discovery.ts's own doc for why search
 * snippets specifically can never become a MarketPriceObservation.
 */

export interface RetailUrlDiscoveryQuery {
  brand: string | null;
  model: string | null;
  modelNumber?: string | null;
  variant?: string | null;
  category?: string | null;
  searchName: string;
}

/** One raw, UNVERIFIED discovered URL — no price, no identity match yet. */
export interface DiscoveredUrlCandidate {
  title: string;
  url: string;
  domain: string;
  /** ISO 8601 — when this URL was discovered (search time, not page-fetch time). */
  discoveredAt: string;
}

export interface RetailUrlDiscoveryResult {
  candidates: DiscoveredUrlCandidate[];
}

export interface RetailUrlDiscoveryOptions {
  /**
   * Which single deterministic query to run — 1 (the default) or 2. A
   * provider runs EXACTLY ONE search per call; the caller
   * (retail-benchmark-provider.ts) decides for itself whether a second call
   * with `queryIndex: 2` is even worth making, based on how much evidence
   * the first call's candidates yielded once fetched/verified — this keeps
   * "only spend the second search when the first wasn't enough" a caller-
   * side decision, never something a provider decides on its own (cost
   * control for metered search APIs like Tavily's free tier).
   */
  queryIndex?: 1 | 2;
}

/** A source of candidate retail-product URLs for one Shopee product. Finds URLs only — never fetches them, never asserts a price. */
export interface RetailUrlDiscoveryProvider {
  readonly providerName: string;
  discoverCandidateUrls(query: RetailUrlDiscoveryQuery, options?: RetailUrlDiscoveryOptions): Promise<RetailUrlDiscoveryResult>;
}
