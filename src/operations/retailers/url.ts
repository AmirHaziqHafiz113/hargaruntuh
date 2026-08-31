/**
 * Re-exports Phase 1's root-URL validator from its shared home
 * (src/lib/net/url-safety.ts) — the implementation moved there in Phase 2
 * so Phase 2's discovery module (src/ingestion/adapters/web-crawl/discovery/url.ts)
 * could reuse it without src/ingestion reaching backward into
 * src/operations (this codebase's established dependency direction is
 * operations -> ingestion, never the reverse). This file's own public
 * surface — what onboard.ts and this module's tests import — is unchanged.
 */

export { normalizeRootUrl, type NormalizedRootUrl, type NormalizeRootUrlResult } from "@/lib/net/url-safety";
