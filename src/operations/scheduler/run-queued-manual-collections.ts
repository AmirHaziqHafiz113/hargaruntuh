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
 */

import "server-only";

import { claimQueuedImportRun } from "@/ingestion";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { runRegisteredSource } from "@/operations/imports/run-source";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { MAX_SOURCES_PER_INVOCATION } from "./config";
import { interpretRunResultForScheduler } from "./interpret-run-result";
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

async function processQueuedRequest(row: QueuedRequestRow): Promise<SchedulerSourceResult> {
  const base = {
    sourceId: row.data_source_id,
    sourceSlug: row.data_source?.slug ?? "unknown",
    sourceName: row.data_source?.name ?? "unknown",
  };

  const claimed = await claimQueuedImportRun(row.id);

  if (!claimed) {
    return { ...base, outcome: "claim_lost", importRunId: null };
  }

  try {
    const runResult = await runRegisteredSource(row.data_source_id, { existingRunId: row.id });
    const interpreted = interpretRunResultForScheduler(runResult);

    return { ...base, outcome: interpreted.outcome, importRunId: interpreted.importRunId };
  } catch (error) {
    // runRegisteredSource() is documented to never throw — defensive
    // backstop only, mirroring the same defensive catch in
    // run-due-sources.ts's processCandidate.
    console.error("[scheduler] runRegisteredSource threw unexpectedly (queued manual collection):", error);

    return { ...base, outcome: "run_error", importRunId: null };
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
 * tick, not a latency-sensitive path, and processing one slow web-crawl
 * collection at a time avoids launching several against external retailer
 * sites simultaneously from one Worker invocation. Never throws: every
 * failure mode (the query, the claim, the run itself) is caught and
 * surfaced as a typed per-request outcome or an overall "error" result.
 */
export async function runQueuedManualCollections(): Promise<RunQueuedManualCollectionsResult> {
  const requests = await loadQueuedRequests();

  if (requests === null) {
    return { status: "error" };
  }

  const webCrawlRequests = requests.filter((row) => row.data_source?.source_type === WEB_CRAWL_SOURCE_TYPE);

  const results: SchedulerSourceResult[] = [];

  for (const request of webCrawlRequests) {
    results.push(await processQueuedRequest(request));
  }

  return { status: "ok", summary: summarize(results) };
}
