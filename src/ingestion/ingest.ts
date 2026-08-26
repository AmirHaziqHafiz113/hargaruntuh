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
 * Server-only: reaches the database through repository.ts, which uses the
 * service-role client.
 */

import "server-only";

import {
  createImportRun,
  findDataSource,
  finishImportRun,
  insertPriceHistory,
  loadCategoryIds,
  loadMarketplaceIds,
  markDataSourceSuccess,
  persistListing,
  recordImportError,
  resolveMerchantId,
} from "./repository";
import {
  type ImportRunCounters,
  type ImportRunStatus,
  type IngestionAdapter,
  type IngestionErrorCode,
  type IngestionIssue,
  type IngestionResult,
  type NormalizedListing,
  type ValidatedListing,
  type ValidationIssue,
} from "./types";
import { validateListing } from "./validation";

/** Diagnostic snapshots are capped so `import_errors` stays small and readable. */
const MAX_TEXT_LENGTH = 200;
const MAX_RAW_KEYS = 20;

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
  // null rather than losing an otherwise valid listing.
  const categoryId =
    listing.categorySlug === undefined
      ? null
      : context.categoryIds.get(listing.categorySlug) ?? null;

  try {
    const merchantId = await resolveMerchant(context, marketplaceId, listing);

    const result = await persistListing(listing, {
      marketplaceId,
      merchantId,
      categoryId,
    });

    // A new listing always gets an opening observation; an existing one only
    // when the price actually moved, so re-running an unchanged import adds
    // no duplicate history.
    if (result.priceChanged) {
      await insertPriceHistory(
        result.listingId,
        listing.currentPrice,
        listing.originalPrice
      );
    }

    context.counters.itemsProcessed += 1;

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

/**
 * Runs one ingestion pass for an adapter.
 *
 * Never throws: every outcome, including a catastrophic one, comes back as a
 * typed `IngestionResult`. The result contains no secrets and no raw payloads.
 *
 * Note that `status` describes whether the ENGINE completed, not whether the
 * data was clean. A run where every item was rejected still reports
 * `succeeded`, with the detail in `rejected` and `errors`.
 */
export async function runIngestion(
  adapter: IngestionAdapter
): Promise<IngestionResult> {
  const sourceSlug = adapter.sourceSlug;
  const counters = emptyCounters();
  const errors: IngestionIssue[] = [];

  // ---------------------------------------------------------------------------
  // Resolve the source. Without one there is no run to attach anything to.
  // ---------------------------------------------------------------------------
  let source: Awaited<ReturnType<typeof findDataSource>>;

  try {
    source = await findDataSource(sourceSlug);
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

  try {
    runId = await createImportRun(dataSource.id);
  } catch (error) {
    errors.push({
      index: null,
      externalReference: sourceSlug,
      code: "run_failed",
      message: toMessage(error),
    });

    return toResult(sourceSlug, null, "failed", counters, errors);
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
      await finishImportRun(runId, "cancelled", counters);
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

  try {
    const [marketplaceIds, categoryIds] = await Promise.all([
      loadMarketplaceIds(),
      loadCategoryIds(),
    ]);

    phase = "load_failed";

    const rawItems = await adapter.load();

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
    };

    // Sequential on purpose: concurrent items would race each other on the
    // shared merchant/product lookups for no meaningful gain at MVP volumes.
    for (let index = 0; index < rawItems.length; index += 1) {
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
    try {
      await finishImportRun(runId, status, counters);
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

  if (status === "succeeded") {
    try {
      await markDataSourceSuccess(dataSource.id);
    } catch {
      // Non-fatal: the ingestion itself already completed.
    }
  }

  return toResult(sourceSlug, runId, status, counters, errors);
}
