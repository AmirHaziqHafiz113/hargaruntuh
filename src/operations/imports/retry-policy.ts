/**
 * Pure retry-eligibility rule. No database — src/operations/imports/retry.ts
 * holds the lookup that supplies a run's current status.
 */

import type { ImportRunStatus } from "@/ingestion/types";

const RETRYABLE_STATUSES: ReadonlySet<ImportRunStatus> = new Set<ImportRunStatus>(["failed", "cancelled"]);

/**
 * Only `failed`/`cancelled` runs may be retried:
 *   - `succeeded` — nothing to retry; use Run Now from /admin/sources instead.
 *   - `queued`/`running` — already in flight; retrying would race the very
 *     overlap guard this whole feature exists to enforce.
 */
export function isRetryableStatus(status: ImportRunStatus): boolean {
  return RETRYABLE_STATUSES.has(status);
}
