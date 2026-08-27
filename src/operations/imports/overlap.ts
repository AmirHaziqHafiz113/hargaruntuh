/**
 * Pure detection of the DB-level overlap conflict. No database, no network —
 * operates only on the already-returned `IngestionResult` shape.
 */

import type { IngestionIssue, IngestionResult } from "@/ingestion/types";

/** Must exactly match the index name in supabase/migrations/0007_import_overlap_guard.sql. */
export const OVERLAP_INDEX_NAME = "import_runs_one_inflight_per_source";

type OverlapCheckableResult = Pick<IngestionResult, "status" | "runId"> & {
  errors: Pick<IngestionIssue, "message">[];
};

/**
 * True only for the exact shape `createImportRun()`
 * (src/ingestion/repository.ts) produces when the partial unique index from
 * migration 0007 rejects a genuinely concurrent insert: `runIngestion()`
 * catches that throw internally and returns a typed "failed" result with
 * `runId: null`. The original Postgres error code does not survive that
 * layer (repository.ts's `fail()` throws a plain `Error`, discarding
 * `.code`), so the specific quoted constraint name inside the flattened
 * message is the only safe, precise signal available here. Any OTHER
 * unique violation elsewhere in the run (a merchant or listing conflict, for
 * example) carries a different constraint name and is correctly NOT matched
 * — this must never be mistaken for "this source is busy".
 */
export function isOverlapConflict(result: OverlapCheckableResult): boolean {
  return (
    result.status === "failed" &&
    result.runId === null &&
    result.errors.some((issue) => issue.message.includes(`"${OVERLAP_INDEX_NAME}"`))
  );
}
