/**
 * Pure eligibility + authorization checks for the /admin/sources schedule
 * mutation actions (enable / change interval / disable). No database — the
 * server actions (src/lib/admin/imports/schedule-actions.ts) supply an
 * already-reloaded `data_sources` snapshot and call these before ever
 * writing. Kept separate from the DB-touching mutation functions
 * (src/operations/scheduler/schedule-mutations.ts) purely for testability —
 * the same split this codebase already uses for
 * src/operations/imports/recovery.ts vs. recovery-policy.ts, and
 * src/operations/scheduler/claim.ts vs. claim-policy.ts.
 */

import { getSourceSchedulingCapability, type SourceSchedulingCapability } from "@/ingestion/registry";
import type { AdminRole } from "@/lib/auth/types";

/**
 * Only `super_admin` may enable, change the interval of, or disable a
 * source's schedule — more consequential than the read-only inspection
 * every admin already gets on /admin/sources, the same reasoning already
 * used for stuck-run recovery (isAuthorizedToRecoverStuckRun,
 * src/operations/imports/recovery-policy.ts).
 */
export function isAuthorizedToModifySchedule(role: AdminRole): boolean {
  return role === "super_admin";
}

export interface ScheduleMutationSourceSnapshot {
  isActive: boolean;
  slug: string;
  scheduleEnabled: boolean;
}

export type ScheduleCapabilityFailureReason =
  | "source_not_registered"
  | "source_environment_blocked"
  | "source_not_configured"
  | "source_not_schedulable";

/** Injectable purely for testability — see the module doc on due.ts for why: today's real registry has no schedulable entry to test the "eligible" paths against. */
type GetSchedulingCapability = (slug: string) => SourceSchedulingCapability;

function checkSchedulingCapability(
  slug: string,
  getCapability: GetSchedulingCapability
): ScheduleCapabilityFailureReason | null {
  const capability = getCapability(slug);

  if (capability.schedulable) {
    return null;
  }

  switch (capability.reason) {
    case "not_registered":
      return "source_not_registered";
    case "development_only":
      return "source_environment_blocked";
    case "not_configured":
      return "source_not_configured";
    case "scheduling_not_allowed":
      return "source_not_schedulable";
  }
}

export type EnableScheduleFailureReason = "source_inactive" | ScheduleCapabilityFailureReason | "already_enabled";

/**
 * `null` means the source may be enabled right now. Order matters: inactive
 * first (the more useful, specific fact to show), then scheduling
 * capability, then the concurrency/stale-page check last — "already
 * enabled" usually just means someone else already did what was being
 * attempted, which is the least actionable failure to lead with.
 */
export function checkEnableScheduleEligibility(
  input: ScheduleMutationSourceSnapshot,
  getCapability: GetSchedulingCapability = getSourceSchedulingCapability
): EnableScheduleFailureReason | null {
  if (!input.isActive) {
    return "source_inactive";
  }

  const capabilityFailure = checkSchedulingCapability(input.slug, getCapability);

  if (capabilityFailure) {
    return capabilityFailure;
  }

  if (input.scheduleEnabled) {
    return "already_enabled";
  }

  return null;
}

export type UpdateIntervalFailureReason = "source_inactive" | ScheduleCapabilityFailureReason | "not_enabled";

/** `null` means the interval may be changed right now — the source must currently still be schedule-ENABLED. */
export function checkUpdateIntervalEligibility(
  input: ScheduleMutationSourceSnapshot,
  getCapability: GetSchedulingCapability = getSourceSchedulingCapability
): UpdateIntervalFailureReason | null {
  if (!input.isActive) {
    return "source_inactive";
  }

  const capabilityFailure = checkSchedulingCapability(input.slug, getCapability);

  if (capabilityFailure) {
    return capabilityFailure;
  }

  if (!input.scheduleEnabled) {
    return "not_enabled";
  }

  return null;
}

export type DisableScheduleFailureReason = "not_enabled";

/**
 * Deliberately does NOT check `isActive` or scheduling capability — an
 * admin must always be able to turn a schedule OFF regardless of whether
 * the source later became inactive or unregistered. Only "is a schedule
 * currently even on" matters here.
 */
export function checkDisableScheduleEligibility(
  input: Pick<ScheduleMutationSourceSnapshot, "scheduleEnabled">
): DisableScheduleFailureReason | null {
  if (!input.scheduleEnabled) {
    return "not_enabled";
  }

  return null;
}
