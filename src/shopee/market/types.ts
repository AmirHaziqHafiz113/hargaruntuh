/**
 * Provider-neutral Malaysia market-price benchmark contracts. Pure types
 * only.
 *
 * The DealJudge (src/shopee/market-deal-judge.ts) never cares how these
 * observations were acquired — only src/shopee/market/*-provider.ts
 * modules know that. This keeps the door open for a future acquisition
 * provider (see that module's own doc for the audited gap) without
 * changing anything downstream.
 *
 * -----------------------------------------------------------------------------
 * Malaysia retail benchmark IS PRIMARY now (task: "Cheapskit should
 * primarily compare: SHOPEE CURRENT PRICE vs REAL MALAYSIAN RETAIL PRICE")
 * -----------------------------------------------------------------------------
 * Every observation MUST carry a source URL — src/shopee/market/benchmark.ts
 * drops any observation without one before it is ever counted toward a
 * benchmark; a price with no independently-checkable source is not
 * evidence Cheapskit will show an admin or a reader.
 */

import type { KnownRetailerUrl } from "./known-retailer-urls";

/**
 * Evidence priority, highest first. Never treat a random seller's own
 * "original price" as nationwide Malaysian RRP — that is
 * MARKETPLACE_REFERENCE_PRICE territory (src/shopee/validate-price-breakdown.ts),
 * a completely separate concept from these five.
 *
 * `VERIFIED_UNKNOWN_RETAILER` is a DELIBERATELY lower-trust tier — a
 * search-discovered domain that isn't already onboarded/known and isn't the
 * queried brand's own domain, but whose page passed every deterministic
 * verification check (see retail-discovery/unknown-retailer-verification.ts). It
 * counts toward the retail median (benchmark.ts never excludes it from the
 * price calculation itself) but is weighted DOWN for confidence purposes —
 * see benchmark.ts's own doc for exactly how.
 */
export const MARKET_EVIDENCE_SOURCE_TYPES = [
  "OFFICIAL_MY_RRP",
  "AUTHORIZED_RETAILER",
  "ESTABLISHED_RETAILER",
  "MARKETPLACE",
  "VERIFIED_UNKNOWN_RETAILER",
] as const;
export type MarketEvidenceSourceType = (typeof MARKET_EVIDENCE_SOURCE_TYPES)[number];

export type MarketObservationAvailability = "in_stock" | "out_of_stock" | "unknown";
export type IdentityConfidence = "HIGH" | "MEDIUM" | "LOW";

/** One independent Malaysia price observation for a specific product/model. `url` is REQUIRED and non-blank — see this module's own doc: no source URL means this observation can never be used. */
export interface MarketPriceObservation {
  merchantName: string;
  /** Best-effort listing title at the source, when available — display/transparency context only, never used for identity matching (identityConfidence already reflects that). */
  productTitle: string | null;
  price: number;
  url: string;
  availability: MarketObservationAvailability;
  sourceType: MarketEvidenceSourceType;
  /** ISO 8601 — when THIS observation was recorded (never re-derived/guessed at benchmark time). */
  observedAt: string;
  /** How confidently this observation was matched to the queried product — never counted toward the benchmark below MEDIUM (task: "Do not compare unrelated products"). */
  identityConfidence: IdentityConfidence;
  /** Cost-optimization (task Part B section 16): the DeepSeek match outcome that accepted this observation, present ONLY when identityConfidence is MEDIUM (an AI-resolved ambiguous match) — undefined for a deterministic HIGH match, which never called AI at all. Persisted so a FUTURE reuse of this exact URL (market/known-retailer-urls.ts) can skip re-calling DeepSeek when neither identity has materially changed. */
  aiOutcome?: string;
  /** Cost-optimization (task Part B section 16): the queried (Shopee-side) product identity's fingerprint at the moment this observation was accepted — see market/identity-fingerprint.ts. Compared against a FUTURE call's own fingerprint before ever reusing `aiOutcome` above; a mismatch means the query identity changed and DeepSeek must run again. */
  sourceIdentityFingerprint?: string;
}

export interface MarketPriceQuery {
  brand: string | null;
  model: string | null;
  modelNumber?: string | null;
  variant?: string | null;
  category?: string | null;
  /** The raw Shopee listing title, when available — used ONLY by an acquisition-backed provider (retail-benchmark-provider.ts) for AI ambiguous-match disambiguation; ignored by providers that don't need it (e.g. existing-data-provider.ts). */
  shopeeTitle?: string;
  /**
   * Best-effort, UNVERIFIED brand/model guesses from product-identity.ts's
   * discovery-eligibility assessment — populated ONLY when `brand`/`model`
   * are null (production bug fix: "KNOWN_BRANDS must not become a whitelist
   * for market discovery"). An acquisition-backed provider MAY use these as
   * a fallback search anchor when the real, curated `brand`/`model` are
   * absent; a provider that doesn't support unknown-brand discovery may
   * simply ignore them, same posture as `shopeeTitle`. Never treated as
   * confirmed identity — final evidence acceptance still runs through
   * retail-matching.ts's own strict, unchanged pipeline.
   */
  possibleBrand?: string | null;
  possibleModel?: string | null;
  /**
   * Cost-optimization (task Part B section 13/14): retailer URLs previously
   * ACCEPTED as evidence for this exact product, extracted from the
   * product's own last stored `marketBenchmark.observations`
   * (market/known-retailer-urls.ts). An acquisition-backed provider
   * (retail-benchmark-provider.ts) tries these FIRST, before ever spending
   * a Tavily search — "this URL was previously useful," never "this price
   * is still true," so every reuse still re-fetches and re-verifies the
   * page. A provider that doesn't support this (e.g. existing-data-
   * provider.ts) simply ignores the field, same posture as `shopeeTitle`.
   */
  knownRetailerUrls?: KnownRetailerUrl[];
}

export interface MarketPriceProviderResult {
  observations: MarketPriceObservation[];
}

/** A source of independent Malaysia price observations. The existing-Cheapskit-data provider (existing-data-provider.ts) is the only implementation today — see that file's own doc for the audited acquisition gap. */
export interface MalaysiaMarketPriceProvider {
  readonly providerName: string;
  fetchObservations(query: MarketPriceQuery): Promise<MarketPriceProviderResult>;
}
