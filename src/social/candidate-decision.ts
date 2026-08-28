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
