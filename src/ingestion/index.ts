/**
 * Public surface of the ingestion engine.
 *
 * Server-only — importing this pulls in the service-role Supabase client.
 * A future adapter should only ever need these exports.
 */

export { runIngestion } from "./ingest";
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
