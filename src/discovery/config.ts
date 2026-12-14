/**
 * Every tunable of the Smart Discovery Engine, in one place. Weights are centralised so they can be reasoned
 * about (and tested) together; changing one is a deliberate edit here, not a magic number somewhere else.
 *
 * finalScore = performance + opportunity + exploration - recencyPenalty - failurePenalty - diversityPenalty
 */

export const SCORING = {
  /** Window of history that feeds a target's statistics. */
  HISTORY_DAYS: 90,
  /** Clicks only count inside this recent window (an interest signal, never a sales signal). */
  CLICK_WINDOW_DAYS: 30,
  /** One listing can contribute at most this many clicks, so a single viral link cannot dominate a target. */
  CLICK_CAP_PER_LISTING: 20,

  /** Bayesian prior strength, in "searches": a target needs real history before its own rate outweighs the prior. */
  PRIOR_STRENGTH: 3,
  PRIOR_ACTIVATION_RATE: 0.1,
  PRIOR_PREFILTER_RATE: 0.5,
  PRIOR_EVIDENCE_RATE: 0.5,
  PRIOR_DEAL_QUALITY: 0.5,
  PRIOR_EMPTY_RATE: 0.3,

  /** Share of `performance` contributed by each signal (sum = 1). */
  PRIOR_VERIFIABILITY_RATE: 0.4,
  PRIOR_HIGH_CONFIDENCE_RATE: 0.1,
  PRIOR_HISTORICAL_LOW_RATE: 0.1,
  PERFORMANCE_WEIGHTS: { activation: 0.35, prefilter: 0.15, evidence: 0.1, dealQuality: 0.1, engagement: 0.15, verifiability: 0.15 },
  /** Points `performance` (0..1) is scaled to. */
  PERFORMANCE_SCALE: 50,
  /** Points a priority of 100 is worth (admin lever / strategic bias). */
  OPPORTUNITY_SCALE: 15,
  /** Points an unexplored, never-searched target with exploration weight 1 receives. */
  EXPLORATION_SCALE: 18,
  EXPLORATION_UNCERTAINTY_SHARE: 0.6,
  /** Days without a search after which the staleness part of exploration is full. */
  STALE_FULL_DAYS: 21,

  /** A target searched fewer than this many days ago is cooling down. */
  COOLDOWN_DAYS: 7,
  COOLDOWN_PENALTY: 40,
  /** Extra penalty per search of the same target in the last RECENT_FREQUENCY_DAYS. */
  RECENT_FREQUENCY_DAYS: 14,
  RECENT_FREQUENCY_PENALTY: 4,

  /** No failure penalty is applied before this many commercially-evaluated searches (small-sample guard). */
  FAILURE_MIN_SAMPLES: 3,
  FAILURE_PENALTY: 20,
  /** Repeated insufficient_market_evidence: a coverage problem, penalised far less than a barren target. */
  EVIDENCE_COVERAGE_PENALTY: 6,

  /** Category diversity: look at the last N selections. */
  DIVERSITY_LOOKBACK: 7,
  DIVERSITY_PENALTY_PER_REPEAT: 10,
  DIVERSITY_MAX_PENALTY: 30,
  DIVERSITY_LAST_CATEGORY_EXTRA: 8,
} as const;

/** How many top-ranked targets the AI sees, and the longest operator-facing reason that is kept. */
export const AI_SELECTION = {
  CANDIDATE_COUNT: 8,
  RECENT_TARGETS_SHOWN: 7,
  MAX_REASON_LENGTH: 240,
  MAX_OUTPUT_TOKENS: 300,
  TIMEOUT_MS: 15_000,
  OPERATION: "discovery_target_selection",
} as const;

/** The planner runs on at most one tick in this many (it is a stateless check, not a per-minute job). */
export const PLANNER_MINUTE_MODULUS = 10;

/** Outbound requests the planner may spend inside ONE standard tick (reserved from the scheduled-invocation budget). */
export const PLANNER_RESERVED_COST = 10;

/** Requests the scheduled Shopee acquisition adds: read the planned target, record the outcome. */
export const DISCOVERY_RUN_READ_REQUESTS = 1;
export const DISCOVERY_RUN_OUTCOME_REQUESTS = 1;

/** Keyword safety: what a stored/recommended target keyword must look like before it can reach Apify. */
export const KEYWORD_MAX_LENGTH = 60;
