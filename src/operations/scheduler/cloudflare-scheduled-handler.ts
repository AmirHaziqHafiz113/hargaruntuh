/**
 * Cloudflare scheduled-trigger adapter — the thinnest possible integration
 * point for the Cloudflare Cron Trigger.
 *
 * Wired into the deployed Worker via worker/index.ts, whose `scheduled`
 * export calls runScheduledTick() (run-scheduled-tick.ts), which in turn
 * calls handleCloudflareScheduledEvent() below inside `ctx.waitUntil()`. See
 * worker/index.ts for the actual Worker entry and wrangler.jsonc for the
 * `triggers.crons` schedule.
 *
 * No `@cloudflare/workers-types` types are imported here on purpose — that
 * package is not installed, and this module does not need Cloudflare's
 * runtime types to do its job: it takes no parameters from the triggering
 * event at all.
 *
 * Ordering (task's own "deliberate order" instruction): source ingestion
 * work (runDueSources) runs FIRST, then stale website-run recovery
 * (recoverStaleWebsiteRuns — self-healing for a web-crawl import abandoned
 * mid-chunk, see that module's own doc for the production incident this
 * fixes), then queued manual collections (runQueuedManualCollections — the
 * Website "Collect Products" async flow, which also now resumes any run
 * recovery just returned to `queued`), then social publishing execution
 * (processDueSocialPosts) — deals must already be evaluated/activated
 * before there is anything meaningful to publish about on any given tick,
 * and social publishing is explicitly a secondary concern layered on top of
 * the core import pipeline, never the other way around. All four are
 * awaited in sequence (never concurrently — this Worker invocation has one
 * shared execution-time budget), and each is best-effort from this
 * function's own point of view: every pass after runDueSources() is
 * documented to never throw and is still wrapped in its own try/catch here
 * as defense-in-depth, so a failure in any one can never prevent the
 * others' own results from being recorded/returned (task's own "one
 * subsystem failure must not prevent the others from running" requirement)
 * — and the same already held true for runDueSources() itself before this
 * task.
 */

import "server-only";

import { formatSchedulerSummaryLine } from "./log-summary";
import { recoverStaleWebsiteRuns } from "./recover-stale-website-runs";
import { runDueSources } from "./run-due-sources";
import { runQueuedManualCollections } from "./run-queued-manual-collections";
import { recordSchedulerTick } from "@/operations/monitoring/scheduler-tick-recorder";
import { processDueSocialPosts } from "@/social/publishing/outbox-service";

export async function handleCloudflareScheduledEvent(): Promise<void> {
  const result = await runDueSources();

  await recordSchedulerTick(result);

  try {
    const recoveryResult = await recoverStaleWebsiteRuns();

    if (recoveryResult.status === "ok" && recoveryResult.summary.recovered > 0) {
      console.log(
        `Cheapskit stale website run recovery: checked=${recoveryResult.summary.checked} recovered=${recoveryResult.summary.recovered}`
      );
    } else if (recoveryResult.status === "error") {
      console.error("[scheduler] stale website run recovery pass failed to load candidates.");
    }
  } catch (error) {
    console.error("[scheduler] stale website run recovery pass threw unexpectedly:", error);
  }

  try {
    const queuedResult = await runQueuedManualCollections();

    if (queuedResult.status === "ok" && queuedResult.summary.checked > 0) {
      console.log(
        `Cheapskit queued manual collections: checked=${queuedResult.summary.checked} claimed=${queuedResult.summary.claimed} ` +
          `succeeded=${queuedResult.summary.succeeded} failed=${queuedResult.summary.failed} ` +
          `cancelled=${queuedResult.summary.cancelled} errors=${queuedResult.summary.errors}`
      );
    } else if (queuedResult.status === "error") {
      console.error("[scheduler] queued manual collection pass failed to load requests.");
    }
  } catch (error) {
    console.error("[scheduler] queued manual collection pass threw unexpectedly:", error);
  }

  try {
    await processDueSocialPosts();
  } catch (error) {
    console.error("[scheduler] social publishing pass threw unexpectedly:", error);
  }

  if (result.status === "error") {
    console.error("[scheduler] Cheapskit scheduler invocation failed to load candidate sources.");

    return;
  }

  console.log(formatSchedulerSummaryLine(result.summary));
}
