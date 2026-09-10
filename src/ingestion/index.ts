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
 *
 * `persistListing`/`insertPriceHistory`/`resolveMerchantId` are exported for
 * the ONE Phase 6 case that needs the real persistence path directly rather
 * than through a full IngestionAdapter/runIngestion() pass: website deal
 * verification finding the price has moved even further since the
 * candidate was created (src/deals/verify-website-candidate.ts) — reusing
 * these exact functions is what "record/update price through the existing
 * ingestion path" means; a second write path is never built for this.
 *
 * `loadImportRunProgress`/`markImportRunResumable` back the resumable
 * chunked website-collection flow (src/operations/imports/run-source.ts) —
 * reading/writing `import_runs.metadata`'s cursor so a web-crawl import can
 * never again be stuck at `status = 'running'` for longer than one chunk.
 */
export {
  claimQueuedImportRun,
  createQueuedImportRun,
  finishImportRun,
  insertPriceHistory,
  loadImportRunProgress,
  markImportRunResumable,
  persistListing,
  recordFinalWebsiteCollectionProgress,
  resolveMerchantId,
  shouldRecordPriceHistorySnapshot,
  toWebsiteCollectionProgress,
} from "./repository";
export type { MerchantInput, PersistListingContext, PersistListingResult, WebsiteCollectionProgress } from "./repository";
