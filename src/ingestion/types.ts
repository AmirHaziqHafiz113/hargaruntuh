/**
 * Shared contracts for the ingestion engine.
 *
 * Nothing in this file touches the database or the network, so it is safe to
 * import from anywhere. The engine itself (ingest.ts, repository.ts) is
 * server-only.
 */

/** Variant id used when a source does not model variants at all. */
export const DEFAULT_VARIANT_ID = "default";

/**
 * A listing after an adapter has translated it out of its marketplace-specific
 * shape. This is the ONLY contract the engine understands — deliberately free
 * of marketplace-specific fields, so adapters absorb that difference.
 *
 * `externalProductId` and `externalMerchantId` are required because they are
 * what makes a repeated import idempotent.
 */
export interface NormalizedListing {
  /** Must match an existing `marketplaces.slug`. Never auto-created. */
  marketplaceSlug: string;
  /** Marketplace-assigned product id. Required for idempotency. */
  externalProductId: string;
  /** Blank or missing is normalized to `DEFAULT_VARIANT_ID`. */
  externalVariantId?: string;
  title: string;

  /** Marketplace-assigned merchant id. Required for idempotency. */
  externalMerchantId: string;
  merchantName: string;
  merchantStoreUrl?: string;
  merchantIsOfficial?: boolean;

  brand?: string;
  /** Resolved against existing categories. Unknown slugs are stored as null. */
  categorySlug?: string;
  description?: string;

  currentPrice: number;
  originalPrice?: number;
  currency: string;
  productUrl: string;
  affiliateUrl?: string;
  /**
   * A generated affiliate URL used ONLY when the listing has none: written on
   * insert when `affiliateUrl` is absent, and on update only if the stored
   * affiliate_url is null/blank. Never replaces an existing non-blank value
   * (manual / extension-captured links win) and never overrides an explicit
   * `affiliateUrl`. See persistListing in repository.ts.
   */
  defaultAffiliateUrl?: string;
  imageUrl?: string;
  stockStatus?: string;
  rating?: number;
  reviewCount?: number;
}

/**
 * A `NormalizedListing` that has passed validation: strings are trimmed, blank
 * optionals are dropped, and the variant id is guaranteed to be present.
 */
export interface ValidatedListing extends NormalizedListing {
  externalVariantId: string;
}

/**
 * The engine knows how to drive a source, not how to read one. An adapter
 * supplies both halves: where the raw items come from, and how one raw item
 * becomes a `NormalizedListing`.
 */
export interface IngestionAdapter {
  /** Must match an existing, active `data_sources.slug`. */
  sourceSlug: string;
  /** Fetch/read the raw items. Throwing here fails the whole run. `context` identifies the run (and who started it) for adapters that need it. */
  load(context?: IngestionLoadContext): Promise<unknown[]>;
  /** Translate one raw item. Throwing here rejects only that item. */
  normalize(raw: unknown): NormalizedListing | Promise<NormalizedListing>;

  /**
   * Optional post-run hook for source-specific follow-up work that needs the
   * ids of what this run actually persisted (e.g. the shopee-my adapter's
   * capped, Shopee-specific deal verification). Called by runIngestion only
   * when the run finished `succeeded`, after the run row is finalized — and
   * also when nothing was persisted (an empty list), so the hook can record
   * "no candidates" instead of staying silent.
   * Failures are caught and logged by the engine — never fail the import.
   */
  afterIngestion?(persisted: PersistedIngestionItem[], context: IngestionRunContext): Promise<void>;
}

/** What load() is told about the run it belongs to. */
export interface IngestionLoadContext {
  runId: string;
  /** "scheduled" when the cron scheduler started the run; absent for a manual (admin) run. */
  trigger?: ImportRunTrigger;
}

/** Identifies the finished run to an afterIngestion hook, so follow-up work can record its outcome against it. */
export interface IngestionRunContext {
  runId: string;
  sourceId: string;
  sourceSlug: string;
  /**
   * `import_runs.metadata` exactly as THIS run wrote it at creation (`{ trigger }` for a scheduled run, `{}` otherwise).
   * Lets a hook that merges its own key into the metadata skip re-reading the row (one request) — valid only because
   * nothing else writes metadata for a run of this shape between creation and this hook.
   */
  runMetadata?: Record<string, unknown>;
}

/** One item runIngestion successfully persisted, handed to IngestionAdapter.afterIngestion. */
export interface PersistedIngestionItem {
  raw: unknown;
  listingId: string;
  created: boolean;
  priceChanged: boolean;
}

/** Machine-readable reason a field failed validation. */
export type ValidationCode =
  | "required"
  | "blank"
  | "invalid_type"
  | "not_finite"
  | "negative"
  | "out_of_range"
  | "invalid_url";

export interface ValidationIssue {
  /** Field on `NormalizedListing`, e.g. "currentPrice". */
  field: string;
  code: ValidationCode;
  message: string;
}

export type ValidationResult =
  | { ok: true; value: ValidatedListing }
  | { ok: false; issues: ValidationIssue[] };

/**
 * Statuses allowed by `import_runs_status_check` in
 * supabase/migrations/0002_platform_foundation.sql. Do not widen without
 * changing that constraint first.
 */
export type ImportRunStatus =
  | "queued"
  | "running"
  | "succeeded"
  | "failed"
  | "cancelled";

/** Who started a run. Stored at `import_runs.metadata.trigger` only for scheduled runs; absent means a manual (admin) run. */
export type ImportRunTrigger = "scheduled";

/** Machine-readable reason an item or a run failed. Stored in `import_errors.error_code`. */
export type IngestionErrorCode =
  | "source_not_found"
  | "source_inactive"
  | "load_failed"
  | "normalize_failed"
  | "validation_failed"
  | "unknown_marketplace"
  | "persist_failed"
  | "run_failed";

export interface IngestionIssue {
  /** Position in the source payload; null for run-level failures. */
  index: number | null;
  /** Best available identifier for the offending item. */
  externalReference: string | null;
  code: IngestionErrorCode;
  message: string;
}

/** What `runIngestion` returns. Contains no secrets and no raw source payloads. */
export interface IngestionResult {
  /** Null when the run could not be recorded at all (unknown source). */
  runId: string | null;
  sourceSlug: string;
  status: ImportRunStatus;
  /** Raw items the adapter produced. */
  received: number;
  /** Items persisted successfully. */
  processed: number;
  /** Listings inserted. */
  created: number;
  /** Listings updated. */
  updated: number;
  /** Items that failed normalize, validation, marketplace resolution or persistence. */
  rejected: number;
  /** Rows written to `import_errors`. */
  errorCount: number;
  errors: IngestionIssue[];
}

/** Counters mirroring the `import_runs` columns of the same name. */
export interface ImportRunCounters {
  itemsReceived: number;
  itemsProcessed: number;
  itemsCreated: number;
  itemsUpdated: number;
  itemsRejected: number;
  errorCount: number;
}
