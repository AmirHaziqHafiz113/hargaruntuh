/**
 * recordOperationalEvent() — the one entry point every failure-capture
 * boundary calls (task section 3/9). Best-effort, by construction:
 *
 *   - never throws (top-level try/catch; every repository.ts call already
 *     swallows its own errors, this is defense in depth, not the only
 *     layer)
 *   - never replaces the caller's real error handling — every boundary
 *     this is wired into (run-source.ts, recovery.ts,
 *     scheduler-tick-recorder.ts) already does its own console.error /
 *     returns its own real status BEFORE calling this; this only adds a
 *     durable, queryable record alongside that, never instead of it
 *   - metadata/summary are sanitized here, not trusted from the caller —
 *     see sanitize.ts
 *   - applies dedup-policy.ts before ever touching the database, so a
 *     "should this insert happen at all" decision never depends on a
 *     failed query being mistaken for "no match"
 *
 * A monitoring-storage failure (Supabase down, RLS misconfigured, whatever)
 * can only ever result in `{ recorded: false }` — it can never throw back
 * into the import/scheduler job that called it.
 */

import "server-only";

import { dedupStrategyFor, shouldSkipRecording } from "./dedup-policy";
import { hasMatchingRecentEvent, insertOperationalEvent } from "./repository";
import { sanitizeEventMetadata, sanitizeEventSummary } from "./sanitize";
import { DEFAULT_EVENT_SEVERITY, type RecordOperationalEventInput, type RecordOperationalEventResult } from "./types";

export async function recordOperationalEvent(
  input: RecordOperationalEventInput
): Promise<RecordOperationalEventResult> {
  try {
    const severity = input.severity ?? DEFAULT_EVENT_SEVERITY[input.eventType];
    const sourceId = input.sourceId ?? null;
    const importRunId = input.importRunId ?? null;
    const summary = sanitizeEventSummary(input.summary);
    const metadata = sanitizeEventMetadata(input.metadata ?? {});

    const strategy = dedupStrategyFor(input.eventType);
    const existingMatchFound = await hasMatchingRecentEvent(input.eventType, strategy, { sourceId, importRunId });

    if (shouldSkipRecording(strategy, existingMatchFound)) {
      return { recorded: false };
    }

    const inserted = await insertOperationalEvent({
      eventType: input.eventType,
      severity,
      sourceId,
      importRunId,
      summary,
      metadata,
    });

    return { recorded: inserted };
  } catch (error) {
    console.error("[monitoring] recordOperationalEvent threw unexpectedly:", error);

    return { recorded: false };
  }
}
