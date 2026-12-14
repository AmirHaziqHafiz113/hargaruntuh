/**
 * The ONLY source of numbers a marketing claim may use. Computed from stored evidence; a seller's own strike-through
 * ("original") price never reaches here as a reference unless Stage 11 independently corroborated it.
 */

import { MARKETING } from "./config";
import type { MarketingDealFacts, VerifiedEconomics } from "./types";

const INDEPENDENT_SOURCES = new Set(["market_and_history", "market", "history", "official_rrp"]);
const HOUR_MS = 3_600_000;

export function isIndependentReferenceSource(source: string | undefined | null): boolean {
  return source !== undefined && source !== null && INDEPENDENT_SOURCES.has(source);
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

export function computeEconomics(facts: MarketingDealFacts, now: Date): VerifiedEconomics {
  const intel = facts.intelligence;
  const independent = intel !== null && isIndependentReferenceSource(intel.referenceSource);
  // The reference comes from the fused snapshot (independent evidence), never from deals.reference_price, which can be a
  // seller-supplied figure — a deal reconciled onto a snapshot keeps its old reference_price untouched.
  const snapshotReference = intel?.referencePrice ?? null;
  const reference = independent && snapshotReference !== null && snapshotReference > facts.currentPrice ? snapshotReference : null;
  const savingRm = reference !== null ? round2(reference - facts.currentPrice) : null;
  const savingPct = reference !== null && savingRm !== null ? Math.round((savingRm / reference) * 100) : null;

  const median = intel?.marketPosition === "below_market_median" && intel.marketRetailerCount >= 1 && intel.marketMedian !== null && intel.marketMedian > facts.currentPrice ? intel.marketMedian : null;
  const belowMarketRm = median !== null ? round2(median - facts.currentPrice) : null;
  const belowMarketPct = median !== null && belowMarketRm !== null ? Math.round((belowMarketRm / median) * 100) : null;

  const meaningfulHistory = intel?.historyQuality === "meaningful";
  const historicalLow = !intel || !meaningfulHistory ? null : intel.historicalPosition === "new_historical_low" ? "all_time_observed" : intel.historicalPosition === "new_90d_low" ? "90_day" : null;

  const untilExpiry = facts.expiresAt ? Date.parse(facts.expiresAt) - now.getTime() : Number.NaN;

  return {
    reference,
    savingRm,
    savingPct,
    marketMedian: median,
    belowMarketRm,
    belowMarketPct,
    historicalLow,
    endsWithin24h: Number.isFinite(untilExpiry) && untilExpiry > 0 && untilExpiry <= 24 * HOUR_MS,
    lowStock: facts.stock === "low_stock",
  };
}

/** True when the deal saves enough to be worth promoting (marketing value, separate from deal quality). */
export function hasPromotableSaving(economics: VerifiedEconomics): boolean {
  return (economics.savingPct ?? 0) >= MARKETING.MIN_SAVING_PCT || (economics.savingRm ?? 0) >= MARKETING.MIN_SAVING_RM || economics.historicalLow !== null || (economics.belowMarketRm ?? 0) >= MARKETING.MIN_SAVING_RM;
}
