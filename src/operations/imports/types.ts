/**
 * Shared contracts for the source-run orchestration service
 * (src/operations/imports/run-source.ts). Pure types only — no database, no
 * network. Safe to import from an admin Server Action, a test file, or a
 * future scheduled job.
 */

import type { ImportRunStatus } from "@/ingestion/types";

export type DealEvaluationOutcome =
  | {
      status: "succeeded";
      evaluated: number;
      activated: number;
      candidates: number;
      expired: number;
      unchanged: number;
    }
  | { status: "failed" }
  | { status: "skipped" };

/**
 * Why a run could not even be attempted. Distinct from "the import itself
 * failed" (see RunSourceOutcome.importStatus) — these are pre-flight
 * rejections that never reached `runIngestion()` at all, except
 * "source_busy", which can also be detected AFTER attempting ingestion (a
 * genuine race caught by the DB-level unique index).
 */
export type RunSourceRejectionReason =
  | "source_not_found"
  | "source_inactive"
  | "source_not_registered"
  | "source_environment_blocked"
  | "source_not_configured"
  | "source_busy"
  | "internal_error";

export interface RunSourceRejection {
  status: "error";
  reason: RunSourceRejectionReason;
  /** Only ever set for "source_busy" — lets the caller link to the run already in progress. */
  inFlightRunId: string | null;
}

/**
 * The operation executed to completion — this covers a FAILED or CANCELLED
 * import too, not just a successful one. `importStatus` is the fact about
 * ingestion; `dealEvaluation` is an entirely separate fact about the
 * evaluator. Neither is ever folded into the other — see the module doc on
 * run-source.ts.
 */
export interface RunSourceOutcome {
  status: "ok";
  sourceId: string;
  sourceSlug: string;
  sourceName: string;
  importRunId: string | null;
  importStatus: ImportRunStatus;
  received: number;
  processed: number;
  created: number;
  updated: number;
  rejected: number;
  errorCount: number;
  dealEvaluation: DealEvaluationOutcome;
  /**
   * True only for a chunked (web-crawl) run whose just-processed chunk was
   * NOT the final one — i.e. `import_runs` was left `queued` with an
   * advanced cursor, not finalized. False for every non-chunked source, and
   * false for a chunked run's failed/cancelled/final chunk. This is what
   * lets a caller (see src/operations/scheduler/run-queued-manual-collections.ts's
   * multi-chunk work loop) decide whether to immediately claim/process
   * another chunk of the SAME run within the same scheduler invocation,
   * without a second database read.
   */
  moreChunksRemain: boolean;
}

export type RunSourceResult = RunSourceOutcome | RunSourceRejection;
