/**
 * Deterministic Malaysia market-price benchmark calculation. Pure — no
 * database, no network, no AI. DeepSeek never performs this arithmetic
 * (task: "DeepSeek does NOT retrieve prices... does not calculate basic
 * arithmetic"); it only ever receives the ALREADY-COMPUTED result below.
 */

import type { MarketPriceObservation } from "./types";

export type MarketConfidence = "HIGH" | "MEDIUM" | "LOW" | "MARKET_MATCH_UNCERTAIN" | "INSUFFICIENT_EVIDENCE";

export interface MarketBenchmarkResult {
  status: "ok" | "INSUFFICIENT_EVIDENCE";
  officialRrp: number | null;
  /** The source URL for `officialRrp`, when available — a price with no checkable source is never used (see computeMarketBenchmark's own doc). Representative only when more than one OFFICIAL_MY_RRP observation exists (the first, in input order). */
  officialRrpUrl: string | null;
  medianRetailPrice: number | null;
  lowestRetailPrice: number | null;
  retailerCount: number;
  confidence: MarketConfidence;
  /** Retained for admin transparency — the exact observations the benchmark above was computed from, after URL/identity/outlier filtering. */
  observations: MarketPriceObservation[];
}

/** Build the `MARKET_MATCH_UNCERTAIN` state directly, WITHOUT ever querying a provider — used when product-identity confidence itself is too low to trust any comparison at all (task: "If match confidence is not sufficient: MARKET_MATCH_UNCERTAIN. Do not fabricate comparisons."). */
export const MARKET_MATCH_UNCERTAIN_RESULT: MarketBenchmarkResult = {
  status: "INSUFFICIENT_EVIDENCE",
  officialRrp: null,
  officialRrpUrl: null,
  medianRetailPrice: null,
  lowestRetailPrice: null,
  retailerCount: 0,
  confidence: "MARKET_MATCH_UNCERTAIN",
  observations: [],
};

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
 * against a worked example: [289, 299, 319, 699] -> preliminary median
 * 309 -> threshold 309*1.5=463.5 -> 699 excluded -> final median of the
 * remaining [289, 299, 319] = 299, matching "typical retail should remain
 * around ~RM299".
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
 * Confidence tiers — TRUST-WEIGHTED (credibility-semantics follow-up):
 * `VERIFIED_UNKNOWN_RETAILER` observations (a search-discovered domain that
 * passed every deterministic verification check but isn't already known/
 * official — see retail-discovery/unknown-retailer-verification.ts) still contribute
 * to the median/lowest price below, but count for LESS than a trusted
 * source (OFFICIAL_MY_RRP/AUTHORIZED_RETAILER/ESTABLISHED_RETAILER/
 * MARKETPLACE — every EXISTING evidence type retains its prior, unchanged
 * trust weight) when deciding confidence:
 *
 *   HIGH   — >=3 trusted retailer prices, OR official RRP + >=2 trusted.
 *            Never achievable from VERIFIED_UNKNOWN_RETAILER alone, no
 *            matter how many are gathered.
 *   MEDIUM — >=2 trusted, OR >=1 trusted + >=1 verified-unknown, OR >=3
 *            verified-unknown alone (volume substitutes for a single
 *            trusted anchor, but only past a real threshold).
 *   LOW    — exactly 1 qualifying observation total (trusted or verified-
 *            unknown) — the source is still shown, but never described as
 *            "typical Malaysia price" (task: say "Limited retail evidence"
 *            instead).
 *   INSUFFICIENT_EVIDENCE — zero observations; never fabricate a
 *            nationwide figure.
 */
function classifyConfidence(trustedCount: number, verifiedUnknownCount: number, hasOfficialRrp: boolean): MarketConfidence {
  if (trustedCount + verifiedUnknownCount === 0) {
    return "INSUFFICIENT_EVIDENCE";
  }

  if (trustedCount >= 3 || (hasOfficialRrp && trustedCount >= 2)) {
    return "HIGH";
  }

  if (trustedCount >= 2) {
    return "MEDIUM";
  }

  if (trustedCount >= 1 && verifiedUnknownCount >= 1) {
    return "MEDIUM";
  }

  if (verifiedUnknownCount >= 3) {
    return "MEDIUM";
  }

  return "LOW";
}

function hasUsableUrl(observation: MarketPriceObservation): boolean {
  return typeof observation.url === "string" && observation.url.trim().length > 0;
}

/**
 * Computes the Malaysia retail benchmark from a set of already-fetched
 * observations. Only in-stock observations with at least MEDIUM identity
 * confidence AND a real, non-blank source URL are ever counted (task: "No
 * source URL = observation cannot be used for the final benchmark" — a
 * URL-less observation is dropped here, before anything else, regardless
 * of how it got this far).
 *
 * `medianRetailPrice`/`lowestRetailPrice` are computed from CURRENT selling
 * prices only (`.price`) — a seller's own "original price" never enters
 * this calculation (task: "Do NOT use seller 'original prices' in the
 * median. Prefer actual current selling prices.").
 */
export function computeMarketBenchmark(rawObservations: MarketPriceObservation[]): MarketBenchmarkResult {
  const withUrl = rawObservations.filter(hasUsableUrl);

  const credible = withUrl.filter((observation) => observation.availability !== "out_of_stock" && observation.identityConfidence !== "LOW");

  const officialRrpObservations = credible.filter((observation) => observation.sourceType === "OFFICIAL_MY_RRP");
  const retailObservations = credible.filter((observation) => observation.sourceType !== "OFFICIAL_MY_RRP");

  const officialRrp = officialRrpObservations.length > 0 ? median(officialRrpObservations.map((observation) => observation.price)) : null;
  const officialRrpUrl = officialRrpObservations.length > 0 ? officialRrpObservations[0].url : null;

  if (retailObservations.length === 0) {
    return {
      status: officialRrp !== null ? "ok" : "INSUFFICIENT_EVIDENCE",
      officialRrp,
      officialRrpUrl,
      medianRetailPrice: null,
      lowestRetailPrice: null,
      retailerCount: 0,
      confidence: officialRrp !== null ? "LOW" : "INSUFFICIENT_EVIDENCE",
      observations: officialRrpObservations,
    };
  }

  const prices = retailObservations.map((observation) => observation.price);
  const nonOutlierPrices = excludeOutliers(prices);
  const excludedPrices = new Set(prices.filter((price) => !nonOutlierPrices.includes(price)));

  const keptObservations = retailObservations.filter((observation) => !excludedPrices.has(observation.price));

  const verifiedUnknownCount = keptObservations.filter((observation) => observation.sourceType === "VERIFIED_UNKNOWN_RETAILER").length;
  const trustedCount = keptObservations.length - verifiedUnknownCount;

  const confidence = classifyConfidence(trustedCount, verifiedUnknownCount, officialRrp !== null);

  return {
    status: "ok",
    officialRrp,
    officialRrpUrl,
    medianRetailPrice: median(nonOutlierPrices),
    lowestRetailPrice: Math.min(...nonOutlierPrices),
    retailerCount: keptObservations.length,
    confidence,
    observations: [...officialRrpObservations, ...keptObservations],
  };
}
