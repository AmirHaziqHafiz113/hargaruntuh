/**
 * View models for the admin overview dashboard (/admin). Pure types only —
 * no database, no network. Populated by src/lib/admin/dashboard.ts, which is
 * server-only and reads through `supabaseAdmin` — every consumer of these
 * types must already be protected by requireAdmin() (src/lib/auth/admin.ts).
 */

/**
 * One dashboard number. Distinguishes "queried fine, the real count is 0"
 * from "the query itself failed" — the two must never look the same to an
 * admin reading this page (see the task's own "0 active deals" vs
 * "active deal count unavailable" example).
 */
export type MetricValue = { status: "ok"; value: number } | { status: "error" };

export interface CatalogMetrics {
  totalProducts: MetricValue;
  /** `products.status = 'active'` (migration 0025_product_lifecycle_status.sql) — the compact dashboard's own "Active Products" KPI card; distinct from `totalProducts`, which counts every lifecycle state (active + hidden + archived). */
  activeProducts: MetricValue;
  activeListings: MetricValue;
  merchants: MetricValue;
  /** Count of `marketplaces` — see `marketplacesFilteredActive` for whether this is "active only" or "all". */
  marketplaces: MetricValue;
  /** True when `marketplaces` was filtered to `is_active = true` (the schema has that column) — false would mean the card must be labeled as a total instead. Always true today; kept explicit rather than assumed. */
  marketplacesFilteredActive: boolean;
}

export interface DealMetrics {
  /** `status = 'active' AND starts_at <= now() AND (expires_at IS NULL OR expires_at > now())` — the same "currently live" predicate as the public RLS policy (supabase/migrations/0002_platform_foundation.sql), re-applied by hand because `supabaseAdmin` bypasses RLS. Never a stale `status = 'active'` row whose window has actually ended. */
  active: MetricValue;
  candidates: MetricValue;
  expired: MetricValue;
}

export interface ImportMetrics {
  activeSources: MetricValue;
  runsLast24h: MetricValue;
  failedRunsLast24h: MetricValue;
  errorsLast24h: MetricValue;
  /** `data_sources.schedule_enabled = true` — see supabase/migrations/0010_source_scheduling.sql. Not "currently due", just opted in. */
  scheduledSourcesEnabled: MetricValue;
  /** Schedule-enabled sources whose `next_run_at` has already passed — i.e. what a scheduler invocation would find due right now. */
  sourcesOverdue: MetricValue;
}

export interface ClickMetrics {
  /** Calendar-day boundary in Asia/Kuala_Lumpur time (fixed UTC+8, no DST) — see src/lib/admin/dashboard.ts. */
  today: MetricValue;
  /** A rolling 168-hour window ending now — NOT calendar-day aligned, unlike `today`. */
  last7Days: MetricValue;
}

/** One row from `import_runs`, joined to its source name, for the "recent import runs" table. */
export interface RecentImportRun {
  id: string;
  sourceName: string | null;
  status: string;
  startedAt: string;
  completedAt: string | null;
  itemsReceived: number;
  itemsProcessed: number;
  itemsCreated: number;
  itemsUpdated: number;
  itemsRejected: number;
  errorCount: number;
}

export type RecentImportRunsResult =
  | { status: "ok"; runs: RecentImportRun[] }
  | { status: "error" };

/** One row from `deals`, joined to its listing/marketplace/product, for the "recent deal activity" table. Every deal status is included — this is an operational activity feed, not a public "active deals" list. */
export interface RecentDealActivity {
  dealId: string;
  listingTitle: string;
  marketplaceName: string;
  currentPrice: number;
  referencePrice: number | null;
  discountPercent: number | null;
  score: number;
  status: string;
  detectedAt: string;
  /** Set only when this deal is currently `active` AND its product resolved a slug — see the task's "link from an ACTIVE deal" scope. */
  productSlug: string | null;
}

export type RecentDealActivityResult =
  | { status: "ok"; deals: RecentDealActivity[] }
  | { status: "error" };

export type IngestionStatus =
  | "healthy"
  | "needs-attention"
  | "in-progress"
  | "no-runs-yet"
  | "unavailable";

export type DealsStatus = "active" | "no-active-deals" | "unavailable";

export type ClickTrackingStatus = "operational" | "unavailable";

/** Derived from `imports.sourcesOverdue` — a schedule-enabled source whose `next_run_at` has already passed. Not infrastructure monitoring of the Cloudflare Cron job itself, just what the current `data_sources` rows already show. */
export type SchedulerStatus = "healthy" | "needs-attention" | "unavailable";

/**
 * Simple derived labels for the dashboard's "system status" section — NOT
 * infrastructure monitoring, just a summary of what the current database
 * state already shows (see the task's own explicit "do not pretend this is
 * infrastructure monitoring" instruction).
 */
export interface SystemStatus {
  ingestion: IngestionStatus;
  deals: DealsStatus;
  clickTracking: ClickTrackingStatus;
  scheduler: SchedulerStatus;
}

/**
 * One entry in the Dashboard's "Attention Required" block (Admin IA
 * cleanup, section 5B) — this block only ever renders when
 * deriveAttentionItems returns a non-empty array; an empty array means
 * nothing currently needs attention, and the whole section is omitted
 * rather than shown empty.
 */
export interface AttentionItem {
  id: string;
  label: string;
  description: string;
  href: string;
}

/**
 * One entry in the Dashboard's compact "Recent Activity" feed — a single
 * chronological merge of import runs AND deal activity (Admin IA cleanup,
 * section 5B: "show only approximately 5 most recent meaningful deal/import
 * events", replacing the old two separate full-history tables).
 */
export interface RecentActivityEvent {
  id: string;
  kind: "import" | "deal";
  title: string;
  detail: string;
  status: string;
  timestamp: string;
  href: string | null;
}

export interface AdminDashboardOverview {
  catalog: CatalogMetrics;
  deals: DealMetrics;
  imports: ImportMetrics;
  clicks: ClickMetrics;
  recentImportRuns: RecentImportRunsResult;
  recentDealActivity: RecentDealActivityResult;
  systemStatus: SystemStatus;
}
