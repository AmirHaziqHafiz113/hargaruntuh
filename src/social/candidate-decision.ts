/**
 * Pure idempotency decision logic for createSocialCandidatesForDeal
 * (src/social/service.ts). No database — service.ts fetches the existing
 * rows for a (deal, platform) pair and hands them here to decide what to do.
 * Split out specifically so this decision is unit-testable without touching
 * supabaseAdmin, the same "extract the pure decision out of the DB-touching
 * module" pattern used throughout this codebase's admin query layers.
 */

/** Statuses that count as "an active candidate already exists" — a rejected or cancelled post does not block a fresh attempt. */
export const ACTIVE_CANDIDATE_STATUSES = [
  "draft",
  "pending_review",
  "approved",
  "scheduled",
  "publishing",
  "published",
] as const;

/**
 * Social Publishing Queue — canonical-PRODUCT-level blocking statuses
 * (0026_social_posts_product_uniqueness.sql's own partial unique index, and
 * src/social/queue-generation.ts's loadBlockedProductIds). Deliberately a
 * SEPARATE list from ACTIVE_CANDIDATE_STATUSES above, not a re-export of
 * it: unlike the (deal_id, platform) dedup ACTIVE_CANDIDATE_STATUSES
 * governs, an already-`failed` publish attempt still occupies that
 * product's queue slot until an admin retries it (moving it out of
 * `failed`) or explicitly rejects/cancels it — "failed product remains
 * blocked, matching current app policy." `rejected` and `cancelled` are
 * excluded from both lists — a post that was never published never blocks
 * anything (task: "A rejected social draft MAY be regenerated... because it
 * was never published").
 */
export const PRODUCT_BLOCKING_SOCIAL_STATUSES = [...ACTIVE_CANDIDATE_STATUSES, "failed"] as const;

export interface ExistingCandidateSummary {
  id: string;
  status: string;
  contentVersion: number;
}

export type SocialCandidateDecision =
  | { mode: "reuse"; candidate: ExistingCandidateSummary }
  | { mode: "create"; nextVersion: number };

/**
 * `existing` is every row already in `social_posts` for this exact
 * (deal_id, platform) pair, in any order. When an ACTIVE one exists and
 * `forceRegenerate` is false, reuse it — a second call is a safe no-op, the
 * accidental-duplicate case this task asks to avoid. Otherwise, create a new
 * row at the next content_version — either because nothing exists yet, or
 * because the caller explicitly asked to regenerate (an intentional
 * repost this task asks NOT to block).
 */
export function decideSocialCandidateAction(
  existing: readonly ExistingCandidateSummary[],
  forceRegenerate: boolean
): SocialCandidateDecision {
  const active = existing.find((candidate) =>
    (ACTIVE_CANDIDATE_STATUSES as readonly string[]).includes(candidate.status)
  );

  if (active && !forceRegenerate) {
    return { mode: "reuse", candidate: active };
  }

  const nextVersion = existing.length > 0 ? Math.max(...existing.map((candidate) => candidate.contentVersion)) + 1 : 1;

  return { mode: "create", nextVersion };
}
