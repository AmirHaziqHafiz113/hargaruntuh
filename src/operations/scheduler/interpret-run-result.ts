/**
 * Pure mapping from the shared import orchestration result
 * (src/operations/imports/run-source.ts's RunSourceResult) to a scheduler
 * outcome. No database, no clock — kept separate from run-due-sources.ts
 * purely so this decision is unit-testable without a live Supabase client
 * (same split this codebase already uses for
 * src/operations/imports/recovery.ts vs. recovery-policy.ts).
 *
 * This function runs AFTER the schedule has already been advanced by
 * claimSourceSchedule (src/operations/scheduler/claim.ts) — nothing here
 * ever touches `next_run_at`. That ordering is what guarantees a busy,
 * failed, or cancelled import never rolls the schedule backward or gets
 * re-attempted on the very next scheduler tick: the next occurrence was
 * already committed before runRegisteredSource() was even called.
 */

import type { RunSourceResult } from "@/operations/imports/types";

import type { SchedulerSourceOutcome } from "./types";

export interface InterpretedRunResult {
  outcome: SchedulerSourceOutcome;
  importRunId: string | null;
}

export function interpretRunResultForScheduler(result: RunSourceResult): InterpretedRunResult {
  if (result.status === "error") {
    if (result.reason === "source_busy") {
      return { outcome: "busy", importRunId: result.inFlightRunId };
    }

    // Any other rejection this late (source_not_found / source_inactive /
    // source_not_registered / source_environment_blocked / internal_error)
    // means state changed between the due-check and this call — rare, and
    // deliberately reported distinctly from "busy" rather than folded into
    // it, since the source is not actually mid-import.
    return { outcome: "not_runnable", importRunId: null };
  }

  switch (result.importStatus) {
    case "succeeded":
      return { outcome: "succeeded", importRunId: result.importRunId };
    case "failed":
      return { outcome: "failed", importRunId: result.importRunId };
    case "cancelled":
      return { outcome: "cancelled", importRunId: result.importRunId };
    default:
      // "queued" / "running": unreachable in practice — runRegisteredSource()
      // awaits runIngestion() to a terminal status before returning. Kept
      // as a defensive, documented fallback rather than an unchecked cast.
      return { outcome: "not_runnable", importRunId: result.importRunId };
  }
}
