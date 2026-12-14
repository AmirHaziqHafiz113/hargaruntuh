/**
 * Every threshold of the Price & Market Intelligence engine, in one place — nothing below is repeated as a
 * magic number elsewhere. Defaults are deliberately CONSERVATIVE: a wrong "this is a deal" costs more trust
 * than a missed one, and the engine is allowed to say "not enough evidence".
 *
 * The principles these encode (each has tests):
 *   one observation != a trend · seller original price != market reference · one unknown retailer != a trusted
 *   market · similar product != same product · ambiguous variant != exact variant · clicks != purchases ·
 *   RRP != normal selling price · missing evidence != a bad deal.
 */

export const HISTORY = {
  /** Windows (days) for medians/lows. */
  WINDOWS: [7, 30, 60, 90] as const,
  /** A window statistic needs at least this many observations inside the window … */
  MIN_WINDOW_SAMPLES: 3,
  /** … on at least this many distinct calendar days … */
  MIN_WINDOW_DISTINCT_DAYS: 3,
  /** … and the history must actually cover this share of the window (a 90-day median from 5 days of data is not a 90-day median). */
  MIN_WINDOW_COVERAGE: 0.5,

  /** Qualifies as INDEPENDENT evidence ("meaningful"): */
  MEANINGFUL_MIN_SAMPLES: 6,
  MEANINGFUL_MIN_DISTINCT_DAYS: 5,
  MEANINGFUL_MIN_SPAN_DAYS: 14,
  /** Last observation must be at most this old, or the history is stale for evidence purposes. */
  MAX_STALENESS_DAYS: 3,
  /** Weaker "limited" tier: shown, never sufficient on its own. */
  LIMITED_MIN_SAMPLES: 3,
  LIMITED_MIN_DISTINCT_DAYS: 2,

  /** Position labels. */
  NEAR_LOW_TOLERANCE: 0.03,
  MEDIAN_BAND: 0.05,
  /** (high-low)/median above this on the evidence window = too erratic to treat the median as "typical". */
  ERRATIC_RANGE_RATIO: 0.6,
} as const;

/** History alone (no external market evidence) may support automation only under these stricter rules. */
export const HISTORY_ONLY = {
  MIN_DISCOUNT_VS_MEDIAN_PCT: 20,
  /** Confidence ceiling when no market evidence exists. */
  MAX_CONFIDENCE: "MEDIUM" as const,
  REQUIRED_POSITIONS: ["new_historical_low", "new_90d_low", "near_90d_low"] as const,
} as const;

export const MARKET = {
  /** An observation older than this no longer counts. Official RRPs live longer. */
  FRESH_DAYS: 14,
  RRP_FRESH_DAYS: 120,
  /** Observations expire this long after observation (expires_at). */
  EXPIRY_DAYS: 14,
  RRP_EXPIRY_DAYS: 120,
  /** Prices further than this ratio from the preliminary median are treated as outliers. */
  OUTLIER_RATIO: 1.5,
  /** Distinct retailers (hostnames) needed for each confidence tier of the market reference. */
  HIGH_MIN_RETAILERS: 3,
  MEDIUM_MIN_RETAILERS: 2,
} as const;

export const DEAL = {
  /** Minimum discount vs the fused reference (percent) for each deal-confidence tier. */
  MIN_DISCOUNT_PCT: { VERY_HIGH: 25, HIGH: 15, MEDIUM: 10 },
  /** Observations / retailers backing the market reference for the strongest tiers. */
  VERY_HIGH_MIN_RETAILERS: 3,
} as const;

export const RETENTION = {
  /** Observation rows older than this are compacted (the newest per (query_key, url) is always kept). */
  OBSERVATION_RETENTION_DAYS: 120,
  /** Bounded delete per run. */
  DELETE_BATCH: 200,
} as const;

export const REFRESH = {
  /** How long an observation set counts as fresh enough that a refresh job skips the product, by interest. */
  TTL_HOURS: { active_deal: 24, planned_target: 24, high_click: 48, recently_discovered: 72, default: 7 * 24 },
  /** Failure back-off: hours to wait after N consecutive failures (capped at the last entry). */
  FAILURE_BACKOFF_HOURS: [6, 24, 72, 168],
  /** Candidate window of the refresh scan, jobs per tick, and a daily cap on attempts (Tavily/retailer credit control). */
  CANDIDATE_LIMIT: 60,
  MAX_JOBS_PER_DAY: 24,
  RECENT_DISCOVERY_DAYS: 7,
  HIGH_CLICK_THRESHOLD: 5,
  CLICK_WINDOW_DAYS: 30,
  /** The job runs on one tick in this many. */
  MINUTE_MODULUS: 30,
  MINUTE_OFFSET: 7,
  /** Requests a refresh job may spend (planning reads + live acquisition + writes), and what it reserves from the tick. */
  JOB_REQUEST_LIMIT: 16,
  JOB_RESERVED_COST: 18,
} as const;

/** How many freshly accepted observations are written back from an acquisition invocation (one request, optional-gated). */
export const ACQUISITION_PERSIST_REQUESTS = 1;
/** The cached-evidence read in the acquisition path: one request for stored observations. */
export const CACHED_OBSERVATION_READ_REQUESTS = 1;
