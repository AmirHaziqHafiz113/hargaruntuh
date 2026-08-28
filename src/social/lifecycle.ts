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
 *   failed --retry--> draft
 *
 * `publishing`/`published`/`failed` (as a PUBLISHER outcome, not the `retry`
 * entry point above) are reached only by a future publisher, never by an
 * admin action — no action in SOCIAL_ADMIN_ACTIONS produces them. Modelling
 * them in SocialPostStatus regardless keeps this the single source of truth
 * a future publisher can validate its own transitions against.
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
