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
 * see brave/brave-retail-url-discovery.ts's own doc for why search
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

/** A source of candidate retail-product URLs for one Shopee product. Finds URLs only — never fetches them, never asserts a price. */
export interface RetailUrlDiscoveryProvider {
  readonly providerName: string;
  discoverCandidateUrls(query: RetailUrlDiscoveryQuery): Promise<RetailUrlDiscoveryResult>;
}
