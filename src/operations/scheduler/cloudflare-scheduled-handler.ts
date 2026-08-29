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
 * event at all. All business logic lives in runDueSources()
 * (src/operations/scheduler/run-due-sources.ts); this function only calls
 * it, logs a safe summary, and records operational health (best-effort —
 * recordSchedulerTick can never throw, so it can never change this
 * function's own outcome; see src/operations/monitoring/scheduler-tick-recorder.ts).
 */

import "server-only";

import { formatSchedulerSummaryLine } from "./log-summary";
import { runDueSources } from "./run-due-sources";
import { recordSchedulerTick } from "@/operations/monitoring/scheduler-tick-recorder";

export async function handleCloudflareScheduledEvent(): Promise<void> {
  const result = await runDueSources();

  await recordSchedulerTick(result);

  if (result.status === "error") {
    console.error("[scheduler] Cheapskit scheduler invocation failed to load candidate sources.");

    return;
  }

  console.log(formatSchedulerSummaryLine(result.summary));
}
