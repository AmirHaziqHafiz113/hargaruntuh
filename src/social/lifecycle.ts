/**
 * Pure state-machine logic for the social post admin workflow. No database,
 * no clock — src/lib/admin/social/{queries,actions}.ts hold the
 * Supabase-touching counterparts, exactly mirroring the split already
 * established by src/lib/admin/deals/validation.ts + actions.ts.
 *
 * -----------------------------------------------------------------------------
 * Lifecycle
 * -----------------------------------------------------------------------------
 *   draft --submit-for-review--> pending_review
 *   pending_review --return-to-draft--> draft
 *   pending_review --approve--> approved
 *   pending_review --reject--> rejected
 *   approved --return-to-review--> pending_review   (re-open for editing)
 *   approved --schedule--> scheduled
 *   scheduled --schedule--> scheduled                (change the time)
 *   scheduled --cancel-schedule--> approved
 *   draft/pending_review/approved/scheduled --cancel--> cancelled
 *   scheduled/failed --publishing--> published | failed   (outbox only, see below)
 *   failed --retry--> scheduled | approved
 *
 * `publishing`/`published` are reached only by the publishing outbox
 * (src/social/publishing/outbox-service.ts), never by an admin action — no
 * action in SOCIAL_ADMIN_ACTIONS produces either. `failed` is reached both
 * by the outbox (a publish attempt that did not succeed) and, going
 * forward, stays reachable only that way.
 *
 * `retry`'s `to` below (`TRANSITIONS.retry.to`) is a fixed fallback value
 * only — the REAL admin retry action
 * (src/lib/admin/social/actions.ts#retrySocialPost) does not call
 * nextStatusForAction("retry") at all. It resolves the target dynamically
 * (back to `scheduled` if the post still has a scheduled_at, otherwise
 * `approved`) because a publish-failure retry should return a post to
 * where it already was in the SCHEDULING sense, never all the way back to
 * `draft` for a full re-review — the CONTENT was never the problem, only
 * the publish attempt was. `from: ["failed"]` (still used by
 * isSocialActionAllowed/getAvailableSocialActions) is the part of this
 * entry that actually matters.
 */

import type { SocialPostStatus } from "./types";

export const SOCIAL_ADMIN_ACTIONS = [
  "submit-for-review",
  "return-to-draft",
  "approve",
  "reject",
  "return-to-review",
  "schedule",
  "cancel-schedule",
  "cancel",
  "retry",
] as const;
export type SocialAdminAction = (typeof SOCIAL_ADMIN_ACTIONS)[number];

interface Transition {
  from: readonly SocialPostStatus[];
  to: SocialPostStatus;
}

const TRANSITIONS: Record<SocialAdminAction, Transition> = {
  "submit-for-review": { from: ["draft"], to: "pending_review" },
  "return-to-draft": { from: ["pending_review"], to: "draft" },
  approve: { from: ["pending_review"], to: "approved" },
  reject: { from: ["pending_review"], to: "rejected" },
  "return-to-review": { from: ["approved"], to: "pending_review" },
  schedule: { from: ["approved", "scheduled"], to: "scheduled" },
  "cancel-schedule": { from: ["scheduled"], to: "approved" },
  cancel: { from: ["draft", "pending_review", "approved", "scheduled"], to: "cancelled" },
  retry: { from: ["failed"], to: "draft" },
};

/** Every admin action legal for a post currently in `status` — the single source of truth both the table's buttons and the server actions' own re-check (src/lib/admin/social/actions.ts) read from. */
export function getAvailableSocialActions(status: SocialPostStatus): SocialAdminAction[] {
  return SOCIAL_ADMIN_ACTIONS.filter((action) => TRANSITIONS[action].from.includes(status));
}

export function isSocialActionAllowed(status: SocialPostStatus, action: SocialAdminAction): boolean {
  return getAvailableSocialActions(status).includes(action);
}

/** The status a given action transitions TO, regardless of the current status (already validated separately by isSocialActionAllowed). */
export function nextStatusForAction(action: SocialAdminAction): SocialPostStatus {
  return TRANSITIONS[action].to;
}

/** Only draft/pending_review captions may be edited — see caption.ts's own validation and this task's "preserve factual responsibility with the admin" requirement: once approved, the content is locked unless explicitly sent back for review. */
export function isCaptionEditable(status: SocialPostStatus): boolean {
  return status === "draft" || status === "pending_review";
}
