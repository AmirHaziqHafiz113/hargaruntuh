/**
 * Pure deal logic: price-history interpretation and scoring.
 *
 * No database, no clock, no randomness — the same inputs always produce the
 * same output, which is what makes this independently testable.
 */

import {
  DEAL_ALGORITHM_VERSION,
  dealActivation,
  dealQualification,
  reviewTiers,
  scoreScales,
  scoreWeights,
} from "./config";
import type {
  DealAssessment,
  PriceDropInput,
  PriceObservation,
  ScoreComponents,
} from "./types";

/** Two decimal places, applied consistently to every stored number. */
function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function clamp01(value: number): number {
  if (value < 0) {
    return 0;
  }

  return value > 1 ? 1 : value;
}

/**
 * Finds the immediately preceding DISTINCT price for a listing.
 *
 * `observations` must be ordered newest first. The walk is:
 *   1. locate the most recent observation that represents the current price,
 *   2. from there, step back to the first observation with a different price.
 *
 * Returns null when the drop cannot be established — no observation matches the
 * current price (history is behind the listing, so nothing can be trusted), or
 * there is only one distinct price so far.
 *
 * This deliberately compares against the PREVIOUS price, not the historical
 * maximum: for a history of 899 -> 649 -> 699 -> 599, the previous price is
 * 699, not 899. Historical-low logic is a separate, later concern.
 */
export function findPreviousDistinctPrice(
  observations: PriceObservation[],
  currentPrice: number
): number | null {
  const startIndex = observations.findIndex(
    (observation) => observation.price === currentPrice
  );

  if (startIndex === -1) {
    return null;
  }

  for (let i = startIndex + 1; i < observations.length; i += 1) {
    if (observations[i].price !== currentPrice) {
      return observations[i].price;
    }
  }

  return null;
}

/** 10% -> 20pts, 20% -> 40pts, 30%+ -> 60pts. Linear, capped. */
function priceDropPoints(discountPercent: number): number {
  const ratio = clamp01(discountPercent / scoreScales.fullPriceDropAtPercent);

  return round2(ratio * scoreWeights.priceDrop);
}

/** Linear to a cap, so a very expensive item cannot run away with the score. */
function savingsPoints(savingsAmount: number): number {
  const ratio = clamp01(savingsAmount / scoreScales.fullSavingsAtAmount);

  return round2(ratio * scoreWeights.savings);
}

/**
 * Scales the rating band that actually discriminates quality. A missing rating
 * scores 0 — no bonus, but never a deduction.
 */
function ratingPoints(rating: number | null): number {
  if (rating === null || !Number.isFinite(rating)) {
    return 0;
  }

  const span = scoreScales.ratingCeiling - scoreScales.ratingFloor;
  const ratio = clamp01((rating - scoreScales.ratingFloor) / span);

  return round2(ratio * scoreWeights.rating);
}

/** Bounded tiers. A missing review count scores 0, never negative. */
function reviewPoints(reviewCount: number | null): number {
  if (reviewCount === null || !Number.isFinite(reviewCount)) {
    return 0;
  }

  for (const tier of reviewTiers) {
    if (reviewCount >= tier.minReviews) {
      return tier.points;
    }
  }

  return 0;
}

/**
 * Assesses one price drop: whether it qualifies, what it scores, and which
 * status it should take.
 *
 * Thresholds are compared against the ROUNDED savings and discount, so the
 * decision always agrees with the numbers written to the database. The score is
 * the sum of the already-rounded components, so `reason.components` adds up
 * exactly to `deals.score`.
 */
export function assessDeal(input: PriceDropInput): DealAssessment {
  const { currentPrice, previousPrice } = input;

  const savingsAmount = round2(previousPrice - currentPrice);
  const discountPercent =
    previousPrice > 0 ? round2((savingsAmount / previousPrice) * 100) : 0;

  const components: ScoreComponents = {
    priceDrop: priceDropPoints(discountPercent),
    savings: savingsPoints(savingsAmount),
    rating: ratingPoints(input.rating),
    reviews: reviewPoints(input.reviewCount),
  };

  const score = round2(
    components.priceDrop +
      components.savings +
      components.rating +
      components.reviews
  );

  const qualifies =
    currentPrice < previousPrice &&
    discountPercent >= dealQualification.minDiscountPercent &&
    savingsAmount >= dealQualification.minSavingsAmount;

  const status = qualifies
    ? score >= dealActivation.minScoreForActive
      ? "active"
      : "candidate"
    : null;

  return {
    qualifies,
    savingsAmount,
    discountPercent,
    score,
    components,
    status,
    reason: {
      algorithmVersion: DEAL_ALGORITHM_VERSION,
      previousPrice,
      currentPrice,
      savingsAmount,
      discountPercent,
      components,
    },
  };
}
