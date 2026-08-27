/**
 * Pure stale-run detection. No database, no side effects — callers supply
 * already-loaded state and, optionally, the clock.
 */

import type { ImportRunStatus } from "@/ingestion/types";

/**
 * How long an in-flight run may go without a liveness signal before it is
 * considered stale/possibly abandoned. Chosen as a round, conservative
 * number: long enough that a slow-but-healthy fixture-scale import (a few
 * seconds today, plausibly minutes for a larger real feed) never gets
 * flagged, short enough that a genuinely crashed worker doesn't block its
 * source indefinitely without anyone noticing.
 */
export const STALE_THRESHOLD_MINUTES = 30;
const STALE_THRESHOLD_MS = STALE_THRESHOLD_MINUTES * 60 * 1000;

export interface StaleCheckInput {
  status: ImportRunStatus;
  startedAt: string;
  /** Null for a run that predates heartbeat tracking, or hasn't reached its first heartbeat yet. */
  heartbeatAt: string | null;
}

/**
 * A run is stale only when it is still in-flight (`queued`/`running`) AND
 * its most recent liveness signal is older than STALE_THRESHOLD_MINUTES.
 * Terminal statuses (`succeeded`/`failed`/`cancelled`) are NEVER stale, no
 * matter how old — staleness is about a worker that might still be
 * (incorrectly) holding a row open, which a finished row never is.
 *
 * `running` prefers `heartbeat_at`; a `running` row with no heartbeat yet
 * (predates the column, or crashed before its first heartbeat write) falls
 * back to `started_at`. `queued` has no heartbeat concept in the current
 * engine — createImportRun() always inserts directly as `running` (see
 * src/ingestion/repository.ts) — but the CHECK constraint still allows the
 * value, so it is handled the same way via `started_at`, for
 * forward-compatibility with any future queueing stage.
 *
 * This is deliberately a "possibly abandoned" signal, not a "definitely
 * crashed" one — a run can be genuinely busy (a slow adapter.load()
 * network call, for instance) without writing a heartbeat, so crossing the
 * threshold is treated as operational wording ("stale") everywhere in the
 * UI, never as a hard factual claim.
 */
export function isStaleImportRun(input: StaleCheckInput, now: Date = new Date()): boolean {
  if (input.status !== "queued" && input.status !== "running") {
    return false;
  }

  const referenceIso =
    input.status === "running" && input.heartbeatAt !== null ? input.heartbeatAt : input.startedAt;
  const referenceMs = Date.parse(referenceIso);

  if (!Number.isFinite(referenceMs)) {
    return false;
  }

  return now.getTime() - referenceMs > STALE_THRESHOLD_MS;
}
