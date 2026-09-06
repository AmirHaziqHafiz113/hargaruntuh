/**
 * Provider-neutral Malaysia market-price benchmark contracts (task Part B
 * section 8: "Create a provider-neutral layer, conceptually:
 * MalaysiaMarketPriceProvider"). Pure types only.
 *
 * The DealJudge (src/shopee/market-deal-judge.ts) never cares how these
 * observations were acquired — only src/shopee/market/*-provider.ts
 * modules know that. This keeps the door open for a future acquisition
 * provider (see that module's own doc for the audited gap) without
 * changing anything downstream.
 */

/** Evidence priority (task section 10), highest first. Never treat a random seller's own "original price" as nationwide Malaysian RRP — that is MARKETPLACE_REFERENCE_PRICE territory (src/shopee/validate-price-breakdown.ts), a completely separate concept from these four. */
export const MARKET_EVIDENCE_SOURCE_TYPES = [
  "OFFICIAL_MY_RRP",
  "AUTHORIZED_RETAILER_REFERENCE",
  "RETAILER_CURRENT_PRICE",
  "MARKETPLACE_CURRENT_PRICE",
] as const;
export type MarketEvidenceSourceType = (typeof MARKET_EVIDENCE_SOURCE_TYPES)[number];

export type MarketObservationAvailability = "in_stock" | "out_of_stock" | "unknown";
export type IdentityConfidence = "HIGH" | "MEDIUM" | "LOW";

/** One independent Malaysia price observation for a specific product/model. */
export interface MarketPriceObservation {
  merchant: string;
  url: string;
  price: number;
  referencePrice: number | null;
  availability: MarketObservationAvailability;
  sourceType: MarketEvidenceSourceType;
  /** ISO 8601 — when THIS observation was recorded (never re-derived/guessed at benchmark time). */
  capturedAt: string;
  /** How confidently this observation was matched to the queried product — never counted toward the benchmark below MEDIUM (task section 7: "Do not compare unrelated products"). */
  identityConfidence: IdentityConfidence;
}

export interface MarketPriceQuery {
  brand: string | null;
  model: string | null;
  modelNumber?: string | null;
  variant?: string | null;
  category?: string | null;
}

export interface MarketPriceProviderResult {
  observations: MarketPriceObservation[];
}

/** A source of independent Malaysia price observations. The existing-Cheapskit-data provider (existing-data-provider.ts) is the only implementation today — see that file's own doc for the audited acquisition gap. */
export interface MalaysiaMarketPriceProvider {
  readonly providerName: string;
  fetchObservations(query: MarketPriceQuery): Promise<MarketPriceProviderResult>;
}
