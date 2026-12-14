/**
 * Every Stage 13 threshold in ONE module. Deliberately conservative: one high-performing post is never enough to call an
 * angle superior. Changing a number here is a visible, reviewable decision — nothing else in Stage 13 hides a cut-off.
 */

export const WINDOWS = {
  SHORT_DAYS: 7,
  MEDIUM_DAYS: 30,
  LONG_DAYS: 90,
} as const;

/** Clicks after publishing that count towards a post (fixed horizon so older posts do not win by simply being older). */
export const POST_CLICK_HORIZON_HOURS = 48;

/** A comparison of two windows is only meaningful with this much data in the PRIOR window and in total. */
export const BASELINE = {
  MIN_PRIOR: 10,
  MIN_TOTAL: 20,
  /** recent / prior at or above this = rising; at or below the inverse = declining. */
  RISE_RATIO: 1.5,
  DECLINE_RATIO: 0.5,
  MIN_ABS_RISE: 8,
} as const;

/** Confidence tiers. A signal must clear EVERY criterion of a tier to earn it. */
export const CONFIDENCE = {
  EARLY: { minSample: 20, minEntities: 3, minDays: 4 },
  MODERATE: { minSample: 50, minEntities: 5, minDays: 7, minConsistency: 0.6 },
  STRONG: { minSample: 150, minEntities: 10, minDays: 14, minConsistency: 0.7, minRecentShare: 0.2 },
} as const;

/** Group-comparison rules (angle / platform / variant / time window). */
export const GROUPS = {
  /** Minimum matured published posts in a group before it is compared at all. */
  MIN_POSTS_PER_GROUP: 3,
  OUTPERFORM_RATIO: 1.5,
  UNDERPERFORM_RATIO: 0.67,
} as const;

export const FATIGUE = {
  MIN_PRODUCTS: 3,
  MIN_SHARE_DECLINING: 0.7,
  /** A later post counts as fatigued when it earns less than this share of the first post's horizon clicks. */
  DECLINE_SHARE: 0.5,
} as const;

export const DISCOVERY = {
  MIN_SELECTIONS_PER_TARGET: 2,
  HIGH_RATIO: 1.5,
  LOW_RATIO: 0.5,
  /** Advisory score points per confidence tier (Stage 10 score scale is ~0-100). */
  ADJUSTMENT: { EARLY_SIGNAL: 2, MODERATE_SIGNAL: 5, STRONG_SIGNAL: 8 },
} as const;

/** Data-quality cut-offs for the readiness status. */
export const QUALITY = {
  MIN_CLICKS_FOR_STATUS: 20,
  HEALTHY_MAX_UNATTRIBUTED_PCT: 5,
  HEALTHY_MAX_ORPHAN_PCT: 5,
  DEGRADED_MAX_UNATTRIBUTED_PCT: 25,
  DEGRADED_MAX_ORPHAN_PCT: 25,
} as const;

/** Row limits that keep every admin computation bounded (database LIMITs, never JS scans of whole tables). */
export const LIMITS = {
  CLICK_ROWS: 4000,
  POST_ROWS: 1000,
  LISTING_LOOKUP: 150,
  DEAL_LOOKUP: 150,
  RUN_ROWS: 100,
  TOP_N: 10,
} as const;

/** Malaysia time (UTC+8, no DST) — used only to bucket hour-of-day / weekday of published posts. */
export const MYT_OFFSET_MS = 8 * 3_600_000;
