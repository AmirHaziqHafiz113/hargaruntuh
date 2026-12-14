export type EvidenceQuality = "HIGH" | "MEDIUM" | "LOW";
export type Confidence = "HIGH" | "MEDIUM" | "LOW" | "INSUFFICIENT";
export type DealConfidence = "VERY_HIGH" | "HIGH" | "MEDIUM" | "LOW" | "INSUFFICIENT";

/** How safely a retailer/listing observation can be compared with the product being judged. */
export type VariantSafety = "exact_variant" | "likely_same_variant" | "ambiguous_variant" | "unknown_variant";
/** Variant comparison result incl. the one verdict that is REJECTED outright. */
export type VariantVerdict = VariantSafety | "mismatched_variant";

export interface PricePoint {
  price: number;
  /** ISO 8601 */
  observedAt: string;
}

export type HistoryQuality = "insufficient" | "limited" | "meaningful" | "stale";

export type HistoricalPosition =
  | "new_historical_low"
  | "new_90d_low"
  | "near_90d_low"
  | "below_90d_median"
  | "normal_price"
  | "above_typical_price"
  | "insufficient_history";

export interface WindowStat {
  windowDays: number;
  sampleCount: number;
  distinctDays: number;
  median: number;
  low: number;
  high: number;
}

export interface HistoryStats {
  currentPrice: number;
  previousObservedPrice: number | null;
  sampleCount: number;
  distinctDays: number;
  spanDays: number;
  firstSeen: string | null;
  lastSeen: string | null;
  /** Window statistics — ABSENT when the window lacks data (never manufactured). */
  windows: { 7?: WindowStat; 30?: WindowStat; 60?: WindowStat; 90?: WindowStat };
  allTimeLow: number | null;
  allTimeHigh: number | null;
  /** Lowest price BEFORE the current price run began (null when there is nothing earlier). */
  previousLow: number | null;
  /** (current − previousLow) / previousLow × 100 — negative = below the previous low. */
  pctVsPreviousLow: number | null;
  pctBelowMedian: { 30?: number; 60?: number; 90?: number };
  /** (high − low) / median over the longest available window. */
  volatilityRatio: number | null;
  erratic: boolean;
  quality: HistoryQuality;
  /** Human-readable reasons the history is not (yet) meaningful. */
  qualityReasons: string[];
  position: HistoricalPosition;
  positionWindowDays: number | null;
}

export interface ObservationInput {
  merchantName: string;
  hostname: string;
  sourceType: "OFFICIAL_MY_RRP" | "AUTHORIZED_RETAILER" | "ESTABLISHED_RETAILER" | "MARKETPLACE" | "VERIFIED_UNKNOWN_RETAILER";
  productTitle: string | null;
  price: number;
  url: string;
  availability: "in_stock" | "out_of_stock" | "unknown";
  identityConfidence: "HIGH" | "MEDIUM" | "LOW";
  variantSafety: VariantSafety;
  observedAt: string;
  isOfficialRrp: boolean;
}

export interface QualifiedObservation extends ObservationInput {
  quality: EvidenceQuality;
  ageDays: number;
}

export interface RejectedObservation {
  url: string;
  hostname: string;
  price: number;
  reasons: string[];
}

export interface MarketStats {
  /** Retail (non-RRP) price statistics over ACCEPTED observations, outliers excluded. */
  median: number | null;
  low: number | null;
  high: number | null;
  observationCount: number;
  /** Distinct hostnames behind the accepted retail observations. */
  retailerCount: number;
  /** Freshest / oldest accepted observation age in days. */
  newestAgeDays: number | null;
  oldestAgeDays: number | null;
  /** Number of accepted observations of each quality. */
  qualityCounts: { HIGH: number; MEDIUM: number; LOW: number };
  confidence: Confidence;
  officialRrp: number | null;
  officialRrpUrl: string | null;
  accepted: QualifiedObservation[];
  rejected: RejectedObservation[];
  /** Observations accepted for context but too weak to count toward the reference (LOW quality). */
  informational: QualifiedObservation[];
}

export type ReferenceSource = "market_and_history" | "market" | "history" | "official_rrp" | "seller_original_price" | "none";

export interface ContributingEvidence {
  kind: "market" | "history" | "official_rrp" | "seller_original_price";
  value: number;
  detail: string;
}

export interface FusedEvidence {
  referencePrice: number | null;
  referenceSource: ReferenceSource;
  confidence: Confidence;
  /** Number of independent evidence kinds that qualified (market, history). */
  evidenceStrength: number;
  currentPrice: number;
  discountVsReferencePct: number | null;
  historicalPosition: HistoricalPosition;
  marketPosition: "below_market_median" | "at_market_median" | "above_market_median" | "no_market_data";
  marketMedian: number | null;
  median90d: number | null;
  median60d: number | null;
  median30d: number | null;
  historicalLow90d: number | null;
  officialRrp: number | null;
  marketRetailerCount: number;
  historyQuality: HistoryQuality;
  contributing: ContributingEvidence[];
  ignored: Array<{ kind: string; reason: string }>;
  reasons: string[];
  /** The deterministic gate. Nothing downstream (not even the AI judge) may override `false`. */
  safeForAutomatedActivation: boolean;
  /** Why activation is unsafe, when it is. */
  unsafeReasons: string[];
  dealConfidence: DealConfidence;
}
