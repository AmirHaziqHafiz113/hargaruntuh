/**
 * Cloudflare scheduled-trigger adapter — the thinnest possible integration
 * point for the Cloudflare Cron Trigger.
 *
 * Wired into the deployed Worker via worker/index.ts, whose `scheduled`
 * export calls runScheduledTick() (run-scheduled-tick.ts), which in turn
 * calls handleCloudflareScheduledEvent() below inside `ctx.waitUntil()`. See
 * worker/index.ts for the actual Worker entry and wrangler.jsonc for the
 * `triggers.crons` schedule (every minute — see that file's own comment
 * for why, and src/operations/scheduler/config.ts's
 * RECOMMENDED_SCHEDULER_TRIGGER_MINUTES for the "waking often ≠ every
 * source runs often" reminder).
 *
 * No `@cloudflare/workers-types` types are imported here on purpose — that
 * package is not installed, and this module does not need Cloudflare's
 * runtime types to do its job: it takes no parameters from the triggering
 * event at all.
 *
 * -----------------------------------------------------------------------------
 * Ordering — reprioritized to wire in the continuous deal watcher
 * -----------------------------------------------------------------------------
 * recover stale jobs (recoverStaleWebsiteRuns) -> process queued/manual
 * work (runQueuedManualCollections) -> run due deal-watch pages
 * (runDueDealWatchPages) -> due website deal candidate verification
 * (runDueWebsiteDealVerifications, Step 1 Part 31) -> existing recurring
 * scheduled-source processing (runDueSources) -> social publishing
 * execution (processDueSocialPosts).
 *
 * runDueWebsiteDealVerifications() runs immediately after the watcher pass
 * that creates candidates, and before runDueSources()/social — a candidate
 * must independently re-verify (and, when it qualifies, be judged) before
 * there is anything for the social pipeline to publish. Its own per-tick
 * work is small and bounded (MAX_WEBSITE_DEAL_VERIFICATIONS_PER_TICK /
 * WEBSITE_DEAL_VERIFICATION_WORK_BUDGET_MS, config.ts), so it never
 * meaningfully delays the rest of the same invocation.
 *
 * runDueSources() — previously first — now runs AFTER the watcher pass:
 * the watcher's own per-tick work is deliberately tiny and bounded
 * (MAX_WATCH_PAGES_PER_TICK / WATCHER_WORK_BUDGET_MS, config.ts) and this
 * tick now fires every minute, so giving it a consistent, early share of
 * every single invocation's time is what actually lets its 60-second
 * check interval be met in practice; runDueSources' own recurring-source
 * scan (bounded by MAX_SOURCES_PER_INVOCATION) still runs every tick
 * exactly as before, just later in the same invocation. Recovery and
 * queued/manual work stay first, unchanged, since both can unblock a
 * stuck run that the later passes might otherwise skip. Social publishing
 * stays last, unchanged: deals must already be evaluated/activated before
 * there is anything meaningful to publish about.
 *
 * All five passes are awaited in sequence (never concurrently — this
 * Worker invocation has one shared execution-time budget), and each is
 * best-effort from this function's own point of view: every pass is
 * documented to never throw and is still wrapped in its own try/catch here
 * as defense-in-depth, so a failure in any one can never prevent the
 * others' own results from being recorded/returned ("one subsystem
 * failure must not prevent the others from running").
 *
 * -----------------------------------------------------------------------------
 * Website (web-crawl) retailers: exactly ONE automatic acquisition path
 * -----------------------------------------------------------------------------
 * runDueDealWatchPages() + runDueWebsiteDealVerifications() ARE that one
 * automatic path for `source_type = 'web-crawl'` sources — driven entirely
 * by `discovered_pages` rows a prior scanRetailerForDeals (AI Retailer
 * Scout) run already registered as `page_type = 'sale'`. runDueSources(),
 * below, deliberately EXCLUDES every web-crawl source from its own
 * recurring catalogue-collector pass (see that module's own doc) — the old
 * catalogue-wide collector it still drives for every other source type
 * remains reachable for a website retailer ONLY through an explicit admin
 * action (Advanced -> Manual Collect Products -> runQueuedManualCollections(),
 * already awaited above), never automatically and never through this
 * function's own runDueSources() call.
 */

import "server-only";

import { runDueDealWatchPages } from "./run-due-deal-watch-pages";
import { runDueWebsiteDealVerifications } from "./run-due-website-deal-verifications";
import { formatDealWatchTickSummaryLine } from "./deal-watch-log-summary";
import { formatWebsiteDealVerificationTickSummaryLine } from "./website-deal-verification-log-summary";
import { formatSchedulerSummaryLine } from "./log-summary";
import { recoverStaleWebsiteRuns } from "./recover-stale-website-runs";
import { runDueSources } from "./run-due-sources";
import { runQueuedManualCollections } from "./run-queued-manual-collections";
import { recordSchedulerTick } from "@/operations/monitoring/scheduler-tick-recorder";
import { processDueSocialPosts } from "@/social/publishing/outbox-service";

export async function handleCloudflareScheduledEvent(): Promise<void> {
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
    const watchResult = await runDueDealWatchPages();

    if (watchResult.status === "ok" && watchResult.summary.checked > 0) {
      console.log(formatDealWatchTickSummaryLine(watchResult.summary));
    } else if (watchResult.status === "error") {
      console.error("[scheduler] deal watcher pass failed to load due watch targets.");
    }
  } catch (error) {
    console.error("[scheduler] deal watcher pass threw unexpectedly:", error);
  }

  try {
    const verificationResult = await runDueWebsiteDealVerifications();

    if (verificationResult.status === "ok" && verificationResult.summary.checked > 0) {
      console.log(formatWebsiteDealVerificationTickSummaryLine(verificationResult.summary));
    }
  } catch (error) {
    console.error("[scheduler] website deal verification pass threw unexpectedly:", error);
  }

  const result = await runDueSources();

  await recordSchedulerTick(result);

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
