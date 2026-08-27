/**
 * The Cloudflare Worker scheduled-trigger boundary — the one function the
 * custom Worker entry (worker/index.ts) hands to `ctx.waitUntil()`.
 *
 * handleCloudflareScheduledEvent() is documented to never throw (every
 * failure mode inside runDueSources() is caught internally and surfaced as a
 * logged status — see run-due-sources.ts) — this try/catch is a defensive
 * backstop only, mirroring the same style already used in
 * run-due-sources.ts's own defensive catches. If handleCloudflareScheduledEvent()
 * ever did throw unexpectedly, rethrowing here (rather than swallowing it)
 * means the promise passed to ctx.waitUntil() rejects, which is what lets
 * Cloudflare record that cron trigger execution as failed. The log line
 * itself stays safe: a fixed message plus Error#message only, never the raw
 * error object or anything from the environment/secrets.
 *
 * Split out from cloudflare-scheduled-handler.ts (rather than inlined in
 * worker/index.ts) so this boundary can be unit-tested directly — the Worker
 * entry file imports vinext's Cloudflare virtual module graph, which only
 * resolves inside a Vite/workerd build, not under plain Vitest.
 */

import "server-only";

import { handleCloudflareScheduledEvent } from "./cloudflare-scheduled-handler";

export async function runScheduledTick(): Promise<void> {
  try {
    await handleCloudflareScheduledEvent();
  } catch (error) {
    console.error(
      "[scheduler] Cheapskit scheduled trigger failed unexpectedly:",
      error instanceof Error ? error.message : String(error)
    );

    throw error;
  }
}
