/**
 * Public surface of the ingestion engine.
 *
 * Server-only — importing this pulls in the service-role Supabase client.
 * A future adapter should only ever need these exports.
 */

export { runIngestion } from "./ingest";
export type { RunIngestionOptions } from "./ingest";
export { validateListing } from "./validation";
export { DEFAULT_VARIANT_ID } from "./types";
export type {
  ImportRunCounters,
  ImportRunStatus,
  IngestionAdapter,
  IngestionErrorCode,
  IngestionIssue,
  IngestionResult,
  NormalizedListing,
  ValidatedListing,
  ValidationCode,
  ValidationIssue,
  ValidationResult,
} from "./types";

/**
 * Also exported here (rather than requiring a direct `@/ingestion/repository`
 * import) for the Website "Collect Products" manual-collection flow: queueing
 * a request (createQueuedImportRun), claiming it from the background
 * scheduler tick (claimQueuedImportRun), and — on a pre-flight rejection for
 * an already-claimed run — finalizing it (finishImportRun). See
 * src/operations/retailers/collect-runner.ts and
 * src/operations/scheduler/run-queued-manual-collections.ts.
 */
export { claimQueuedImportRun, createQueuedImportRun, finishImportRun } from "./repository";
