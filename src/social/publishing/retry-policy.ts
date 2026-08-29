/**
 * Explicit retry/backoff policy for a failed publish attempt (task section
 * 6). Pure — no database, no clock beyond the `now` parameter.
 *
 * Two independent decisions live here:
 *   1. classifyPublishErrorRetryable(code) — the CENTRALIZED
 *      retryable/non-retryable classification a real publisher SHOULD use
 *      to populate PublishResult.retryable (src/social/publisher.ts),
 *      rather than each future provider inventing its own judgment call.
 *   2. decideRetry(result, attemptCount, now) — given a PublishResult and
 *      how many attempts this post has now made, whether to schedule
 *      another attempt and when.
 */

import type { PublishErrorCode, PublishResult } from "@/social/publisher";

import { PUBLISH_RETRY_CONFIG } from "./config";

/**
 * Retryable: the kind of failure a LATER attempt has a real chance of not
 * hitting again — a timeout, a transient network blip, a rate limit that
 * will have reset, or a provider-side 5xx. Non-retryable: the kind of
 * failure no amount of retrying fixes without a human/config change first
 * — bad content, a revoked/unauthorized account, a platform this codebase
 * doesn't actually support, or (today) no real provider configured at all.
 */
const RETRYABLE_ERROR_CODES: ReadonlySet<PublishErrorCode> = new Set([
  "timeout",
  "network_error",
  "rate_limited",
  "server_error",
]);

export function classifyPublishErrorRetryable(code: PublishErrorCode): boolean {
  return RETRYABLE_ERROR_CODES.has(code);
}

export interface RetryDecision {
  shouldRetry: boolean;
  /** ISO instant, set only when shouldRetry is true. */
  nextAttemptAt: string | null;
}

/**
 * Capped exponential backoff: `baseDelayMs * backoffMultiplier^(attemptCount - 1)`,
 * clamped to `maxDelayMs`. `attemptCount` is 1-indexed (the attempt that
 * JUST failed) — the delay is for the NEXT attempt, so attempt 1 failing
 * waits `baseDelayMs`, attempt 2 failing waits `baseDelayMs * multiplier`,
 * and so on.
 */
export function computeBackoffDelayMs(attemptCount: number, config = PUBLISH_RETRY_CONFIG): number {
  const exponent = Math.max(0, attemptCount - 1);
  const raw = config.baseDelayMs * Math.pow(config.backoffMultiplier, exponent);

  return Math.min(raw, config.maxDelayMs);
}

/**
 * Never retries a successful result (nothing to retry) or a non-retryable
 * failure. A retryable failure stops being retried once `attemptCount`
 * reaches `config.maxAttempts` — the explicit "do NOT build endless
 * retries" cap. `attemptCount` must already include the attempt that just
 * happened (the claim step increments it BEFORE the publish call — see
 * src/social/publishing/claim.ts).
 */
export function decideRetry(
  result: PublishResult,
  attemptCount: number,
  now: Date = new Date(),
  config = PUBLISH_RETRY_CONFIG
): RetryDecision {
  if (result.success || !result.retryable) {
    return { shouldRetry: false, nextAttemptAt: null };
  }

  if (attemptCount >= config.maxAttempts) {
    return { shouldRetry: false, nextAttemptAt: null };
  }

  const delayMs = computeBackoffDelayMs(attemptCount, config);

  return { shouldRetry: true, nextAttemptAt: new Date(now.getTime() + delayMs).toISOString() };
}
