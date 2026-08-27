/**
 * Cloudflare scheduled-trigger adapter — the thinnest possible integration
 * point for a future Cloudflare Cron Trigger.
 *
 * NOT YET WIRED INTO A DEPLOYED WORKER. As of this task, this repository has
 * no Cloudflare/OpenNext deployment scaffolding at all: no `wrangler.toml`
 * or `wrangler.jsonc`, no `@opennextjs/cloudflare` (or `@cloudflare/next-on-pages`)
 * dependency in package.json, and no Worker entry file. `next.config.ts` is
 * the default Next.js config, and the only build/run scripts are the stock
 * `next dev` / `next build` / `next start` (see package.json). Choosing
 * between those adapter options (or another one) is a deployment-architecture
 * decision outside this task's scope — the task's own instructions say not
 * to invent a fragile hack, and inventing a `wrangler.toml` with a `crons`
 * trigger that points at a Worker entry point which does not otherwise
 * exist would be exactly that.
 *
 * What this file DOES do: expose the one function such a Worker entry point
 * would need to call. Once this project's Cloudflare deployment adapter is
 * chosen and set up, the generated Worker's `scheduled` export becomes:
 *
 *   export default {
 *     async scheduled(_event, _env, ctx) {
 *       ctx.waitUntil(handleCloudflareScheduledEvent());
 *     },
 *   } satisfies ExportedHandler;
 *
 * No `@cloudflare/workers-types` types are imported here on purpose — that
 * package is not installed, and this module does not need Cloudflare's
 * runtime types to do its job: it takes no parameters from the triggering
 * event at all. All business logic lives in runDueSources()
 * (src/operations/scheduler/run-due-sources.ts); this function only calls
 * it and logs a safe summary, exactly as the task requires of the eventual
 * Cloudflare handler.
 */

import "server-only";

import { formatSchedulerSummaryLine } from "./log-summary";
import { runDueSources } from "./run-due-sources";

export async function handleCloudflareScheduledEvent(): Promise<void> {
  const result = await runDueSources();

  if (result.status === "error") {
    console.error("[scheduler] Cheapskit scheduler invocation failed to load candidate sources.");

    return;
  }

  console.log(formatSchedulerSummaryLine(result.summary));
}
