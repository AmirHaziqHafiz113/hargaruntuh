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
 * work (runDueSources) runs FIRST, then social publishing execution
 * (processDueSocialPosts) — deals must already be evaluated/activated
 * before there is anything meaningful to publish about on any given tick,
 * and social publishing is explicitly a secondary concern layered on top
 * of the core import pipeline, never the other way around. Both are
 * awaited in sequence (never concurrently — this Worker invocation has one
 * shared execution-time budget), and BOTH are best-effort from this
 * function's own point of view: processDueSocialPosts() is documented to
 * never throw (src/social/publishing/outbox-service.ts) and is still
 * wrapped in its own try/catch here as defense-in-depth, so a social
 * publishing failure can never prevent source ingestion's own result from
 * being recorded/returned (task's own "one subsystem failure must not
 * prevent the others from running" requirement) — and the reverse already
 * held true before this task (runDueSources() itself never throws either).
 */

import "server-only";

import { formatSchedulerSummaryLine } from "./log-summary";
import { runDueSources } from "./run-due-sources";
import { recordSchedulerTick } from "@/operations/monitoring/scheduler-tick-recorder";
import { processDueSocialPosts } from "@/social/publishing/outbox-service";

export async function handleCloudflareScheduledEvent(): Promise<void> {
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
