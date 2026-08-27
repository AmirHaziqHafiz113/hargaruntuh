/**
 * Custom Cloudflare Worker entry — replaces the default
 * "vinext/server/fetch-handler" `main` so a `scheduled()` export can be
 * added alongside normal Next.js request handling. Auto-detected by
 * `vinext init` (see resolveWorkerEntry in vinext's init-cloudflare.js) and
 * manually pointed to from wrangler.jsonc's `main` here.
 *
 * fetch() delegates directly to vinext's own handler — normal Next.js
 * request behavior is unchanged. It already wraps the request in
 * `runWithExecutionContext()` internally (see app-router-entry.ts), so no
 * additional wrapping belongs here.
 *
 * scheduled() only calls runScheduledTick(), which is the tested boundary
 * around the existing Cheapskit scheduler (src/operations/scheduler/). No
 * scheduler business logic lives in this file.
 */
import handler from "vinext/server/fetch-handler";
import type { ExecutionContextLike } from "vinext/shims/request-context";

import { runScheduledTick } from "@/operations/scheduler/run-scheduled-tick";

const worker = {
  fetch(...args: Parameters<typeof handler.fetch>) {
    return handler.fetch(...args);
  },

  scheduled(_controller: unknown, _env: unknown, ctx: ExecutionContextLike) {
    ctx.waitUntil(runScheduledTick());
  },
};

export default worker;
