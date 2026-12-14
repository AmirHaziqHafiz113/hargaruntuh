/**
 * Reusable source-run orchestration.
 *
 * The one entry point for actually executing an approved source:
 *
 *   load source -> require active -> resolve adapter (static registry BY
 *   SLUG, or — for a `web-crawl` source with no static entry — dynamic
 *   resolution, see src/ingestion/dynamic-registry.ts) -> friendly overlap
 *   pre-check -> runIngestion() -> (if succeeded AND deal evaluation is
 *   allowed for this source) evaluateDeals() -> typed result
 *
 * Deliberately does NOT import requireAdmin(), React, formData, or
 * redirect() — it is callable today from an admin Server Action
 * (src/lib/admin/imports/actions.ts, src/lib/admin/retailers/collect-actions.ts)
 * and, unmodified, from a future Cloudflare scheduled job (already true
 * today via src/operations/scheduler/run-due-sources.ts). The caller owns
 * authentication and presentation; this module owns execution only.
 *
 * `dealEvaluationAllowed` (from the resolved adapter) decides whether
 * `evaluateDeals()` runs at all after this import. As of Phase 5, a
 * dynamically-resolved web-crawl adapter reports this `true` — the same as
 * every statically registered source (Shopee, fixture) — so a successful
 * website collection now feeds the deal engine too. This flag is NOT what
 * keeps a qualifying website price drop from auto-activating, though: that
 * is a separate, per-listing decision evaluateDeals() itself makes (see
 * src/deals/source-policy.ts), because one evaluation pass walks every
 * active listing across every source, not just the one that just imported.
 *
 * Server-only: touches `supabaseAdmin`, the ingestion engine, and the deal
 * evaluator, all of which are themselves server-only.
 *
 * `options.existingRunId` (RunRegisteredSourceOptions) is the one addition
 * for the Website "Collect Products" manual-collection flow: a background
 * scheduler tick (src/operations/scheduler/run-queued-manual-collections.ts)
 * that already claimed a `queued` import_runs row passes its id through
 * here so the resumed run reuses that exact row rather than creating a
 * second one — every other caller omits it and gets identical behavior to
 * before.
 */

import "server-only";

import { evaluateDeals } from "@/deals";
import {
  finishImportRun,
  loadImportRunProgress,
  markImportRunResumable,
  recordFinalWebsiteCollectionProgress,
  runIngestion,
} from "@/ingestion";
import type { ImportRunTrigger } from "@/ingestion/types";
import type { WebCrawlChunkRequest } from "@/ingestion/adapters/web-crawl/adapter";
import { MAX_PRODUCT_PAGES_PER_MONITORING_RUN, MAX_WEBSITE_PAGES_PER_CHUNK } from "@/ingestion/adapters/web-crawl/configuration";
import { resolveAdapterForSource } from "@/ingestion/dynamic-registry";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { recordOperationalEvent } from "@/operations/monitoring/record-event";

import { interpretDealEvaluationResult, shouldEvaluateDealsAfterImport } from "./evaluation-policy";
import { isOverlapConflict } from "./overlap";
import type { RunSourceResult } from "./types";

interface SourceRow {
  id: string;
  slug: string;
  name: string;
  is_active: boolean;
  source_type: string;
  configuration: unknown;
  marketplace_id: string | null;
}

async function loadSourceById(sourceId: string): Promise<SourceRow | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, slug, name, is_active, source_type, configuration, marketplace_id")
      .eq("id", sourceId)
      .maybeSingle();

    if (error) {
      console.error("[run-source] source lookup failed:", error.message);

      return null;
    }

    return (data as SourceRow | null) ?? null;
  } catch (error) {
    console.error("[run-source] source lookup threw:", error);

    return null;
  }
}

/** Maps dynamic-registry.ts's slightly wider failure vocabulary onto RunSourceResult's own reason type — the two new web-crawl-only reasons ("invalid_configuration", "no_products_discovered", "marketplace_missing") are surfaced through the existing "source_not_configured" bucket, which already means "this source cannot run right now for a configuration reason" to every caller of this function. */
function toRejectionReason(
  reason: "not_registered" | "development_only" | "not_configured" | "invalid_configuration" | "no_products_discovered" | "marketplace_missing"
): "source_not_registered" | "source_environment_blocked" | "source_not_configured" {
  switch (reason) {
    case "not_registered":
      return "source_not_registered";
    case "development_only":
      return "source_environment_blocked";
    case "not_configured":
    case "invalid_configuration":
    case "no_products_discovered":
    case "marketplace_missing":
    default:
      return "source_not_configured";
  }
}

/**
 * The friendly, UX-only pre-check — catches the overwhelming majority of
 * overlaps before ever calling `runIngestion()`. It is NOT the concurrency
 * guarantee: two concurrent requests can both pass this check before either
 * inserts. The partial unique index from migration 0007 is the actual
 * guarantee — see isOverlapConflict, which handles that rare race.
 *
 * Exported for reuse by the Website "Collect Products" manual-request flow
 * (src/operations/retailers/collect-runner.ts), which needs the exact same
 * DB-state check — never an in-memory flag — before queueing a new request,
 * so a second click while one is already queued/running is rejected up
 * front rather than launching an overlapping collection.
 */
export async function findInFlightRunId(dataSourceId: string): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("id")
      .eq("data_source_id", dataSourceId)
      .in("status", ["queued", "running"])
      .limit(1)
      .maybeSingle();

    if (error) {
      console.error("[run-source] in-flight check failed:", error.message);

      return null;
    }

    return (data as { id: string } | null)?.id ?? null;
  } catch (error) {
    console.error("[run-source] in-flight check threw:", error);

    return null;
  }
}

export interface RunRegisteredSourceOptions {
  /**
   * Set only by the Website "Collect Products" manual-collection background
   * flow (src/operations/scheduler/run-queued-manual-collections.ts): an
   * `import_runs` row already exists and was just atomically claimed as
   * `running` (claimQueuedImportRun). When set, the in-flight pre-check
   * below is skipped — that claimed row IS the in-flight row it would
   * otherwise find — and the id is passed straight through to
   * `runIngestion()`, which uses it instead of creating a new row.
   */
  existingRunId?: string;
  /** Set by the scheduler only. Recorded at `import_runs.metadata.trigger` so scheduled runs are visible next to manual ones. */
  trigger?: ImportRunTrigger;
  /**
   * Set only by the scheduler's dedicated-source path, which has JUST read the source's queued/running rows
   * (src/operations/scheduler/recover-stale-dedicated-run.ts) and found none in flight — the friendly pre-check
   * would repeat that exact read. It is UX-only by design: migration 0007's unique index (via isOverlapConflict
   * below) remains the real guarantee, so skipping it cannot allow a second concurrent run.
   */
  skipInFlightPrecheck?: boolean;
  /** The scheduler passes the data_sources row it JUST selected (with configuration/marketplace) so the run does not re-read it. */
  knownSource?: { id: string; slug: string; name: string; is_active: boolean; source_type: string; configuration: unknown; marketplace_id: string | null };
}

const ZERO_COUNTERS = {
  itemsReceived: 0,
  itemsProcessed: 0,
  itemsCreated: 0,
  itemsUpdated: 0,
  itemsRejected: 0,
  errorCount: 0,
};

/**
 * Only relevant when resuming an already-claimed run via
 * `options.existingRunId`: every rejection below this point, if left alone,
 * would abandon that row mid-flight (queued -> running, then never
 * finalized) until the existing 30-minute Recover Stuck Run path eventually
 * catches it. Finalizing it here immediately is a small, cheap safety net —
 * not a new mechanism, just the same finishImportRun() every other run path
 * already goes through.
 */
async function finalizeAbandonedResumedRun(runId: string, status: "failed" | "cancelled"): Promise<void> {
  try {
    await finishImportRun(runId, status, ZERO_COUNTERS);
  } catch (error) {
    console.error("[run-source] failed to finalize an abandoned resumed run:", error);
  }
}

export async function runRegisteredSource(
  sourceId: string,
  options: RunRegisteredSourceOptions = {}
): Promise<RunSourceResult> {
  const source = options.knownSource && options.knownSource.id === sourceId ? options.knownSource : await loadSourceById(sourceId);

  if (!source) {
    if (options.existingRunId !== undefined) {
      await finalizeAbandonedResumedRun(options.existingRunId, "cancelled");
    }

    return { status: "error", reason: "source_not_found", inFlightRunId: null };
  }

  if (!source.is_active) {
    if (options.existingRunId !== undefined) {
      await finalizeAbandonedResumedRun(options.existingRunId, "cancelled");
    }

    return { status: "error", reason: "source_inactive", inFlightRunId: null };
  }

  const resolution = await resolveAdapterForSource({
    id: source.id,
    slug: source.slug,
    sourceType: source.source_type,
    configuration: source.configuration,
    marketplaceId: source.marketplace_id,
  });

  if (!resolution.ok) {
    const reason = toRejectionReason(resolution.reason);

    if (reason === "source_not_configured") {
      // Cooldown-deduped (dedup-policy.ts) — an unconfigured source stays
      // unconfigured across every 5-minute tick until fixed, so this never
      // floods the log the way an un-deduped insert here would.
      await recordOperationalEvent({
        eventType: "source_not_configured",
        sourceId: source.id,
        summary: `Source "${source.name}" is active but not yet configured to run.`,
      });
    }

    if (options.existingRunId !== undefined) {
      await finalizeAbandonedResumedRun(options.existingRunId, "failed");
    }

    return { status: "error", reason, inFlightRunId: null };
  }

  if (options.existingRunId === undefined && !options.skipInFlightPrecheck) {
    const preCheckInFlightId = await findInFlightRunId(source.id);

    if (preCheckInFlightId !== null) {
      return { status: "error", reason: "source_busy", inFlightRunId: preCheckInFlightId };
    }
  }

  // Only the dynamic web-crawl path ever reports `chunked: true` — see
  // resolveAdapterForSource's own doc. Building this BEFORE calling
  // runIngestion() gives load() (createWebCrawlAdapter, adapter.ts) a
  // mutable `progress` sink to write into; read back below, once
  // runIngestion() has resolved, to decide whether this run needs another
  // chunk. `cursor` resumes from wherever the LAST chunk of this exact run
  // left off (read from `import_runs.metadata`) — 0 for a brand-new run.
  let chunkRequest: WebCrawlChunkRequest | undefined;

  if (resolution.chunked) {
    const priorProgress = options.existingRunId !== undefined ? await loadImportRunProgress(options.existingRunId) : null;

    chunkRequest = {
      cursor: priorProgress?.cursor ?? 0,
      chunkSize: MAX_WEBSITE_PAGES_PER_CHUNK,
      progress: { pagesExamined: 0, totalEligiblePages: 0 },
    };
  }

  let ingestionResult;

  try {
    ingestionResult = await runIngestion(resolution.createAdapter(chunkRequest), {
      existingRunId: options.existingRunId,
      trigger: options.trigger,
      knownDataSource: { id: source.id, slug: source.slug, isActive: source.is_active },
    });
  } catch (error) {
    // runIngestion() is documented to never throw — every outcome comes
    // back as a typed IngestionResult. This is a defensive backstop only,
    // not a path this project's ingestion engine is expected to take.
    console.error("[run-source] runIngestion threw unexpectedly:", error);

    if (options.existingRunId !== undefined) {
      await finalizeAbandonedResumedRun(options.existingRunId, "failed");
    }

    return { status: "error", reason: "internal_error", inFlightRunId: null };
  }

  if (isOverlapConflict(ingestionResult)) {
    const inFlightRunId = await findInFlightRunId(source.id);

    return { status: "error", reason: "source_busy", inFlightRunId };
  }

  if (ingestionResult.status === "failed") {
    // once_per_run-deduped by import_run_id — a retry creates a new run
    // (new id), so this can never suppress a genuinely new failure.
    await recordOperationalEvent({
      eventType: "source_import_failed",
      sourceId: source.id,
      importRunId: ingestionResult.runId,
      summary: `Import failed for "${source.name}".`,
      metadata: {
        received: ingestionResult.received,
        processed: ingestionResult.processed,
        errorCount: ingestionResult.errorCount,
      },
    });
  }

  // Resumable chunked website collection — production incident fix: a
  // web-crawl run that has not yet examined its full planned batch is left
  // `queued` (never `running`) between chunks, so no single call to THIS
  // function can ever be on the hook for more than one chunk's worth of
  // work. Whether one Worker invocation makes MULTIPLE such calls back to
  // back is a decision made entirely by the caller (see
  // src/operations/scheduler/run-queued-manual-collections.ts's work loop,
  // which reads `moreChunksRemain` below) — this function itself always
  // processes exactly one chunk per call, unchanged. `runIngestion()`
  // itself has no concept of chunking — it always finalizes to a terminal
  // status for the chunk it was just given; this either leaves that
  // terminal write alone (final chunk, or nothing left to examine) or
  // overwrites it back to `queued` with the advanced cursor (more chunks
  // remain). Deal evaluation deliberately checks `isFinalChunk` below, NOT
  // `ingestionResult.status` alone — every non-final chunk also reports
  // `succeeded` from runIngestion()'s own perspective, and evaluating the
  // whole catalog after each of (say) ten 5-page chunks would be wasteful,
  // unnecessary full-catalog work (task item 10).
  let isFinalChunk = true;

  if (chunkRequest && ingestionResult.status === "succeeded" && ingestionResult.runId !== null) {
    const { pagesExamined, totalEligiblePages } = chunkRequest.progress;
    const newCursor = chunkRequest.cursor + pagesExamined;
    const cappedTotal = Math.min(totalEligiblePages, MAX_PRODUCT_PAGES_PER_MONITORING_RUN);

    isFinalChunk = pagesExamined === 0 || newCursor >= cappedTotal;

    if (!isFinalChunk) {
      const resumed = await markImportRunResumable(ingestionResult.runId, { cursor: newCursor, total: cappedTotal });

      if (!resumed) {
        console.warn(
          `[run-source] failed to mark run ${ingestionResult.runId} resumable — it may be visible as succeeded prematurely; the next stale-run pass will not treat it as stuck since it is already terminal.`
        );
      }
    } else {
      // Cosmetic-only: refreshes the final cursor/total for admin display
      // accuracy without touching the row's already-correct terminal status.
      await recordFinalWebsiteCollectionProgress(ingestionResult.runId, { cursor: newCursor, total: cappedTotal });
    }
  }

  const dealEvaluation = isFinalChunk && resolution.dealEvaluationAllowed && shouldEvaluateDealsAfterImport(ingestionResult.status)
    ? await (async () => {
        try {
          return interpretDealEvaluationResult(await evaluateDeals());
        } catch (error) {
          console.error("[run-source] evaluateDeals threw unexpectedly:", error);

          return { status: "failed" as const };
        }
      })()
    : ({ status: "skipped" } as const);

  if (dealEvaluation.status === "failed") {
    await recordOperationalEvent({
      eventType: "deal_evaluation_failed",
      sourceId: source.id,
      importRunId: ingestionResult.runId,
      summary: `Deal evaluation failed after a successful import for "${source.name}".`,
    });
  }

  return {
    status: "ok",
    sourceId: source.id,
    sourceSlug: source.slug,
    sourceName: source.name,
    importRunId: ingestionResult.runId,
    importStatus: ingestionResult.status,
    received: ingestionResult.received,
    processed: ingestionResult.processed,
    created: ingestionResult.created,
    updated: ingestionResult.updated,
    rejected: ingestionResult.rejected,
    errorCount: ingestionResult.errorCount,
    dealEvaluation,
    moreChunksRemain: !isFinalChunk,
  };
}
