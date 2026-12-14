/**
 * Evidence fusion: one deterministic layer that turns history + market + RRP + seller price into a reference
 * price, a confidence, a deal-confidence and the single gate `safeForAutomatedActivation`.
 * DeepSeek never computes or overrides any of this; the pipeline stops before the judge when the gate is false.
 *
 * Hierarchy (strongest first)
 *   1. credible CURRENT market evidence (>= MEDIUM confidence)  + meaningful Cheapskit history  -> strongest
 *   2. credible current market evidence alone                    -> market
 *   3. meaningful Cheapskit history alone                        -> history, capped at MEDIUM, stricter gate
 *   4. official RRP                                              -> supporting only (can cap, can lift MEDIUM->HIGH)
 *   5. seller original_price                                     -> weakest: display / prefilter only, NEVER a reference
 *
 * Combining: when market and history AGREE (within AGREEMENT_TOLERANCE) the reference is their weighted blend
 * (market 60%, history 40%) and confidence rises one tier; when they DISAGREE the lower (more conservative) reference
 * wins and confidence falls one tier. Incompatible signals are never averaged blindly.
 *
 * The gate carries no discount floor for market-qualified evidence: the existing deal filter (src/watcher/deal-filter.ts)
 * keeps owning the activation thresholds. History-only is stricter (HISTORY_ONLY config).
 */

import { DEAL, HISTORY, HISTORY_ONLY } from "./config";
import type { Confidence, ContributingEvidence, DealConfidence, FusedEvidence, HistoricalPosition, HistoryStats, MarketStats, ReferenceSource } from "./types";

const AGREEMENT_TOLERANCE = 0.25;
const MARKET_WEIGHT = 0.6;
const MARKET_POSITION_BAND = 0.05;

const round2 = (value: number): number => Math.round(value * 100) / 100;
const TIERS: Confidence[] = ["INSUFFICIENT", "LOW", "MEDIUM", "HIGH"];

function shift(confidence: Confidence, delta: 1 | -1): Confidence {
  const index = TIERS.indexOf(confidence) + delta;

  return TIERS[Math.min(TIERS.length - 1, Math.max(1, index))];
}

export interface FusionInput {
  currentPrice: number;
  /** Listing-level (or variant-safe product-level) history; null when unavailable (outage / not loaded). */
  history: HistoryStats | null;
  market: MarketStats | null;
  sellerOriginalPrice: number | null;
}

function historyReference(history: HistoryStats): { value: number; windowDays: number } | null {
  for (const windowDays of [90, 60, 30] as const) {
    const stat = history.windows[windowDays];

    if (stat) {
      return { value: stat.median, windowDays };
    }
  }

  return null;
}

export function fuseEvidence(input: FusionInput): FusedEvidence {
  const { currentPrice, history, market, sellerOriginalPrice } = input;
  const contributing: ContributingEvidence[] = [];
  const ignored: FusedEvidence["ignored"] = [];
  const reasons: string[] = [];
  const unsafeReasons: string[] = [];

  const marketUsable = market !== null && market.median !== null && (market.confidence === "HIGH" || market.confidence === "MEDIUM");
  const historyMeaningful = history !== null && history.quality === "meaningful";
  const historyRef = history && historyMeaningful && !history.erratic ? historyReference(history) : null;
  const historyUsable = historyRef !== null;

  if (market && market.median !== null && !marketUsable) {
    ignored.push({
      kind: "market",
      reason: market.confidence === "LOW" ? "only one independent retailer — recorded but not enough to be a market reference" : "market evidence insufficient",
    });
  }

  if (market && market.informational.length > 0) {
    ignored.push({ kind: "market", reason: `${market.informational.length} low-quality observation(s) (marketplace/unknown retailer/ambiguous variant/stale) kept as context only` });
  }

  if (history && !historyMeaningful) {
    ignored.push({ kind: "history", reason: `history not meaningful (${history.quality}): ${history.qualityReasons.join(" ")}`.trim() });
  } else if (history && history.erratic) {
    ignored.push({ kind: "history", reason: "price history is too erratic to define a typical price" });
  }

  if (sellerOriginalPrice !== null) {
    ignored.push({ kind: "seller_original_price", reason: "the seller's own strike-through price is a claim, not independent evidence" });
  }

  let referencePrice: number | null = null;
  let referenceSource: ReferenceSource = "none";
  let confidence: Confidence = "INSUFFICIENT";
  let evidenceStrength = 0;

  if (marketUsable && market) {
    evidenceStrength += 1;
    contributing.push({ kind: "market", value: market.median as number, detail: `${market.retailerCount} retailer(s), ${market.confidence} confidence` });
    referencePrice = market.median as number;
    referenceSource = "market";
    confidence = market.confidence;

    if (historyUsable && historyRef) {
      evidenceStrength += 1;
      contributing.push({ kind: "history", value: historyRef.value, detail: `${historyRef.windowDays}-day median` });

      const gap = Math.abs((market.median as number) - historyRef.value) / (market.median as number);

      if (gap <= AGREEMENT_TOLERANCE) {
        referencePrice = round2((market.median as number) * MARKET_WEIGHT + historyRef.value * (1 - MARKET_WEIGHT));
        referenceSource = "market_and_history";
        confidence = shift(confidence, 1);
        reasons.push("Market prices and Cheapskit's own price history agree.");
      } else {
        referencePrice = Math.min(market.median as number, historyRef.value);
        confidence = shift(confidence, -1);
        reasons.push("Market prices and Cheapskit's price history disagree — the more conservative reference is used.");
      }
    }
  } else if (historyUsable && historyRef && history) {
    evidenceStrength += 1;
    contributing.push({ kind: "history", value: historyRef.value, detail: `${historyRef.windowDays}-day median over ${history.sampleCount} observations` });
    referencePrice = historyRef.value;
    referenceSource = "history";
    confidence = HISTORY_ONLY.MAX_CONFIDENCE;
    reasons.push("Based on Cheapskit's own price history only (no external market evidence).");
  }

  const officialRrp = market?.officialRrp ?? null;

  if (officialRrp !== null) {
    contributing.push({ kind: "official_rrp", value: officialRrp, detail: "official Malaysian RRP (supporting evidence only)" });

    if (referencePrice !== null) {
      if (officialRrp < referencePrice) {
        reasons.push("The reference was capped at the official RRP.");
        referencePrice = officialRrp;
      } else if (confidence === "MEDIUM" && market && market.retailerCount >= 2 && referenceSource !== "history") {
        confidence = "HIGH";
        reasons.push("Official RRP is consistent with the market reference.");
      }
    }
  }

  if (referencePrice === null) {
    // Informational only: never the basis of automation.
    if (officialRrp !== null) {
      referenceSource = "official_rrp";
      ignored.push({ kind: "official_rrp", reason: "an RRP alone is not what the product normally sells for" });
    } else if (sellerOriginalPrice !== null) {
      referenceSource = "seller_original_price";
    }
  }

  const discountVsReferencePct = referencePrice !== null && referencePrice > 0 ? round2(((referencePrice - currentPrice) / referencePrice) * 100) : null;

  // ---- the gate ---------------------------------------------------------------------------------------------
  if (referencePrice === null) {
    unsafeReasons.push("No independent reference price (credible market evidence or meaningful price history).");
  } else if (currentPrice >= referencePrice) {
    unsafeReasons.push("The current price is not below the reference price.");
  }

  if (referencePrice !== null && referenceSource === "history") {
    if ((discountVsReferencePct ?? 0) < HISTORY_ONLY.MIN_DISCOUNT_VS_MEDIAN_PCT) {
      unsafeReasons.push(`History-only evidence needs a discount of at least ${HISTORY_ONLY.MIN_DISCOUNT_VS_MEDIAN_PCT}% against the typical price.`);
    }

    if (!history || !(HISTORY_ONLY.REQUIRED_POSITIONS as readonly string[]).includes(history.position)) {
      unsafeReasons.push("History-only evidence needs the price to be at or near its historical low.");
    }
  }

  const evidenceQualifies = marketUsable || historyUsable;
  const safeForAutomatedActivation = evidenceQualifies && unsafeReasons.length === 0 && (confidence === "MEDIUM" || confidence === "HIGH");

  if (evidenceQualifies && !safeForAutomatedActivation && unsafeReasons.length === 0) {
    unsafeReasons.push("Evidence confidence is too low for automated activation.");
  }

  // ---- positions ----------------------------------------------------------------------------------------------
  const historicalPosition: HistoricalPosition = history && history.quality !== "insufficient" ? history.position : "insufficient_history";
  const marketMedian = market?.median ?? null;
  const marketPosition: FusedEvidence["marketPosition"] =
    marketMedian === null
      ? "no_market_data"
      : currentPrice <= marketMedian * (1 - MARKET_POSITION_BAND)
        ? "below_market_median"
        : currentPrice >= marketMedian * (1 + MARKET_POSITION_BAND)
          ? "above_market_median"
          : "at_market_median";

  // ---- deal confidence (deterministic, before the judge) ---------------------------------------------------------
  const pct = discountVsReferencePct ?? 0;
  const atLow = historicalPosition === "new_historical_low" || historicalPosition === "new_90d_low" || historicalPosition === "near_90d_low";
  let dealConfidence: DealConfidence;

  if (referencePrice === null) {
    dealConfidence = "INSUFFICIENT";
  } else if (!safeForAutomatedActivation) {
    dealConfidence = "LOW";
  } else if (confidence === "HIGH" && pct >= DEAL.MIN_DISCOUNT_PCT.VERY_HIGH && (market?.retailerCount ?? 0) >= DEAL.VERY_HIGH_MIN_RETAILERS && (atLow || historyMeaningful)) {
    dealConfidence = "VERY_HIGH";
  } else if ((confidence === "HIGH" && pct >= DEAL.MIN_DISCOUNT_PCT.HIGH) || (confidence === "MEDIUM" && evidenceStrength >= 2 && pct >= DEAL.MIN_DISCOUNT_PCT.HIGH)) {
    dealConfidence = "HIGH";
  } else if (pct >= DEAL.MIN_DISCOUNT_PCT.MEDIUM) {
    dealConfidence = "MEDIUM";
  } else {
    dealConfidence = "LOW";
  }

  return {
    referencePrice,
    referenceSource,
    confidence,
    evidenceStrength,
    currentPrice,
    discountVsReferencePct,
    historicalPosition,
    marketPosition,
    marketMedian,
    median90d: history?.windows[90]?.median ?? null,
    median60d: history?.windows[60]?.median ?? null,
    median30d: history?.windows[30]?.median ?? null,
    historicalLow90d: history?.windows[90]?.low ?? null,
    officialRrp,
    marketRetailerCount: market?.retailerCount ?? 0,
    historyQuality: history?.quality ?? "insufficient",
    contributing,
    ignored,
    reasons,
    safeForAutomatedActivation,
    unsafeReasons: safeForAutomatedActivation ? [] : unsafeReasons,
    dealConfidence,
  };
}

/** Exposed for tests/docs: the constants the position labels use. */
export const NEAR_LOW_TOLERANCE = HISTORY.NEAR_LOW_TOLERANCE;
