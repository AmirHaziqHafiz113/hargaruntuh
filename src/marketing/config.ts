/**
 * Every tunable of the Marketing Automation Engine in one place — no magic numbers elsewhere. Values are product
 * decisions, deliberately conservative; the explanation of each score component cites the number it used.
 */

export const MARKETING = {
  /** A deal scoring below this is a legitimate deal but not worth a post. */
  MIN_SCORE: 55,
  /** Score at or above which a deal is eligible for immediate posting (inside the posting window). */
  POST_NOW_SCORE: 80,
  /** Only deals at/above this score are sent to the AI phrasing step; below it the deterministic copy is used. */
  AI_MIN_SCORE: 65,
  /** Hard cap on DeepSeek calls per planner run (cost control). */
  AI_MAX_CALLS_PER_RUN: 2,
  /** Candidates (deals) a single planner run loads / may persist. */
  PLANNER_DEAL_LIMIT: 40,
  /** Candidates one admin-triggered planner run may create / one scheduled run may create (scheduled stays at 1 to fit its request budget). */
  PLANNER_MAX_CREATE: 3,
  PLANNER_MAX_CREATE_SCHEDULED: 1,

  /** Evidence freshness. */
  MAX_DEAL_AGE_HOURS: 72,
  MAX_SNAPSHOT_AGE_HOURS: 72,
  MAX_LISTING_STALE_HOURS: 48,

  /** Minimum genuine saving before a deal is worth promoting at all (either threshold). */
  MIN_SAVING_PCT: 10,
  MIN_SAVING_RM: 15,

  /** Angle thresholds. */
  BIG_RM_SAVING: 150,
  BIG_PERCENT: 30,
  PREMIUM_PRICE: 1500,
  PREMIUM_MIN_SAVING: 150,
  POPULAR_CLICKS_30D: 8,
  PRICE_DROP_MIN_PCT: 8,

  SCORE_MAX: {
    dealStrength: 30,
    audienceAppeal: 15,
    savingsValue: 20,
    confidence: 15,
    freshness: 8,
    urgency: 5,
    novelty: 7,
  },

  /** Audience-appeal category words (matched against the product's category name, lowercase). */
  POPULAR_CATEGORY_HINTS: ["audio", "phone", "laptop", "gaming", "tv", "appliance", "kitchen", "power", "wearable", "storage", "network", "computing", "peripheral"],

  /** Fatigue windows (hours) and penalties. */
  FATIGUE: {
    SAME_DEAL_HOURS: 24 * 7,
    SAME_PRODUCT_HARD_HOURS: 24 * 3,
    SAME_PRODUCT_SOFT_HOURS: 24 * 10,
    SAME_PRODUCT_SOFT_PENALTY: 15,
    MERCHANT_WINDOW_HOURS: 24,
    MERCHANT_PENALTY_PER_POST: 3,
    MERCHANT_PENALTY_MAX: 9,
    CATEGORY_WINDOW_HOURS: 24,
    CATEGORY_PENALTY_PER_POST: 2.5,
    CATEGORY_PENALTY_MAX: 10,
    /** A new price at least this much (percent) AND this many RM below the price at the last post bypasses the product/deal cooldown. */
    MAJOR_DROP_PCT: 10,
    MAJOR_DROP_RM: 10,
  },

  /** Scheduling policy (Asia/Kuala_Lumpur wall clock = UTC+8). */
  SCHEDULE: {
    WINDOW_START_HOUR_MYT: 8,
    WINDOW_END_HOUR_MYT: 22,
    MIN_GAP_MINUTES: 45,
    MAX_PER_PLATFORM_PER_DAY: 6,
    SLOT_STEP_MINUTES: 15,
    SEARCH_HORIZON_HOURS: 48,
    /** A post must go out at least this long before a real deal expiry. */
    EXPIRY_BUFFER_MINUTES: 60,
  },

  /** Platform constraints. X counts conservatively as raw characters (a URL is treated at full length). */
  X_MAX_LENGTH: 280,
  THREADS_MAX_LENGTH: 500,
  X_TITLE_MAX: 70,
  THREADS_TITLE_MAX: 110,
} as const;

/** Kill switches (all default OFF — see isMarketingPlannerScheduled). */
export function isMarketingAiEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return env.MARKETING_AI_DISABLED !== "true";
}

/** The scheduled (cron-driven) planner is opt-in: with this unset the scheduler makes zero marketing requests. */
export function isMarketingPlannerScheduled(env: Record<string, string | undefined> = process.env): boolean {
  return env.MARKETING_PLANNER_SCHEDULED === "true";
}

/** Planner minute inside the hour (MYT-independent): chosen away from the other background slots (0/30, 7/37, 11/26/41/56, 17). */
export const MARKETING_PLANNER_MINUTE_MODULUS = 30;
export const MARKETING_PLANNER_MINUTE_OFFSET = 22;
/** Worst-case metered requests of one planner run (loads + inserts + at most AI_MAX_CALLS_PER_RUN DeepSeek calls). */
export const MARKETING_PLANNER_REQUEST_COST = 12;
