/**
 * Every tunable number the deal engine uses.
 *
 * Deliberately central: no thresholds or weights are written inline anywhere
 * else, so the algorithm can be retuned in one place and `algorithmVersion`
 * bumped alongside it.
 */

/** Stamped into `deals.reason`. Bump whenever the formula changes meaningfully. */
export const DEAL_ALGORITHM_VERSION = "v1";

/**
 * A price drop must clear BOTH thresholds. Percent alone would flag a 15% drop
 * on an RM8 item; ringgit alone would flag RM12 off an RM900 item.
 */
export const dealQualification = {
  minDiscountPercent: 10,
  minSavingsAmount: 10,
} as const;

/** Qualifying drops at or above this score go straight to `active`. */
export const dealActivation = {
  minScoreForActive: 60,
} as const;

/** Maximum points per component. These sum to 100. */
export const scoreWeights = {
  priceDrop: 60,
  savings: 20,
  rating: 10,
  reviews: 10,
} as const;

export const scoreScales = {
  /**
   * Discount percent earning the full price-drop component. Linear below it,
   * capped above: 10% -> 20pts, 20% -> 40pts, 30%+ -> 60pts.
   */
  fullPriceDropAtPercent: 30,
  /**
   * Ringgit savings earning the full savings component. The cap is what stops
   * expensive products from dominating the ranking permanently.
   */
  fullSavingsAtAmount: 250,
  /** Ratings at or below this earn no rating points. */
  ratingFloor: 3,
  /** Rating earning the full rating component. */
  ratingCeiling: 5,
} as const;

/**
 * Review-count tiers, descending. First match wins.
 *
 * A listing with no review count scores 0 here — no bonus, but never a
 * deduction. Rating and reviews together are only 20 of 100 points, so a
 * listing carrying no marketplace metadata at all can still reach 80.
 */
export const reviewTiers = [
  { minReviews: 1000, points: 10 },
  { minReviews: 500, points: 8 },
  { minReviews: 100, points: 6 },
  { minReviews: 25, points: 4 },
  { minReviews: 1, points: 2 },
] as const;

/**
 * How many recent observations to read per listing when looking for the
 * previous distinct price. Bounded so a long-lived listing cannot pull an
 * unbounded history into memory.
 */
export const priceHistoryLookback = 20;

/**
 * Step 1 Part 9: minimum age (seconds) a website deal candidate must reach
 * before independent second verification is allowed to run — never
 * verified/activated from the SAME fetch that first discovered it. Used by
 * src/deals/website-repository.ts's loadDueWebsiteDealCandidates() and
 * src/operations/scheduler/run-due-website-deal-verifications.ts.
 */
export const WEBSITE_DEAL_MIN_VERIFICATION_AGE_SECONDS = 60;
