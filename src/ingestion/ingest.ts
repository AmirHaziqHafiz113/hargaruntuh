/**
 * The ingestion engine.
 *
 * Drives an adapter through one import run: load, normalize, validate, resolve
 * references, persist idempotently, and record what happened in `import_runs`
 * and `import_errors`.
 *
 * The engine knows nothing about any specific marketplace payload. That
 * knowledge belongs entirely to the adapter.
 *
 * Also owns cooperative cancellation: between processing items (never
 * mid-item, and never able to interrupt an external call like
 * adapter.load() already in progress), it periodically (see
 * src/ingestion/heartbeat.ts) writes a heartbeat and checks whether an
 * admin has requested cancellation (`cancellation_requested_at`, added by
 * supabase/migrations/0008_import_run_control.sql). Seeing one stops the
 * loop and finishes the run as `cancelled`, preserving every counter
 * accumulated so far — see the "Main pass" section below.
 *
 * Server-only: reaches the database through repository.ts, which uses the
 * service-role client.
 */

import "server-only";

import { resolveCanonicalProductCategory } from "./category-resolver";
import { createHeartbeatController } from "./heartbeat";
import {
  createImportRun,
  findDataSource,
  finishImportRun,
  insertPriceHistory,
  loadCategoryIds,
  loadMarketplaceIds,
  markDataSourceSuccess,
  persistListing,
  recordHeartbeatAndCheckCancellation,
  recordImportError,
  resolveMerchantId,
  shouldRecordPriceHistorySnapshot,
} from "./repository";
import {
  type ImportRunCounters,
  type ImportRunTrigger,
  type ImportRunStatus,
  type IngestionAdapter,
  type IngestionErrorCode,
  type IngestionIssue,
  type IngestionResult,
  type NormalizedListing,
  type PersistedIngestionItem,
  type ValidatedListing,
  type ValidationIssue,
} from "./types";
import { validateListing } from "./validation";

/** Diagnostic snapshots are capped so `import_errors` stays small and readable. */
const MAX_TEXT_LENGTH = 200;
const MAX_RAW_KEYS = 20;

/**
 * How many consecutive heartbeat/cancellation checks may fail before this
 * is logged as its own, louder warning (see recordHeartbeatAndCheckCancellation's
 * doc in repository.ts). A single transient failure is normal and silent;
 * a persistent control-plane outage would make cancellation impossible and
 * must be visible in server logs even though the run itself keeps going.
 */
const MAX_CONSECUTIVE_CONTROL_FAILURES = 3;

function toMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message;
  }

  return typeof error === "string" ? error : "Unknown error";
}

function truncate(value: string): string {
  return value.length > MAX_TEXT_LENGTH
    ? `${value.slice(0, MAX_TEXT_LENGTH)}…`
    : value;
}

function safeText(value: unknown): string | null {
  return typeof value === "string" ? truncate(value) : null;
}

function safeNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

/**
 * A whitelisted snapshot of a listing — never the whole record, never anything
 * the adapter carried over from its source configuration.
 */
function listingSnapshot(
  listing: NormalizedListing
): Record<string, unknown> {
  return {
    marketplaceSlug: safeText(listing.marketplaceSlug),
    externalProductId: safeText(listing.externalProductId),
    externalVariantId: safeText(listing.externalVariantId),
    externalMerchantId: safeText(listing.externalMerchantId),
    title: safeText(listing.title),
    currentPrice: safeNumber(listing.currentPrice),
    currency: safeText(listing.currency),
  };
}

/**
 * For a payload that failed before normalization we record its SHAPE only —
 * the top-level key names, never their values. A raw external payload may carry
 * tokens or credentials, so it is never persisted verbatim.
 */
function rawSnapshot(raw: unknown): Record<string, unknown> {
  if (raw === null || typeof raw !== "object") {
    return { rawType: raw === null ? "null" : typeof raw };
  }

  if (Array.isArray(raw)) {
    return { rawType: "array", rawLength: raw.length };
  }

  const keys = Object.keys(raw as Record<string, unknown>);

  return {
    rawType: "object",
    rawKeyCount: keys.length,
    rawKeys: keys.slice(0, MAX_RAW_KEYS),
  };
}

function describeIssues(issues: ValidationIssue[]): string {
  return truncate(
    issues.map((issue) => `${issue.field}:${issue.code}`).join(", ")
  );
}

/** Human-readable pointer at the offending item, safe to store. */
function referenceOf(listing: NormalizedListing): string | null {
  const productId = safeText(listing.externalProductId);

  if (productId === null) {
    return null;
  }

  const marketplace = safeText(listing.marketplaceSlug) ?? "?";
  const variant = safeText(listing.externalVariantId) ?? "default";

  return `${marketplace}:${productId}:${variant}`;
}

function emptyCounters(): ImportRunCounters {
  return {
    itemsReceived: 0,
    itemsProcessed: 0,
    itemsCreated: 0,
    itemsUpdated: 0,
    itemsRejected: 0,
    errorCount: 0,
  };
}

function toResult(
  sourceSlug: string,
  runId: string | null,
  status: ImportRunStatus,
  counters: ImportRunCounters,
  errors: IngestionIssue[]
): IngestionResult {
  return {
    runId,
    sourceSlug,
    status,
    received: counters.itemsReceived,
    processed: counters.itemsProcessed,
    created: counters.itemsCreated,
    updated: counters.itemsUpdated,
    rejected: counters.itemsRejected,
    errorCount: counters.errorCount,
    errors,
  };
}

interface RunContext {
  runId: string;
  adapter: IngestionAdapter;
  marketplaceIds: Map<string, string>;
  categoryIds: Map<string, string>;
  /** Per-run merchant memo, keyed by `${marketplaceId}:${externalMerchantId}`. */
  merchantIds: Map<string, string>;
  counters: ImportRunCounters;
  errors: IngestionIssue[];
  /** Items persisted this run — collected only when the adapter has an afterIngestion hook. */
  persisted: PersistedIngestionItem[];
}

/** Records one item-level failure and counts it as rejected. */
async function rejectItem(
  context: RunContext,
  issue: IngestionIssue,
  payload: Record<string, unknown> | null
): Promise<void> {
  context.counters.itemsRejected += 1;
  context.errors.push(issue);

  const written = await recordImportError(context.runId, {
    externalReference: issue.externalReference,
    errorCode: issue.code,
    message: issue.message,
    payload,
  });

  // `error_count` tracks rows actually written to `import_errors`.
  if (written) {
    context.counters.errorCount += 1;
  }
}

async function resolveMerchant(
  context: RunContext,
  marketplaceId: string,
  listing: ValidatedListing
): Promise<string> {
  const key = `${marketplaceId}:${listing.externalMerchantId}`;
  const cached = context.merchantIds.get(key);

  if (cached !== undefined) {
    return cached;
  }

  const merchantId = await resolveMerchantId({
    marketplaceId,
    externalMerchantId: listing.externalMerchantId,
    name: listing.merchantName,
    storeUrl: listing.merchantStoreUrl,
    isOfficial: listing.merchantIsOfficial,
  });

  context.merchantIds.set(key, merchantId);

  return merchantId;
}

/**
 * Processes one raw item. Never throws: a bad item is recorded and the run
 * continues with the next one.
 */
async function processItem(
  context: RunContext,
  raw: unknown,
  index: number
): Promise<void> {
  let normalized: NormalizedListing;

  try {
    normalized = await context.adapter.normalize(raw);
  } catch (error) {
    await rejectItem(
      context,
      {
        index,
        externalReference: null,
        code: "normalize_failed",
        message: toMessage(error),
      },
      rawSnapshot(raw)
    );

    return;
  }

  const validation = validateListing(normalized);

  if (!validation.ok) {
    await rejectItem(
      context,
      {
        index,
        externalReference: referenceOf(normalized),
        code: "validation_failed",
        message: describeIssues(validation.issues),
      },
      { ...listingSnapshot(normalized), issues: validation.issues }
    );

    return;
  }

  const listing = validation.value;
  const reference = referenceOf(listing);

  const marketplaceId = context.marketplaceIds.get(listing.marketplaceSlug);

  // Marketplaces are never auto-created; an unknown slug rejects the item.
  if (marketplaceId === undefined) {
    await rejectItem(
      context,
      {
        index,
        externalReference: reference,
        code: "unknown_marketplace",
        message: `Unknown marketplace slug "${listing.marketplaceSlug}"`,
      },
      listingSnapshot(listing)
    );

    return;
  }

  // Categories are never auto-created either, but an unknown one is stored as
  // null rather than losing an otherwise valid listing. Shared resolver
  // (category-resolver.ts): prefers the adapter's own explicit categorySlug,
  // falls back to deterministic title classification — same boundary
  // persistNormalizedListingObservation() uses, so every ingestion path
  // gets identical category behavior.
  const categoryResolution = resolveCanonicalProductCategory({
    explicitCategorySlug: listing.categorySlug,
    title: listing.title,
  });
  const categoryId = categoryResolution.slug === null ? null : context.categoryIds.get(categoryResolution.slug) ?? null;

  try {
    const merchantId = await resolveMerchant(context, marketplaceId, listing);

    const result = await persistListing(listing, {
      marketplaceId,
      merchantId,
      categoryId,
    });

    // A new listing always gets an opening observation; an existing one
    // only when the price actually moved OR a routine weekly snapshot is
    // due (shouldRecordPriceHistorySnapshot, repository.ts) — so re-running
    // an unchanged import adds no duplicate history beyond that.
    if (await shouldRecordPriceHistorySnapshot(result.listingId, result.priceChanged)) {
      await insertPriceHistory(
        result.listingId,
        listing.currentPrice,
        listing.originalPrice
      );
    }

    context.counters.itemsProcessed += 1;

    if (context.adapter.afterIngestion) {
      context.persisted.push({ raw, listingId: result.listingId, created: result.created, priceChanged: result.priceChanged });
    }

    if (result.created) {
      context.counters.itemsCreated += 1;
    } else {
      context.counters.itemsUpdated += 1;
    }
  } catch (error) {
    await rejectItem(
      context,
      {
        index,
        externalReference: reference,
        code: "persist_failed",
        message: toMessage(error),
      },
      listingSnapshot(listing)
    );
  }
}

export interface RunIngestionOptions {
  /**
   * When set, this run has ALREADY been created and atomically claimed as
   * `running` (see claimQueuedImportRun in repository.ts) — used only by
   * the Website "Collect Products" manual-collection background flow
   * (src/operations/scheduler/run-queued-manual-collections.ts). This run
   * id is used directly instead of calling createImportRun(); every other
   * caller omits this option and gets the existing behavior completely
   * unchanged, a brand-new row created here.
   */
  existingRunId?: string;
  /** Recorded at `import_runs.metadata.trigger` when this call creates the run. Omitted for a manual run (nothing is written). */
  trigger?: ImportRunTrigger;
  /**
   * The data_sources row the caller JUST read (id/slug/active). When its slug is the adapter's, the run reuses it
   * instead of looking the same row up again — one Supabase request saved per run on a request-budgeted path.
   */
  knownDataSource?: { id: string; slug: string; isActive: boolean };
}

/**
 * Runs one ingestion pass for an adapter.
 *
 * Never throws: every outcome, including a catastrophic one, comes back as a
 * typed `IngestionResult`. The result contains no secrets and no raw payloads.
 *
 * Note that `status` describes whether the ENGINE completed, not whether the
 * data was clean. A run where every item was rejected still reports
 * `succeeded`, with the detail in `rejected` and `errors`.
 *
 * `status: 'cancelled'` means a cooperative cancellation request was seen
 * (or, in the source-inactive case above, that the source turned out to be
 * disabled) — either way, whatever items were already processed before
 * stopping are NOT rolled back; see the module doc's partial-import note.
 */
export async function runIngestion(
  adapter: IngestionAdapter,
  options: RunIngestionOptions = {}
): Promise<IngestionResult> {
  const sourceSlug = adapter.sourceSlug;
  const counters = emptyCounters();
  const errors: IngestionIssue[] = [];

  // ---------------------------------------------------------------------------
  // Resolve the source. Without one there is no run to attach anything to.
  // ---------------------------------------------------------------------------
  let source: Awaited<ReturnType<typeof findDataSource>>;

  try {
    source = options.knownDataSource && options.knownDataSource.slug === sourceSlug ? options.knownDataSource : await findDataSource(sourceSlug);
  } catch (error) {
    errors.push({
      index: null,
      externalReference: sourceSlug,
      code: "run_failed",
      message: toMessage(error),
    });

    return toResult(sourceSlug, null, "failed", counters, errors);
  }

  if (source === null) {
    errors.push({
      index: null,
      externalReference: sourceSlug,
      code: "source_not_found",
      message: `No data source with slug "${sourceSlug}"`,
    });

    return toResult(sourceSlug, null, "failed", counters, errors);
  }

  const dataSource = source;

  let runId: string;

  if (options.existingRunId !== undefined) {
    // Already created and claimed as `running` by the caller — see
    // RunIngestionOptions's own doc.
    runId = options.existingRunId;
  } else {
    try {
      runId = options.trigger ? await createImportRun(dataSource.id, { trigger: options.trigger }) : await createImportRun(dataSource.id);
    } catch (error) {
      errors.push({
        index: null,
        externalReference: sourceSlug,
        code: "run_failed",
        message: toMessage(error),
      });

      return toResult(sourceSlug, null, "failed", counters, errors);
    }
  }

  // An inactive source is not an error, but it must not ingest. The run is
  // still recorded so the attempt is visible.
  if (!dataSource.isActive) {
    const issue: IngestionIssue = {
      index: null,
      externalReference: sourceSlug,
      code: "source_inactive",
      message: `Data source "${sourceSlug}" is inactive`,
    };

    errors.push(issue);

    if (
      await recordImportError(runId, {
        externalReference: sourceSlug,
        errorCode: issue.code,
        message: issue.message,
        payload: null,
      })
    ) {
      counters.errorCount += 1;
    }

    try {
      const finished = await finishImportRun(runId, "cancelled", counters);

      if (!finished) {
        console.warn(
          `[ingestion] run ${runId} completion (inactive source) affected no rows — its status was already changed by another process.`
        );
      }
    } catch (error) {
      errors.push({
        index: null,
        externalReference: sourceSlug,
        code: "run_failed",
        message: `run completion failed: ${toMessage(error)}`,
      });
    }

    return toResult(sourceSlug, runId, "cancelled", counters, errors);
  }

  // ---------------------------------------------------------------------------
  // Main pass.
  // ---------------------------------------------------------------------------
  let status: ImportRunStatus = "succeeded";
  // Tracks which phase a catastrophic failure came from, for the error code.
  let phase: IngestionErrorCode = "run_failed";
  // Set only when another trusted process (Recover Stuck Run) has already
  // moved this row to a terminal status — this worker must then skip its
  // own terminal write entirely, not merely let finishImportRun's guard
  // no-op it.
  let supersededExternally = false;
  const persisted: PersistedIngestionItem[] = [];

  try {
    const [marketplaceIds, categoryIds] = await Promise.all([
      loadMarketplaceIds(),
      loadCategoryIds(),
    ]);

    phase = "load_failed";

    const rawItems = await adapter.load({ runId, trigger: options.trigger });

    if (!Array.isArray(rawItems)) {
      throw new Error("adapter.load() must resolve to an array");
    }

    phase = "run_failed";
    counters.itemsReceived = rawItems.length;

    const context: RunContext = {
      runId,
      adapter,
      marketplaceIds,
      categoryIds,
      merchantIds: new Map<string, string>(),
      counters,
      errors,
      persisted,
    };

    // Throttled control check — see src/ingestion/heartbeat.ts. This is a
    // per-TIME-INTERVAL check (~30s), never a per-item one: cheap even for
    // a source processing thousands of items.
    const heartbeat = createHeartbeatController();
    let consecutiveControlFailures = 0;

    // Sequential on purpose: concurrent items would race each other on the
    // shared merchant/product lookups for no meaningful gain at MVP volumes.
    // This is also the cooperative-cancellation boundary: cancellation is
    // only ever checked BETWEEN items, never mid-item — it cannot interrupt
    // an external call (e.g. adapter.load()) already in progress.
    for (let index = 0; index < rawItems.length; index += 1) {
      if (heartbeat.isDue()) {
        const control = await recordHeartbeatAndCheckCancellation(runId);

        heartbeat.markSent();

        if (control.outcome === "check_failed") {
          consecutiveControlFailures += 1;

          if (consecutiveControlFailures >= MAX_CONSECUTIVE_CONTROL_FAILURES) {
            console.error(
              `[ingestion] run ${runId}: ${consecutiveControlFailures} consecutive heartbeat/cancellation checks have failed — cooperative cancellation is currently unreliable for this run.`
            );
          }
          // A transient control-plane failure must not itself abort an
          // otherwise-healthy import over one missed check — carry on.
        } else {
          consecutiveControlFailures = 0;

          if (control.outcome === "superseded") {
            supersededExternally = true;

            break;
          }

          if (control.cancellationRequested) {
            status = "cancelled";

            break;
          }
        }
      }

      await processItem(context, rawItems[index], index);
    }
  } catch (error) {
    status = "failed";

    const issue: IngestionIssue = {
      index: null,
      externalReference: sourceSlug,
      code: phase,
      message: toMessage(error),
    };

    errors.push(issue);

    if (
      await recordImportError(runId, {
        externalReference: sourceSlug,
        errorCode: issue.code,
        message: issue.message,
        payload: null,
      })
    ) {
      counters.errorCount += 1;
    }
  } finally {
    if (supersededExternally) {
      console.warn(
        `[ingestion] run ${runId} was already moved out of 'running' by another process (e.g. Recover Stuck Run) — skipping this worker's own terminal write.`
      );
      status = "cancelled";
    } else {
      try {
        const finished = await finishImportRun(runId, status, counters);

        if (!finished) {
          console.warn(
            `[ingestion] run ${runId} completion (${status}) affected no rows — another process already finalized this run first; reporting it as cancelled rather than claiming this worker's own outcome.`
          );
          status = "cancelled";
        }
      } catch (error) {
        status = "failed";

        errors.push({
          index: null,
          externalReference: sourceSlug,
          code: "run_failed",
          message: `run completion failed: ${toMessage(error)}`,
        });
      }
    }
  }

  if (status === "succeeded") {
    try {
      await markDataSourceSuccess(dataSource.id);
    } catch {
      // Non-fatal: the ingestion itself already completed.
    }

    // Source-specific follow-up (e.g. capped Shopee deal verification). The
    // run is already finalized above; a failure here must never fail the import.
    if (adapter.afterIngestion) {
      try {
        await adapter.afterIngestion(persisted, {
          runId,
          sourceId: dataSource.id,
          sourceSlug,
          // Only a run THIS call created has metadata we know exactly; a resumed (existingRunId) run may carry progress.
          ...(options.existingRunId === undefined ? { runMetadata: options.trigger ? { trigger: options.trigger } : {} } : {}),
        });
      } catch (error) {
        console.error(`[ingestion] ${sourceSlug} afterIngestion hook failed:`, toMessage(error));
      }
    }
  }

  return toResult(sourceSlug, runId, status, counters, errors);
}
