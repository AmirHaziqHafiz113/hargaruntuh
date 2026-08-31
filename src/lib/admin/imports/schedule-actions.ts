"use server";

/**
 * Schedule-configuration actions for /admin/sources — enable, change the
 * interval of, or disable a source's scheduled-import cadence.
 *
 * Distinct from src/lib/admin/imports/actions.ts (Run Now / Retry /
 * cancellation / recovery): those orchestrate actually EXECUTING an import.
 * These three actions only ever write `data_sources` scheduling columns
 * (supabase/migrations/0010_source_scheduling.sql:
 * schedule_enabled/schedule_interval_minutes/next_run_at) and never touch
 * `import_runs`, never call `runIngestion()`/`runRegisteredSource()`, and
 * never trigger anything immediately. Enabling a schedule here does not run
 * anything — the existing scheduler service
 * (src/operations/scheduler/run-due-sources.ts) picks it up on its own,
 * later, once `next_run_at` actually arrives. This file must never
 * duplicate that due-check logic.
 *
 * Every action independently calls requireAdmin() FIRST — the (protected)
 * route group's layout already gates the PAGE, but a Server Action is its
 * own entry point and must never rely solely on the page that happened to
 * render its trigger button (same rule already documented in actions.ts) —
 * and then requires `super_admin`, checked from the role requireAdmin()
 * itself returns, never a browser-supplied value. Regular `admin` users may
 * view scheduling information (already unrestricted on /admin/sources) but
 * cannot reach any of these three actions successfully.
 *
 * Each action independently validates the submitted interval against the
 * fixed allowlist (src/operations/scheduler/intervals.ts) — never trusts
 * that a submitted value came from the `<select>` the UI renders — and
 * reloads the source fresh from the database before writing, rather than
 * trusting whatever the page happened to render it with.
 */

import { revalidatePath } from "next/cache";

import { getDynamicSchedulingCapability } from "@/ingestion/dynamic-registry";
import { isValidUuid } from "@/lib/admin/imports/validation";
import { requireAdmin } from "@/lib/auth/admin";
import { isAllowedScheduleInterval } from "@/operations/scheduler/intervals";
import {
  checkDisableScheduleEligibility,
  checkEnableScheduleEligibility,
  checkUpdateIntervalEligibility,
  isAuthorizedToModifySchedule,
  type EnableScheduleFailureReason,
  type UpdateIntervalFailureReason,
} from "@/operations/scheduler/schedule-mutation-policy";
import {
  applyDisableSchedule,
  applyEnableSchedule,
  applyUpdateScheduleInterval,
  loadSourceScheduleSnapshot,
} from "@/operations/scheduler/schedule-mutations";
import { isAllowedScheduleIntervalForSource } from "@/operations/scheduler/website-interval-policy";

import type { ScheduleActionState } from "./types";

const NOT_AUTHORIZED: ScheduleActionState = {
  status: "error",
  message: "Only a super admin can manage scheduling.",
};
const NOT_FOUND: ScheduleActionState = { status: "error", message: "Source not found." };
const LOOKUP_FAILED: ScheduleActionState = { status: "error", message: "Operation failed. Please try again." };
/** Covers every conditional-update loss: another admin/process changed this source's scheduling state between this request's reload and its write. */
const STALE: ScheduleActionState = {
  status: "error",
  message: "This source's scheduling has changed. Please reload the page.",
};
const INVALID_INTERVAL: ScheduleActionState = { status: "error", message: "Invalid interval." };
const INTERVAL_TOO_SHORT_FOR_WEBSITE: ScheduleActionState = {
  status: "error",
  message: "Website sources require an interval of at least 6 hours.",
};

const ENABLE_FAILURE_MESSAGES: Record<EnableScheduleFailureReason, string> = {
  source_inactive: "This source is not active.",
  source_not_registered: "This source is not registered to run.",
  source_environment_blocked: "This source is development-only and cannot be scheduled here.",
  source_not_configured: "This source's configuration is incomplete.",
  source_not_schedulable: "This source cannot be scheduled.",
  already_enabled: "Scheduling for this source is already enabled. Please reload the page.",
};

const UPDATE_INTERVAL_FAILURE_MESSAGES: Record<UpdateIntervalFailureReason, string> = {
  source_inactive: "This source is not active.",
  source_not_registered: "This source is not registered to run.",
  source_environment_blocked: "This source is development-only and cannot be scheduled here.",
  source_not_configured: "This source's configuration is incomplete.",
  source_not_schedulable: "This source cannot be scheduled.",
  not_enabled: "Scheduling for this source has been turned off. Please reload the page.",
};

/** No public paths: schedule configuration itself never modifies product/deal data — only /admin surfaces that display scheduling need refreshing. */
function revalidateScheduleSurfaces(): void {
  revalidatePath("/admin");
  revalidatePath("/admin/sources");
}

function parseIntervalMinutes(formData: FormData): number | null {
  const raw = formData.get("intervalMinutes");

  if (typeof raw !== "string" || raw.trim() === "") {
    return null;
  }

  const parsed = Number(raw);

  return isAllowedScheduleInterval(parsed) ? parsed : null;
}

/**
 * Input from the browser: `sourceId` (bound) + a selected interval (read
 * from FormData, NOT a bound argument, since it's the one thing the user
 * actually chooses on this form).
 *
 * On success: `schedule_enabled = true`, `schedule_interval_minutes =
 * selected interval`, `next_run_at = now + interval` — deliberately NOT an
 * immediate run, to avoid surprising an admin with an import firing the
 * moment they click Enable.
 */
export async function enableSourceScheduleAction(
  sourceId: string,
  _prevState: ScheduleActionState,
  formData: FormData
): Promise<ScheduleActionState> {
  const admin = await requireAdmin();

  if (!isAuthorizedToModifySchedule(admin.role)) {
    return NOT_AUTHORIZED;
  }

  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  const intervalMinutes = parseIntervalMinutes(formData);

  if (intervalMinutes === null) {
    return INVALID_INTERVAL;
  }

  const snapshot = await loadSourceScheduleSnapshot(sourceId);

  if (snapshot.status === "not_found") {
    return NOT_FOUND;
  }

  if (snapshot.status === "error") {
    return LOOKUP_FAILED;
  }

  if (!isAllowedScheduleIntervalForSource(intervalMinutes, snapshot.source.sourceType)) {
    return INTERVAL_TOO_SHORT_FOR_WEBSITE;
  }

  const failure = checkEnableScheduleEligibility(
    {
      isActive: snapshot.source.isActive,
      slug: snapshot.source.slug,
      scheduleEnabled: snapshot.source.scheduleEnabled,
    },
    (slug) => getDynamicSchedulingCapability({ slug, sourceType: snapshot.source.sourceType })
  );

  if (failure) {
    return failure === "already_enabled" ? STALE : { status: "error", message: ENABLE_FAILURE_MESSAGES[failure] };
  }

  const outcome = await applyEnableSchedule(sourceId, intervalMinutes, new Date());

  if (outcome === "applied") {
    revalidateScheduleSurfaces();

    return { status: "ok", message: "Scheduling enabled." };
  }

  return outcome === "stale" ? STALE : LOOKUP_FAILED;
}

/**
 * On success: `schedule_interval_minutes = new interval`, `next_run_at =
 * now + new interval` — this intentionally RESETS the cadence from this
 * change, never preserving the old timing (see applyUpdateScheduleInterval's
 * own doc).
 */
export async function updateSourceScheduleIntervalAction(
  sourceId: string,
  _prevState: ScheduleActionState,
  formData: FormData
): Promise<ScheduleActionState> {
  const admin = await requireAdmin();

  if (!isAuthorizedToModifySchedule(admin.role)) {
    return NOT_AUTHORIZED;
  }

  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  const intervalMinutes = parseIntervalMinutes(formData);

  if (intervalMinutes === null) {
    return INVALID_INTERVAL;
  }

  const snapshot = await loadSourceScheduleSnapshot(sourceId);

  if (snapshot.status === "not_found") {
    return NOT_FOUND;
  }

  if (snapshot.status === "error") {
    return LOOKUP_FAILED;
  }

  if (!isAllowedScheduleIntervalForSource(intervalMinutes, snapshot.source.sourceType)) {
    return INTERVAL_TOO_SHORT_FOR_WEBSITE;
  }

  const failure = checkUpdateIntervalEligibility(
    {
      isActive: snapshot.source.isActive,
      slug: snapshot.source.slug,
      scheduleEnabled: snapshot.source.scheduleEnabled,
    },
    (slug) => getDynamicSchedulingCapability({ slug, sourceType: snapshot.source.sourceType })
  );

  if (failure) {
    return failure === "not_enabled" ? STALE : { status: "error", message: UPDATE_INTERVAL_FAILURE_MESSAGES[failure] };
  }

  const outcome = await applyUpdateScheduleInterval(sourceId, intervalMinutes, new Date());

  if (outcome === "applied") {
    revalidateScheduleSurfaces();

    return { status: "ok", message: "Schedule interval updated. The new cycle starts from now." };
  }

  return outcome === "stale" ? STALE : LOOKUP_FAILED;
}

/**
 * On success: `schedule_enabled = false`, `schedule_interval_minutes =
 * null`, `next_run_at = null`. `last_scheduled_at` is left untouched — see
 * applyDisableSchedule's own doc.
 */
export async function disableSourceScheduleAction(
  sourceId: string,
  _prevState: ScheduleActionState,
  _formData: FormData
): Promise<ScheduleActionState> {
  const admin = await requireAdmin();

  if (!isAuthorizedToModifySchedule(admin.role)) {
    return NOT_AUTHORIZED;
  }

  if (!isValidUuid(sourceId)) {
    return NOT_FOUND;
  }

  const snapshot = await loadSourceScheduleSnapshot(sourceId);

  if (snapshot.status === "not_found") {
    return NOT_FOUND;
  }

  if (snapshot.status === "error") {
    return LOOKUP_FAILED;
  }

  const failure = checkDisableScheduleEligibility({ scheduleEnabled: snapshot.source.scheduleEnabled });

  if (failure) {
    return STALE;
  }

  const outcome = await applyDisableSchedule(sourceId, new Date());

  if (outcome === "applied") {
    revalidateScheduleSurfaces();

    return { status: "ok", message: "Scheduling disabled." };
  }

  return outcome === "stale" ? STALE : LOOKUP_FAILED;
}
