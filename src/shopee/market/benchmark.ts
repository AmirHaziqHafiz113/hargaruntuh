/**
 * Deterministic Malaysia market-price benchmark calculation (task Part B
 * sections 11-13). Pure — no database, no network, no AI. DeepSeek never
 * performs this arithmetic (task section 11: "Do not let DeepSeek
 * calculate basic arithmetic"); it only ever receives the ALREADY-COMPUTED
 * result below.
 */

import type { MarketPriceObservation } from "./types";

export type MarketConfidence = "HIGH" | "MEDIUM" | "LOW" | "INSUFFICIENT_EVIDENCE";

export interface MarketBenchmarkResult {
  status: "ok" | "INSUFFICIENT_EVIDENCE";
  officialRrp: number | null;
  medianMarketPrice: number | null;
  lowestCrediblePrice: number | null;
  observationCount: number;
  confidence: MarketConfidence;
  /** Retained for admin transparency (task section 17) — the exact observations the benchmark above was computed from, after identity/outlier filtering. */
  observations: MarketPriceObservation[];
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function median(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);

  return sorted.length % 2 === 0 ? round2((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

/**
 * A price is dropped as an implausible outlier when it sits more than
 * OUTLIER_RATIO times ABOVE, or below 1/OUTLIER_RATIO of, a preliminary
 * median of the full set — a simple, deterministic, and DOCUMENTED
 * heuristic (not a rigorous statistical method) chosen because classic
 * IQR-based outlier detection breaks down with the very small sample
 * sizes (often well under 10) this domain actually produces. Verified
 * against task section 11's own worked example: [289, 299, 319, 699] ->
 * preliminary median 309 -> threshold 309*1.5=463.5 -> 699 excluded ->
 * final median of the remaining [289, 299, 319] = 299, matching "typical
 * market should remain around ~RM299".
 */
const OUTLIER_RATIO = 1.5;

function excludeOutliers(prices: number[]): number[] {
  if (prices.length < 3) {
    // Too few points to distinguish "outlier" from "genuine spread" at all
    // — every point is kept.
    return prices;
  }

  const preliminaryMedian = median(prices);
  const upperBound = preliminaryMedian * OUTLIER_RATIO;
  const lowerBound = preliminaryMedian / OUTLIER_RATIO;

  const kept = prices.filter((price) => price <= upperBound && price >= lowerBound);

  // Never let outlier exclusion collapse the set to nothing (e.g. every
  // price is technically outside a razor-thin band) — keep the original
  // set rather than silently discarding all evidence.
  return kept.length > 0 ? kept : prices;
}

/**
 * Confidence tiers (task section 12):
 *   HIGH   — official RRP + >=2 independent retailer prices, OR >=3 credible independent retailer prices.
 *   MEDIUM — 2 credible prices.
 *   LOW    — only 1 independent observation.
 *   INSUFFICIENT_EVIDENCE — zero observations; never fabricate a nationwide figure.
 */
function classifyConfidence(observationCount: number, hasOfficialRrp: boolean): MarketConfidence {
  if (observationCount === 0) {
    return "INSUFFICIENT_EVIDENCE";
  }

  if (observationCount >= 3 || (hasOfficialRrp && observationCount >= 2)) {
    return "HIGH";
  }

  if (observationCount === 2) {
    return "MEDIUM";
  }

  return "LOW";
}

/**
 * Computes the Malaysia market benchmark from a set of already-fetched
 * observations. Only in-stock observations with at least MEDIUM identity
 * confidence are ever counted (task section 7: "Do not compare unrelated
 * products"; section 11: "sufficiently matched, in-stock... observations").
 */
export function computeMarketBenchmark(rawObservations: MarketPriceObservation[]): MarketBenchmarkResult {
  const credible = rawObservations.filter(
    (observation) => observation.availability !== "out_of_stock" && observation.identityConfidence !== "LOW"
  );

  const officialRrpObservations = credible.filter((observation) => observation.sourceType === "OFFICIAL_MY_RRP");
  const retailerObservations = credible.filter((observation) => observation.sourceType !== "OFFICIAL_MY_RRP");

  const officialRrp = officialRrpObservations.length > 0 ? median(officialRrpObservations.map((observation) => observation.price)) : null;

  if (retailerObservations.length === 0) {
    return {
      status: officialRrp !== null ? "ok" : "INSUFFICIENT_EVIDENCE",
      officialRrp,
      medianMarketPrice: null,
      lowestCrediblePrice: null,
      observationCount: 0,
      confidence: officialRrp !== null ? "LOW" : "INSUFFICIENT_EVIDENCE",
      observations: officialRrpObservations,
    };
  }

  const prices = retailerObservations.map((observation) => observation.price);
  const nonOutlierPrices = excludeOutliers(prices);
  const excludedPrices = new Set(prices.filter((price) => !nonOutlierPrices.includes(price)));

  const keptObservations = retailerObservations.filter((observation) => !excludedPrices.has(observation.price));

  const confidence = classifyConfidence(keptObservations.length, officialRrp !== null);

  return {
    status: "ok",
    officialRrp,
    medianMarketPrice: median(nonOutlierPrices),
    lowestCrediblePrice: Math.min(...nonOutlierPrices),
    observationCount: keptObservations.length,
    confidence,
    observations: [...officialRrpObservations, ...keptObservations],
  };
}
