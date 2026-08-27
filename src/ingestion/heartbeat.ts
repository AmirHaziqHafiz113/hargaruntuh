/**
 * Pure heartbeat-timing controller. No database, no timers — the ingestion
 * loop (src/ingestion/ingest.ts) calls `isDue()` between item-processing
 * boundaries and calls `markSent()` right after it actually writes one.
 */

/**
 * Throttle interval between heartbeat/cancellation-check writes while a run
 * is processing. Exactly 30 seconds: frequent enough that a genuinely
 * crashed worker is caught well within the 30-minute stale threshold (see
 * stale.ts) with wide margin, infrequent enough that it never adds
 * meaningful DB load even for a source processing thousands of items — this
 * is a per-TIME-INTERVAL check, never a per-item one.
 */
export const HEARTBEAT_INTERVAL_MS = 30_000;

/** `lastHeartbeatAtMs === null` means "never written yet" — always due immediately (the run-start heartbeat). */
export function isHeartbeatDue(lastHeartbeatAtMs: number | null, now: number = Date.now()): boolean {
  if (lastHeartbeatAtMs === null) {
    return true;
  }

  return now - lastHeartbeatAtMs >= HEARTBEAT_INTERVAL_MS;
}

export interface HeartbeatController {
  isDue(now?: number): boolean;
  markSent(now?: number): void;
}

/** One instance per run — holds only an in-memory "last sent" timestamp, nothing persisted. */
export function createHeartbeatController(): HeartbeatController {
  let lastSentAtMs: number | null = null;

  return {
    isDue(now: number = Date.now()): boolean {
      return isHeartbeatDue(lastSentAtMs, now);
    },
    markSent(now: number = Date.now()): void {
      lastSentAtMs = now;
    },
  };
}
