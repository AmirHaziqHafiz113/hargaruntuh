/**
 * Malaysia Retail Price ACQUISITION contracts — pure types only.
 *
 * Deliberately separate from ./types.ts's `MalaysiaMarketPriceProvider`:
 * that contract is for NORMALIZED, ACCEPTED market observations feeding the
 * benchmark (benchmark.ts). This one is for RAW CANDIDATE retail listings —
 * unverified, unmatched, gathered on-demand for ONE Shopee product — before
 * product-identity matching (retail-matching.ts) decides whether each
 * candidate becomes an accepted `MarketPriceObservation` at all. Acquisition
 * and benchmarking must never be mixed into one step (task's own explicit
 * instruction).
 */

export interface RetailAcquisitionQuery {
  brand: string | null;
  model: string | null;
  modelNumber?: string | null;
  variant?: string | null;
  category?: string | null;
  /** `${brand} ${model}`-shaped search text — what a retailer sitemap/URL slug is matched against. */
  searchName: string;
}

export type RetailCandidateAvailability = "in_stock" | "out_of_stock" | "unknown";

/** extract.ts's `ProductConfirmation.outcome`, narrowed to the two values a `RetailCandidate` can ever carry — a `not_product` page never reaches this far (retail-fetch.ts already rejects it as `not_a_product` before building a candidate at all). */
export type RetailCandidatePageConfirmation = "confirmed_product" | "probable_product";

/** One raw, UNVERIFIED candidate observation from a retailer product page — not yet checked for product-identity match. */
export interface RetailCandidate {
  merchant: string;
  title: string;
  url: string;
  currentPrice: number;
  currency: string;
  availability: RetailCandidateAvailability;
  /** ISO 8601 — when this candidate page was actually fetched. */
  capturedAt: string;
  /**
   * How confidently extractProductFromHtml's structural confirmation
   * recognised this as a genuine product page — reused (not re-derived) by
   * retail-discovery/unknown-retailer-verification.ts as the deterministic proxy for
   * "clear purchase-commerce context", since `confirmed_product` already
   * requires either an explicit structured Product declaration or a
   * corroborated type/URL signal (see confirm.ts's own doc) — a stronger,
   * already-computed signal than a fresh raw-HTML cart/buy keyword scan
   * would be.
   */
  pageConfirmation: RetailCandidatePageConfirmation;
}

export interface RetailAcquisitionResult {
  candidates: RetailCandidate[];
}

/**
 * A source of RAW candidate retail observations for one Shopee product,
 * gathered on-demand and read-only — never the normalized/accepted market
 * evidence itself. See ./on-demand-retail-acquisition.ts for the one real
 * implementation.
 */
export interface MalaysiaRetailAcquisitionProvider {
  readonly providerName: string;
  acquireCandidates(query: RetailAcquisitionQuery): Promise<RetailAcquisitionResult>;
}
