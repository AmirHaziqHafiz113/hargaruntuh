import type { NextConfig } from "next";

/**
 * No `headers()` here. Security headers (X-Content-Type-Options,
 * Referrer-Policy, Permissions-Policy, X-Frame-Options) are applied at the
 * Cloudflare Worker boundary instead — worker/index.ts's fetch(), via
 * applySecurityHeaders() (src/security/headers.ts) — which is the single
 * source of truth for them now.
 *
 * This config's own `headers()` was tried first and removed: verified
 * against this project's actual vinext build that it only ever reached
 * RSC/page responses (node_modules/vinext/dist/server/config-headers.js,
 * called from app-rsc-handler.js/app-rsc-response-finalizer.js) — never
 * Route Handlers (e.g. /go/[listingId]), and never a request Cloudflare's
 * Assets binding serves directly, bypassing the Worker's fetch() (and this
 * whole vinext pipeline) entirely before it even runs — which is exactly
 * why the statically/ISR-rendered homepage ("/") wasn't receiving them.
 * Keeping both would mean two places to update and — worse — a false sense
 * of coverage from the one that silently misses routes. See
 * src/security/headers.ts and wrangler.jsonc's `assets.run_worker_first`
 * for the fix, and the report this shipped under for the full
 * investigation.
 */
const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      // Default is 1MB. Raised to cover the admin-only feed-preview upload
      // (src/operations/imports/feed-preview.ts), whose own MAX_FEED_FILE_BYTES
      // (src/ingestion/feed/limits.ts) is 5MB — headroom is left for
      // multipart/form-data overhead around the raw file bytes.
      bodySizeLimit: "6mb",
    },
  },
};

export default nextConfig;
