/**
 * Shared contracts for retailer onboarding (src/operations/retailers/onboard.ts).
 * Pure types only — no database, no network.
 */

/** The `data_sources.source_type` convention for a Promo Discovery retailer website source (see onboard.ts's module doc). Kept here, not in onboard.ts, so admin read paths (e.g. src/lib/admin/imports/sources.ts) can reference it without pulling in server-only database access. */
export const WEB_CRAWL_SOURCE_TYPE = "web-crawl";

/** Phase 1's minimal, versioned shape for `data_sources.configuration` on a `web-crawl` source. Later phases add fields; existing rows are never rewritten just to add them — a phase-2 reader must tolerate a row that only has these three fields. */
export interface WebCrawlSourceConfigurationV1 {
  version: 1;
  rootUrl: string;
  hostname: string;
}

export type OnboardRetailerResult =
  | { status: "created"; marketplaceId: string; dataSourceId: string; dataSourceName: string }
  /** Idempotent outcome: the normalized retailer (by hostname identity) is already onboarded. Not an error. */
  | { status: "already_exists"; dataSourceName: string | null }
  /** Bad input — safe to show verbatim to an admin. */
  | { status: "invalid"; reason: string }
  /** The derived slug collides with an unrelated existing marketplace (different hostname). Never silently reused or overwritten. */
  | { status: "conflict"; reason: string }
  | { status: "error" };

/**
 * Validates `data_sources.configuration` (raw jsonb) as a
 * WebCrawlSourceConfigurationV1 — the one boundary every reader of a
 * web-crawl source's configuration goes through (discovery-runner.ts,
 * discovery-queries.ts), rather than each trusting the stored shape blindly.
 * `version` must be exactly 1 today; a future version bump is a deliberate
 * reader change, not a silent fallthrough.
 */
export function parseWebCrawlConfiguration(raw: unknown): WebCrawlSourceConfigurationV1 | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }

  const candidate = raw as { version?: unknown; rootUrl?: unknown; hostname?: unknown };

  if (
    candidate.version !== 1 ||
    typeof candidate.rootUrl !== "string" ||
    candidate.rootUrl.trim().length === 0 ||
    typeof candidate.hostname !== "string" ||
    candidate.hostname.trim().length === 0
  ) {
    return null;
  }

  return { version: 1, rootUrl: candidate.rootUrl, hostname: candidate.hostname };
}
