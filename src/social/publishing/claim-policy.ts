/**
 * Pure due/claim-eligibility logic for the publishing outbox. No database
 * — src/social/publishing/due-posts.ts and claim.ts supply already-loaded
 * state and hand it here, mirroring the exact split this codebase already
 * uses for src/operations/scheduler/claim.ts vs. claim-policy.ts (whose
 * interpretClaimRows this module reuses directly for claim OUTCOME
 * interpretation — see claim.ts).
 *
 * "A post should only be publishable if: status = scheduled, scheduled_at
 * <= now, not already claimed/published" (task section 3) — plus the
 * retry-due case this task also asks for: a `failed` row whose
 * publish_next_attempt_at has arrived.
 */

import type { SocialPostStatus } from "@/social/types";

export interface DueSocialPostSnapshot {
  status: SocialPostStatus;
  scheduledAt: string | null;
  publishNextAttemptAt: string | null;
}

/**
 * True for exactly two cases:
 *   - `scheduled` with a `scheduledAt` at or before `now` — the first
 *     attempt.
 *   - `failed` with a non-null `publishNextAttemptAt` at or before `now` —
 *     an automatic retry whose backoff window has elapsed (see
 *     src/social/publishing/retry-policy.ts for how that timestamp was
 *     computed). A `failed` row with `publishNextAttemptAt === null` (a
 *     non-retryable failure, or one that exhausted its attempt cap) is
 *     NEVER due — it stays inert until an admin manually retries it (task
 *     section 15).
 * Every other status (draft, pending_review, approved, publishing,
 * published, rejected, cancelled) is never due, regardless of timestamps —
 * `published`/`publishing` in particular must never be reclaimed (task's
 * own "published post never claimed" / "scheduled posts must never
 * publish twice" requirement).
 */
export function isSocialPostDueForPublish(post: DueSocialPostSnapshot, now: Date = new Date()): boolean {
  if (post.status === "scheduled") {
    return post.scheduledAt !== null && Date.parse(post.scheduledAt) <= now.getTime();
  }

  if (post.status === "failed") {
    return post.publishNextAttemptAt !== null && Date.parse(post.publishNextAttemptAt) <= now.getTime();
  }

  return false;
}
