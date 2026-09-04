/**
 * Background execution for the Website "Collect Products" manual-request
 * flow.
 *
 * Production issue this fixes: the admin "Collect Products" action used to
 * run the full retailer collection (up to 50 external page fetches)
 * synchronously inside the Server Action, making the admin's browser wait
 * minutes and risking a Cloudflare Worker request timeout. The admin action
 * (src/operations/retailers/collect-runner.ts) now only ever creates a
 * `queued` `import_runs` row (createQueuedImportRun) and returns
 * immediately — it never fetches a single retailer page itself.
 *
 * THIS module is what actually drives that request to completion. It is
 * called from the SAME Cloudflare scheduled-trigger tick that already runs
 * runDueSources() (see cloudflare-scheduled-handler.ts) — no second cron,
 * no new job system. A manual request may wait up to one tick interval
 * (today ~5 minutes) before starting; that is an accepted MVP tradeoff, not
 * a bug.
 *
 * Deliberately mirrors run-due-sources.ts's own claim -> run shape: claim
 * the queued row FIRST (claimQueuedImportRun — an atomic conditional
 * update, the same "database state is the coordinator" pattern claim.ts
 * uses for the recurring schedule), THEN call the exact same
 * runRegisteredSource() every other run path uses, passing the
 * already-claimed run id through (`existingRunId`) so it resumes that row
 * instead of creating a second one. A lost claim (another invocation got
 * there first, or an admin's Recover Stuck Run already resolved it) is not
 * an error — it is silently skipped, exactly like `claim_lost` in
 * run-due-sources.ts, and reuses that exact outcome value.
 *
 * Scoped to `source_type = 'web-crawl'` only, defensively: today only
 * collect-runner.ts ever inserts a `queued` row at all, but this scope is
 * enforced explicitly anyway so `queued` can never silently become a
 * generic job queue for some future, unreviewed source type without a
 * deliberate decision to widen it.
 *
 * This is NOT a second reporting system: outcomes are reported via the
 * exact same `import_runs` row (visible on /admin/imports, the SAME as
 * "Run Now") and the exact same `recordOperationalEvent` calls
 * runRegisteredSource() already makes on failure/misconfiguration.
 *
 * -----------------------------------------------------------------------------
 * Multi-chunk work loop (speed-up over one chunk per tick)
 * -----------------------------------------------------------------------------
 * Production observation: `runRegisteredSource()` processes exactly ONE
 * MAX_WEBSITE_PAGES_PER_CHUNK-sized chunk per call (see its own doc), and
 * this module used to call it exactly once per queued row per invocation —
 * so a full MAX_PRODUCT_PAGES_PER_MONITORING_RUN=50-page collection needed
 * ~10 scheduler ticks (~45–50 minutes at the recommended 5-minute cadence)
 * to finish, even though nothing was actually wrong: every chunk completed
 * safely, there just weren't enough of them per tick.
 *
 * `runQueuedManualCollections()` below now keeps claiming/processing chunks
 * for a row — immediately re-claiming the SAME row for its next chunk when
 * `moreChunksRemain` comes back true — until EITHER cap is hit:
 * MAX_WEBSITE_CHUNKS_PER_TICK (a simple count) or WEBSITE_WORK_BUDGET_MS (an
 * elapsed-time budget, checked before every new chunk — see config.ts for
 * why the time budget is the authoritative one). Once a row's chunk reports
 * `moreChunksRemain: false` (finished, failed, or cancelled), this loop
 * moves on to the NEXT queued row instead — so within one invocation's
 * shared budget, several distinct in-flight collections can each get
 * pushed forward, not just the first one encountered.
 *
 * This is still exactly the same "claim -> run -> queued or terminal"
 * per-chunk unit as before, just repeated in a bounded loop within one
 * function call — no new claim mechanism, no new terminal states, and
 * between any two chunks (including the last chunk before this loop stops
 * for the tick) the row sits at `queued`, never `running`, for exactly the
 * same crash-safety reason the original one-chunk-per-tick design had.
 */

import "server-only";

import { claimQueuedImportRun } from "@/ingestion";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { runRegisteredSource } from "@/operations/imports/run-source";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { MAX_SOURCES_PER_INVOCATION, MAX_WEBSITE_CHUNKS_PER_TICK, WEBSITE_WORK_BUDGET_MS } from "./config";
import { interpretRunResultForScheduler } from "./interpret-run-result";
import {
  createScheduledInvocationBudget,
  MANUAL_COLLECTION_CHUNK_RESERVED_COST,
  type ScheduledInvocationBudget,
} from "./scheduled-invocation-budget";
import type { SchedulerSourceOutcome, SchedulerSourceResult } from "./types";

interface QueuedRequestRow {
  id: string;
  data_source_id: string;
  data_source: { slug: string; name: string; source_type: string } | null;
}

/**
 * Bounded, ordered oldest-first — the same shape as run-due-sources.ts's own
 * candidate query. Every `queued` row is unconditionally work to attempt
 * (unlike the recurring due-check, there is no further eligibility
 * filtering to apply), so a plain `.limit()` is sufficient here; no
 * attempt-cap machinery is needed. The `data_source:data_sources!inner (...)`
 * embed is the EXACT proven syntax src/lib/admin/imports/queries.ts already
 * uses for this same `import_runs -> data_sources` relationship — reused
 * verbatim rather than a second, unproven variant. Still filtered to
 * web-crawl in JS below (not `.eq("data_source.source_type", ...)`), since
 * only collect-runner.ts ever creates a `queued` row today and this scope is
 * defense-in-depth, not load-bearing.
 */
async function loadQueuedRequests(): Promise<QueuedRequestRow[] | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("id, data_source_id, data_source:data_sources!inner ( slug, name, source_type )")
      .eq("status", "queued")
      .order("started_at", { ascending: true })
      .limit(MAX_SOURCES_PER_INVOCATION);

    if (error) {
      console.error("[scheduler] queued manual collection query failed:", error.message);

      return null;
    }

    return (data ?? []) as unknown as QueuedRequestRow[];
  } catch (error) {
    console.error("[scheduler] queued manual collection query threw:", error);

    return null;
  }
}

interface ProcessedChunk {
  result: SchedulerSourceResult;
  /** True only when this row's just-processed chunk was NOT the final one — see RunSourceOutcome.moreChunksRemain's own doc. Always false for claim_lost/run_error, since neither reached a real chunk outcome. */
  moreChunksRemain: boolean;
}

/** One chunk's worth of work for one queued row: claim, run, interpret. Called once per chunk — the work loop in runQueuedManualCollections below calls this repeatedly for the SAME row when `moreChunksRemain` comes back true. */
async function processQueuedRequest(row: QueuedRequestRow): Promise<ProcessedChunk> {
  const base = {
    sourceId: row.data_source_id,
    sourceSlug: row.data_source?.slug ?? "unknown",
    sourceName: row.data_source?.name ?? "unknown",
  };

  const claimed = await claimQueuedImportRun(row.id);

  if (!claimed) {
    return { result: { ...base, outcome: "claim_lost", importRunId: null }, moreChunksRemain: false };
  }

  try {
    const runResult = await runRegisteredSource(row.data_source_id, { existingRunId: row.id });
    const interpreted = interpretRunResultForScheduler(runResult);
    const moreChunksRemain = runResult.status === "ok" && runResult.moreChunksRemain;

    return { result: { ...base, outcome: interpreted.outcome, importRunId: interpreted.importRunId }, moreChunksRemain };
  } catch (error) {
    // runRegisteredSource() is documented to never throw — defensive
    // backstop only, mirroring the same defensive catch in
    // run-due-sources.ts's processCandidate.
    console.error("[scheduler] runRegisteredSource threw unexpectedly (queued manual collection):", error);

    return { result: { ...base, outcome: "run_error", importRunId: null }, moreChunksRemain: false };
  }
}

export interface QueuedManualCollectionsSummary {
  checked: number;
  claimed: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  errors: number;
  results: SchedulerSourceResult[];
}

export type RunQueuedManualCollectionsResult =
  | { status: "ok"; summary: QueuedManualCollectionsSummary }
  | { status: "error" };

function summarize(results: SchedulerSourceResult[]): QueuedManualCollectionsSummary {
  const summary: QueuedManualCollectionsSummary = {
    checked: results.length,
    claimed: 0,
    succeeded: 0,
    failed: 0,
    cancelled: 0,
    errors: 0,
    results,
  };

  const countsClaimed: SchedulerSourceOutcome[] = ["succeeded", "failed", "cancelled", "not_runnable", "run_error", "busy"];

  for (const result of results) {
    if (countsClaimed.includes(result.outcome)) {
      summary.claimed += 1;
    }

    switch (result.outcome) {
      case "succeeded":
        summary.succeeded += 1;
        break;
      case "failed":
        summary.failed += 1;
        break;
      case "cancelled":
        summary.cancelled += 1;
        break;
      case "not_runnable":
      case "run_error":
        summary.errors += 1;
        break;
      default:
        break;
    }
  }

  return summary;
}

/**
 * Sequential by design, matching run-due-sources.ts — this is a background
 * tick, not a latency-sensitive path, and processing one chunk at a time
 * (never concurrently) avoids launching several fetches against external
 * retailer sites simultaneously from one Worker invocation — the multi-chunk
 * work loop below adds MORE chunks per invocation, never more CONCURRENT
 * ones. Never throws: every failure mode (the query, the claim, the run
 * itself) is caught and surfaced as a typed per-request outcome or an
 * overall "error" result.
 *
 * Work loop (see this module's own doc above for the full rationale): for
 * each queued web-crawl row, oldest first, keep processing that SAME row's
 * next chunk for as long as it reports `moreChunksRemain` — then move on to
 * the next row. Both caps are checked BEFORE starting any new chunk, never
 * used to interrupt one already running: `chunksProcessed` (a plain count,
 * MAX_WEBSITE_CHUNKS_PER_TICK) and elapsed wall-clock time since this
 * function started (WEBSITE_WORK_BUDGET_MS — the authoritative one; see
 * config.ts). Hitting either cap stops the ENTIRE loop for this invocation,
 * not just the current row — remaining rows (and remaining chunks of the
 * current row) simply stay `queued` for the next scheduler tick, exactly
 * like today when only one chunk was ever attempted.
 */
export async function runQueuedManualCollections(
  /**
   * Whole-invocation subrequest budget (subrequest-exhaustion hardening,
   * whole-invocation follow-up) — shared with every OTHER scheduled-work
   * subsystem this SAME cron invocation runs; see cloudflare-scheduled-
   * handler.ts's own doc. Defaults to a fresh, unshared instance so every
   * OTHER existing caller/test keeps its current behavior unchanged. This
   * pass's own claim/run/terminal semantics are NEVER changed by it — a
   * chunk simply is not STARTED when the shared budget cannot afford it,
   * leaving the row `queued` for a later tick exactly like hitting
   * MAX_WEBSITE_CHUNKS_PER_TICK/WEBSITE_WORK_BUDGET_MS already does today.
   */
  scheduledBudget: ScheduledInvocationBudget = createScheduledInvocationBudget()
): Promise<RunQueuedManualCollectionsResult> {
  const requests = await loadQueuedRequests();

  if (requests === null) {
    return { status: "error" };
  }

  const webCrawlRequests = requests.filter((row) => row.data_source?.source_type === WEB_CRAWL_SOURCE_TYPE);

  const results: SchedulerSourceResult[] = [];
  const tickStartedAt = Date.now();
  let chunksProcessed = 0;

  rows: for (const request of webCrawlRequests) {
    // Depth-first on one row at a time: immediately re-claim/process the
    // SAME row's next chunk while it still needs one and the shared
    // per-tick budget allows, before ever moving on to the next queued row.
    for (;;) {
      if (
        chunksProcessed >= MAX_WEBSITE_CHUNKS_PER_TICK ||
        Date.now() - tickStartedAt >= WEBSITE_WORK_BUDGET_MS ||
        !scheduledBudget.canReserve(MANUAL_COLLECTION_CHUNK_RESERVED_COST)
      ) {
        break rows;
      }

      scheduledBudget.reserve(MANUAL_COLLECTION_CHUNK_RESERVED_COST);

      const { result, moreChunksRemain } = await processQueuedRequest(request);

      results.push(result);
      chunksProcessed += 1;

      if (!moreChunksRemain) {
        break;
      }
    }
  }

  return { status: "ok", summary: summarize(results) };
}
