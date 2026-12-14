/**
 * View models for /admin/imports and /admin/sources. Pure types only — no
 * database, no network. Reuses `ImportRunStatus` from the ingestion
 * engine's own type module (src/ingestion/types.ts, documented there as
 * safe to import anywhere) and `MetricValue` from the overview dashboard's
 * type module, rather than redeclaring either.
 */

import type { ImportRunStatus } from "@/ingestion/types";
import type { ApifyShopeeVerificationReport } from "@/shopee/apify-verification-report";
import type { MetricValue } from "@/lib/admin/types";
import type { RetailerDiscoveryMode } from "@/watcher/retailer-discovery-mode";

// -----------------------------------------------------------------------------
// Import runs
// -----------------------------------------------------------------------------

export const ADMIN_IMPORT_STATUS_FILTERS = [
  "all",
  "queued",
  "running",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type AdminImportStatusFilter = (typeof ADMIN_IMPORT_STATUS_FILTERS)[number];

export const ADMIN_IMPORT_PERIOD_FILTERS = ["all", "24h", "7d", "30d"] as const;
export type AdminImportPeriodFilter = (typeof ADMIN_IMPORT_PERIOD_FILTERS)[number];

export const ADMIN_IMPORT_SORT_MODES = [
  "newest",
  "oldest",
  "most-rejected",
  "most-errors",
  "longest",
] as const;
export type AdminImportSort = (typeof ADMIN_IMPORT_SORT_MODES)[number];
export const DEFAULT_ADMIN_IMPORT_SORT: AdminImportSort = "newest";

/**
 * Default `?pageSize=`. Changed from this page's previous fixed 50 to 25 —
 * matching /admin/deals, /admin/products, and /admin/listings — as part of
 * the deliberate page-size CONSISTENCY pass this shipped under; 50 and 100
 * both remain one selector click away. Lives here (not in queries.ts) so
 * filters.ts stays pure/DB-free — see the identical split already
 * established for src/lib/admin/deals/{types,queries}.ts.
 */
export const ADMIN_IMPORTS_PAGE_SIZE = 25;
/** Allowed values for `?pageSize=` — validated by src/lib/admin/query's parsePageSize, which falls back to ADMIN_IMPORTS_PAGE_SIZE for anything else. */
export const ADMIN_IMPORTS_PAGE_SIZE_OPTIONS = [25, 50, 100] as const;

export interface AdminImportFilters {
  /**
   * Trimmed, whitespace-collapsed, length-capped. Empty means "no search".
   * Matched against the run id (exact, when `query` is a well-formed UUID —
   * see queries.ts's isValidUuid-gated fast path) OR the source name/slug
   * (substring match otherwise) — never both at once, since a run id and a
   * source name/slug are never confusable with each other in practice.
   */
  query: string;
  sourceSlug?: string;
  status: AdminImportStatusFilter;
  marketplaceSlug?: string;
  period: AdminImportPeriodFilter;
  sort: AdminImportSort;
  page: number;
  /** One of ADMIN_IMPORTS_PAGE_SIZE_OPTIONS. */
  pageSize: number;
}

/** A run's duration — see src/lib/admin/imports/duration.ts. */
export interface RunDuration {
  ms: number;
  /** True when the run hasn't completed yet — `ms` is "elapsed so far", never a final duration. Must always be labeled as such in the UI. */
  isOngoing: boolean;
}

export interface AdminImportRunRow {
  runId: string;
  sourceName: string;
  sourceSlug: string;
  sourceType: string;
  marketplaceName: string | null;
  marketplaceSlug: string | null;
  status: ImportRunStatus;
  startedAt: string;
  completedAt: string | null;
  duration: RunDuration;
  itemsReceived: number;
  itemsProcessed: number;
  itemsCreated: number;
  itemsUpdated: number;
  itemsRejected: number;
  errorCount: number;
  /** Last liveness signal from an active worker (supabase/migrations/0008_import_run_control.sql). Null for a terminal run, or a `running` run that predates this column. */
  heartbeatAt: string | null;
  /** When an admin asked this run to stop cooperatively — NOT when it actually stopped. Null if never requested. */
  cancellationRequestedAt: string | null;
  /**
   * Computed once, server-side, via src/operations/imports/stale.ts — always
   * false for a terminal (succeeded/failed/cancelled) run, regardless of
   * age. See that module for the exact 30-minute threshold rule.
   */
  isStale: boolean;
  /**
   * Resumable chunked website collection progress ("Processed X / Y"),
   * parsed from `import_runs.metadata` — null for every non-web-crawl run,
   * and for a web-crawl run that has not yet completed its first chunk.
   * See src/ingestion/adapters/web-crawl/configuration.ts's own doc on
   * MAX_WEBSITE_PAGES_PER_CHUNK for the full mechanism.
   */
  websiteCollectionProgress: { cursor: number; total: number } | null;
  /**
   * The post-ingestion Apify Shopee verification outcome, parsed from
   * `import_runs.metadata.apifyShopeeVerification` (src/shopee/apify-verification-report.ts).
   * Null for every run that has none (other sources, older runs).
   */
  apifyShopeeVerification: ApifyShopeeVerificationReport | null;
  /** `import_runs.metadata.trigger`: "scheduled" for a cron-started run, null for a manual (admin) run. */
  trigger: "scheduled" | null;
}

export type AdminImportRunsPageResult =
  | {
      status: "ok";
      runs: AdminImportRunRow[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };

export interface AdminImportMetrics {
  runsLast24h: MetricValue;
  successfulRunsLast24h: MetricValue;
  failedRunsLast24h: MetricValue;
  importErrorsLast24h: MetricValue;
  /** Sum of `items_processed` across runs started in the last 24h — a bounded, documented MVP approximation; see queries.ts. */
  recordsProcessedLast24h: MetricValue;
}

/** Same shape as AdminImportRunRow — the detail page's summary is exactly one row's worth of data, just rendered differently. */
export type AdminImportRunDetail = AdminImportRunRow;

export type AdminImportRunDetailResult =
  | { status: "ok"; run: AdminImportRunDetail }
  | { status: "not_found" }
  | { status: "error" };

// -----------------------------------------------------------------------------
// Import errors
// -----------------------------------------------------------------------------

export interface AdminImportErrorRow {
  id: number;
  externalReference: string | null;
  errorCode: string | null;
  message: string;
  /** The ingestion system's own safe, whitelisted diagnostic snapshot — never raw upstream payloads or credentials. Rendered as plain text, never dangerouslySetInnerHTML. */
  payload: Record<string, unknown> | null;
  createdAt: string;
}

export type AdminImportErrorsPageResult =
  | {
      status: "ok";
      errors: AdminImportErrorRow[];
      page: number;
      pageSize: number;
      total: number;
      totalPages: number;
    }
  | { status: "error" };

// -----------------------------------------------------------------------------
// Sources
// -----------------------------------------------------------------------------

/**
 * Simple derived operational label — never an infrastructure/connectivity
 * claim. See src/lib/admin/imports/health.ts for the exact derivation rules.
 */
export type AdminSourceHealth =
  | "healthy"
  | "warning"
  | "attention"
  | "inactive"
  | "never-run"
  | "running";

export interface AdminSourceRow {
  sourceId: string;
  name: string;
  slug: string;
  sourceType: string;
  isActive: boolean;
  marketplaceName: string | null;
  marketplaceSlug: string | null;
  /**
   * The retailer root URL for a `source_type: 'web-crawl'` row (Promo
   * Discovery Phase 1), null otherwise. Extracted from
   * `data_sources.configuration` by a SEPARATE, narrowly-scoped query
   * (loadWebCrawlRootUrls in sources.ts) that selects `configuration` ONLY
   * for `web-crawl` rows — every other source type's `configuration`
   * (which may hold credentials) is still never fetched by this admin area
   * at all.
   */
  rootUrl: string | null;
  latestRunStatus: ImportRunStatus | null;
  latestRunAt: string | null;
  /** From `data_sources.last_success_at` directly — not derived from `import_runs`. */
  latestSuccessAt: string | null;
  totalRuns: number;
  failedRunCount: number;
  /** Rejected/error counts on the LATEST run only, for a quick "is the most recent run clean" glance — not a lifetime total. */
  latestRunRejectedCount: number | null;
  latestRunErrorCount: number | null;
  health: AdminSourceHealth;
  /** Current TIER 1 (deal hub) watch-target count only — VALIDATED (page_type_confidence=1) discovered_pages: page_type='sale', discovery_status='discovered'. 0 for a non-web-crawl source, or a web-crawl source with no confirmed deal hub. Distinct from `watchTargetCount` (all supported tiers combined) — see retailer-discovery-mode.ts for why DEAL_HUB specifically needs its own count. Production bug fix: NEVER counts a raw/unvalidated discovery classification — see due-watch-targets.ts's own doc for the full "SenHeng reached 112 Watch Targets" incident. */
  dealPageCount: number;
  /** Current TIER 2 (catalog fallback) watch-target count — VALIDATED only (discovered_pages: page_type='category', discovery_status='discovered', page_type_confidence=1) — generic Website Retailer discovery, task Part A. */
  categoryPageCount: number;
  /** Current TIER 3 (product-sitemap fallback) watch-target count — VALIDATED only. */
  productPageCount: number;
  /** RAW candidate count (ANY confidence, including never-validated) for page_type='category' — diagnostics/mode only ("Discovery candidates" in Advanced), never counted toward watchTargetCount. Always >= categoryPageCount. */
  rawCategoryCandidateCount: number;
  /** Same as rawCategoryCandidateCount, for page_type='product'. */
  rawProductCandidateCount: number;
  /** dealPageCount + categoryPageCount + productPageCount — VALIDATED-only sum; the broader "is this retailer being watched AT ALL, via any supported tier" signal (task Part A section 7: Watching no longer requires a deal hub specifically). Drives the normal Sources row's "Watch Targets: N" and the derived Watching/No Deal Pages status (retailer-status.ts). Never includes raw/unvalidated candidates. */
  watchTargetCount: number;
  /** Generic Website Retailer discovery mode (task Part A section 1) — DEAL_HUB / CATALOG_FALLBACK / PRODUCT_FALLBACK / CATALOG_CANDIDATE / PRODUCT_CANDIDATE / MANUAL / UNSUPPORTED, purely derived from the counts above (retailer-discovery-mode.ts). Null for a non-web-crawl source. */
  discoveryMode: RetailerDiscoveryMode | null;
  /** Set for UNSUPPORTED and the two *_CANDIDATE modes — a concrete, honest reason (see retailer-discovery-mode.ts's own reason constants), never a silent no-op. */
  discoveryModeReason: string | null;
  /** Most recent last_checked_at among this source's current watch targets (any supported tier) — null if never checked (or non-web-crawl). Drives "Last checked: age". */
  lastWatchCheckedAt: string | null;
  /** True when a scan has ever actually run for this source (any discovered_pages row of any page_type, or a recorded discovery failure) — see retailer-status.ts's own "Needs Attention" doc. False for a genuinely never-scanned source. */
  hasDiscoveryActivity: boolean;
  /** The most recent activity of ANY kind (a discovered page of any type, or a discovery-failure event) — broader than lastWatchCheckedAt, so "Last Checked" can show a real age instead of a perpetual "Never" for a retailer whose scans keep finding nothing sale-worthy. */
  lastAnyActivityAt: string | null;
  /**
   * Read-only scheduling visibility (supabase/migrations/0010_source_scheduling.sql).
   * No edit/enable controls exist yet — see the module doc on
   * src/components/admin/imports/AdminSourcesTable.tsx.
   */
  scheduling: AdminSourceScheduling;
}

/**
 * `nextRunAt`/`lastScheduledAt` are null whenever `scheduleEnabled` is false,
 * or scheduling was never configured for this source. `lastScheduledAt` is
 * the scheduler's own CLAIM time — see the column comment in migration 0010
 * — not when the resulting import started or finished.
 */
export interface AdminSourceScheduling {
  scheduleEnabled: boolean;
  scheduleIntervalMinutes: number | null;
  nextRunAt: string | null;
  lastScheduledAt: string | null;
}

export type AdminSourcesResult = { status: "ok"; sources: AdminSourceRow[] } | { status: "error" };

export interface AdminSourceMetrics {
  totalSources: MetricValue;
  activeSources: MetricValue;
  sourcesNeedingAttention: MetricValue;
  sourcesNeverRun: MetricValue;
}

// -----------------------------------------------------------------------------
// Run Now / Retry actions (src/lib/admin/imports/actions.ts)
// -----------------------------------------------------------------------------

/**
 * Result of the "Run Now" / "Retry" server actions, surfaced to the client
 * via `useActionState`. `dealEvaluationWarning` is set only when ingestion
 * succeeded but deal evaluation itself failed — import success and
 * evaluator success are different facts, and this never collapses one into
 * the other (see src/operations/imports/evaluation-policy.ts).
 */
export type ImportOperationActionState =
  | { status: "idle" }
  | {
      status: "ok";
      message: string;
      importRunId: string | null;
      dealEvaluationWarning: string | null;
    }
  | { status: "error"; message: string; inFlightRunId?: string };

export const IDLE_IMPORT_OPERATION_STATE: ImportOperationActionState = { status: "idle" };

/**
 * Result of the "Request Cancel" / "Recover Stuck Run" server actions —
 * simpler than ImportOperationActionState since neither produces a new
 * import run or touches deal evaluation, just a status/timestamp change on
 * the existing row.
 */
export type ImportControlActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string };

export const IDLE_IMPORT_CONTROL_STATE: ImportControlActionState = { status: "idle" };

// -----------------------------------------------------------------------------
// Schedule enable / change-interval / disable actions (src/lib/admin/imports/schedule-actions.ts)
// -----------------------------------------------------------------------------

/**
 * Result of the enable/change-interval/disable schedule actions. Simpler
 * than ImportOperationActionState since none of these three produce a new
 * import run or touch deal evaluation — only `data_sources` scheduling
 * columns (supabase/migrations/0010_source_scheduling.sql) ever change.
 */
export type ScheduleActionState =
  | { status: "idle" }
  | { status: "ok"; message: string }
  | { status: "error"; message: string };

export const IDLE_SCHEDULE_ACTION_STATE: ScheduleActionState = { status: "idle" };
