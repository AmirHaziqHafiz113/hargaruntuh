/**
 * Every tunable number the social publishing outbox uses. Deliberately
 * central, mirroring src/deals/config.ts / src/social/automation/config.ts's
 * own "no thresholds written inline anywhere else" rule.
 */

/**
 * How many due posts (scheduled-due + retry-due combined) one scheduler
 * tick processes at most. Cloudflare Cron ticks every 5 minutes
 * (wrangler.jsonc) — this keeps one tick's social-publishing work small
 * and bounded (task's own "bounded batch size" / "do not create an
 * unbounded loop" requirement) rather than trying to drain an arbitrarily
 * large backlog in one invocation. A backlog larger than this is simply
 * worked down over several ticks.
 */
export const SOCIAL_PUBLISHING_BATCH_SIZE = 5;

/**
 * How long a post may sit in `publishing` before it is considered stuck
 * (a Worker crashed or was killed mid-publish — task section 12). Shorter
 * than src/operations/imports/stale.ts's 30-minute import threshold: a
 * single publish HTTP call is expected to resolve in seconds, not
 * minutes, so 10 minutes is already a generous margin before treating a
 * still-`publishing` row as abandoned rather than genuinely slow.
 */
export const STALE_PUBLISHING_THRESHOLD_MINUTES = 10;

/**
 * Capped exponential backoff for a retryable publish failure — task's own
 * "attempt count, last attempt time, next retry time, capped exponential
 * backoff" / "do NOT build endless retries" requirements.
 *
 * attempt 1 -> 1 min, 2 -> 2 min, 3 -> 4 min, 4 -> 8 min, 5 -> would be 16
 * min but maxAttempts stops retrying after attempt 5 ever happens.
 * maxDelayMs (1 hour) is a defensive ceiling this schedule never actually
 * reaches at maxAttempts=5, kept anyway so a future higher maxAttempts
 * can't silently produce an unreasonably long wait.
 */
export const PUBLISH_RETRY_CONFIG = {
  maxAttempts: 5,
  baseDelayMs: 60_000,
  backoffMultiplier: 2,
  maxDelayMs: 60 * 60_000,
} as const;
