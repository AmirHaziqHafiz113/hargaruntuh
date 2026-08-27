/**
 * Pure policy for when to run deal evaluation after ingestion, and how to
 * interpret its result. No database, no network.
 */

import type { DealEvaluationResult } from "@/deals";
import type { ImportRunStatus } from "@/ingestion/types";

import type { DealEvaluationOutcome } from "./types";

/**
 * Only a `succeeded` import runs the evaluator. `failed` and `cancelled`
 * both skip it — a cancelled run (source deactivated mid-flight) processed
 * nothing, and a failed run's data cannot be trusted. A `succeeded` run
 * that still rejected some records is exactly the case this MUST return
 * true for: rejected records are a normal, expected outcome for the
 * records that failed, not a reason to skip evaluating the records that
 * succeeded.
 */
export function shouldEvaluateDealsAfterImport(importStatus: ImportRunStatus): boolean {
  return importStatus === "succeeded";
}

/**
 * `evaluateDeals()` (src/deals/evaluate.ts) never throws by contract, but
 * this still treats an unexpected throw as a failure rather than trusting
 * that contract blindly — see run-source.ts's try/catch around the call.
 * Here, given an actual result, a batch-level issue (`listingId === null`,
 * e.g. "listing_load_failed") means NOTHING was evaluated — the same
 * interpretation already used by src/app/api/dev/evaluate-deals/route.ts.
 * Per-listing issues alongside a real batch result are NOT a failure: most
 * listings were still evaluated correctly, and the evaluator's own
 * per-listing error recovery already accounts for that.
 *
 * Import success and evaluator success are different facts — this function
 * never touches or knows about `importStatus`. A caller must keep them as
 * separate fields on the final result (see RunSourceOutcome), never let an
 * evaluator failure be reported as though the import itself failed.
 */
export function interpretDealEvaluationResult(result: DealEvaluationResult): DealEvaluationOutcome {
  const failedOutright = result.errors.some((issue) => issue.listingId === null);

  if (failedOutright) {
    return { status: "failed" };
  }

  return {
    status: "succeeded",
    evaluated: result.evaluated,
    activated: result.activated,
    candidates: result.candidates,
    expired: result.expired,
    unchanged: result.unchanged,
  };
}
