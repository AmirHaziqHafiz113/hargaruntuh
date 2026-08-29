/**
 * Custom Cloudflare Worker entry — replaces the default
 * "vinext/server/fetch-handler" `main` so a `scheduled()` export can be
 * added alongside normal Next.js request handling. Auto-detected by
 * `vinext init` (see resolveWorkerEntry in vinext's init-cloudflare.js) and
 * manually pointed to from wrangler.jsonc's `main` here.
 *
 * fetch() injects a TRUSTED `x-cheapskit-country` header (derived from
 * Cloudflare's own `request.cf.country`, always available in a Worker
 * regardless of the "add visitor location headers" zone setting) before
 * delegating to vinext's handler — see
 * src/i18n/cloudflare-request.ts#withTrustedCountryHeader for the actual
 * trust-boundary logic (extracted there so it can be unit-tested; this file
 * imports "vinext/server/fetch-handler", a Vite-only virtual module Vitest
 * cannot resolve). Beyond that header injection, normal Next.js request
 * behavior is unchanged — the (possibly modified) Request is handed to
 * handler.fetch() exactly as before, which already wraps it in
 * `runWithExecutionContext()` internally (see app-router-entry.ts).
 *
 * The RESPONSE handler.fetch() produces is wrapped once more —
 * applySecurityHeaders() (src/security/headers.ts) — before being
 * returned, so every response this Worker ever sends (pages, Route
 * Handlers like /go/[listingId], and — once routed here at all, see
 * wrangler.jsonc's `assets.run_worker_first` — static-asset responses too)
 * carries the same security headers, regardless of which internal vinext
 * code path built it. This is now the SINGLE source of truth for these
 * headers: next.config.ts no longer declares its own `headers()` (see
 * src/security/headers.ts's own doc for why that config-based approach
 * left real gaps — it never reached Route Handlers or Cloudflare
 * Assets-served responses at all). applySecurityHeaders() only reads
 * status/headers/body off the Response and constructs a new one — it never
 * awaits or reads the body itself, so this cannot break streaming or
 * buffer a large response in memory.
 *
 * scheduled() only calls runScheduledTick(), which is the tested boundary
 * around the existing Cheapskit scheduler (src/operations/scheduler/). No
 * scheduler business logic lives in this file. Unchanged by this task.
 */
import handler from "vinext/server/fetch-handler";
import type { ExecutionContextLike } from "vinext/shims/request-context";

import { withTrustedCountryHeader, type CloudflareRequestProperties } from "@/i18n/cloudflare-request";
import { runScheduledTick } from "@/operations/scheduler/run-scheduled-tick";
import { applySecurityHeaders } from "@/security/headers";

/** Minimal structural type for the Workers-runtime-only `cf` property Cloudflare attaches to an incoming Request — @cloudflare/workers-types is not installed (same convention already used for ExecutionContextLike). */
type IncomingRequest = Request & { cf?: CloudflareRequestProperties };
type FetchArgs = Parameters<typeof handler.fetch>;

const worker = {
  async fetch(request: IncomingRequest, env: FetchArgs[1], ctx: FetchArgs[2]) {
    const trustedRequest = withTrustedCountryHeader(request, request.cf);
    const response = await handler.fetch(trustedRequest, env, ctx);

    return applySecurityHeaders(response);
  },

  scheduled(_controller: unknown, _env: unknown, ctx: ExecutionContextLike) {
    ctx.waitUntil(runScheduledTick());
  },
};

export default worker;
