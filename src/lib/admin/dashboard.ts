/**
 * Server-only admin overview queries for /admin.
 *
 * Uses `supabaseAdmin` (service role) deliberately: `products`/`listings`/
 * `merchants`/`marketplaces` are publicly readable, but `data_sources`,
 * `import_runs`, `import_errors`, and `affiliate_clicks` intentionally have
 * NO public RLS policy at all (see supabase/migrations/0002_platform_foundation.sql)
 * — the public `supabase` client could not read them even if this file
 * tried. Every caller of this module must already be behind requireAdmin()
 * (src/lib/auth/admin.ts); this file does not check authorization itself.
 *
 * Never throws: every exported function catches its own failures, logs a
 * safe server-side diagnostic, and resolves to an "error" result instead —
 * see MetricValue / RecentImportRunsResult / RecentDealActivityResult. A
 * failed metric is never silently reported as 0; see toCountMetric.
 */

import "server-only";

import { supabaseAdmin } from "@/lib/supabase-admin";

import type {
  AdminDashboardOverview,
  CatalogMetrics,
  ClickMetrics,
  DealMetrics,
  ImportMetrics,
  MetricValue,
  RecentDealActivity,
  RecentDealActivityResult,
  RecentImportRun,
  RecentImportRunsResult,
  SystemStatus,
} from "./types";

const RECENT_LIMIT = 10;
const HOURS_24_MS = 24 * 60 * 60 * 1000;
const DAYS_7_MS = 7 * 24 * 60 * 60 * 1000;
/** Malaysia Time is a fixed UTC+8 offset with no daylight saving — safe to hard-code without a timezone library. */
const MALAYSIA_UTC_OFFSET_MS = 8 * 60 * 60 * 1000;

type CountResponse = { count: number | null; error: { message: string } | null };

/**
 * Runs one `{ count: 'exact', head: true }` query and turns it into a
 * MetricValue, logging and returning "error" (never a fabricated 0) on
 * failure. Query construction stays inline at each call site — this only
 * shares the error-handling shape, not the query itself (this project's
 * Supabase client has no generated `Database` type, so passing a
 * partially-built query between functions has no safe type to share; see
 * the same reasoning in src/lib/products/public-product-search.ts).
 */
async function toCountMetric(
  run: () => PromiseLike<CountResponse>,
  label: string
): Promise<MetricValue> {
  try {
    const { count, error } = await run();

    if (error) {
      console.error(`[admin-dashboard] ${label} count failed:`, error.message);

      return { status: "error" };
    }

    return { status: "ok", value: count ?? 0 };
  } catch (error) {
    console.error(`[admin-dashboard] ${label} count threw:`, error);

    return { status: "error" };
  }
}

/** Start of "today" in Malaysia Time, expressed as the equivalent UTC instant — see the MALAYSIA_UTC_OFFSET_MS comment above. */
function startOfTodayInMalaysia(now: Date): Date {
  const malaysiaLocal = new Date(now.getTime() + MALAYSIA_UTC_OFFSET_MS);
  const malaysiaMidnightLocal = Date.UTC(
    malaysiaLocal.getUTCFullYear(),
    malaysiaLocal.getUTCMonth(),
    malaysiaLocal.getUTCDate()
  );

  return new Date(malaysiaMidnightLocal - MALAYSIA_UTC_OFFSET_MS);
}

export async function getCatalogMetrics(): Promise<CatalogMetrics> {
  const [totalProducts, activeListings, merchants, marketplaces] = await Promise.all([
    toCountMetric(
      () => supabaseAdmin.from("products").select("*", { count: "exact", head: true }),
      "total products"
    ),
    toCountMetric(
      () =>
        supabaseAdmin
          .from("listings")
          .select("*", { count: "exact", head: true })
          .eq("is_active", true),
      "active listings"
    ),
    toCountMetric(
      () => supabaseAdmin.from("merchants").select("*", { count: "exact", head: true }),
      "merchants"
    ),
    toCountMetric(
      () =>
        supabaseAdmin
          .from("marketplaces")
          .select("*", { count: "exact", head: true })
          .eq("is_active", true),
      "active marketplaces"
    ),
  ]);

  return {
    totalProducts,
    activeListings,
    merchants,
    marketplaces,
    marketplacesFilteredActive: true,
  };
}

export async function getDealMetrics(): Promise<DealMetrics> {
  const nowIso = new Date().toISOString();

  const [active, candidates, expired] = await Promise.all([
    toCountMetric(
      () =>
        supabaseAdmin
          .from("deals")
          .select("*", { count: "exact", head: true })
          .eq("status", "active")
          .lte("starts_at", nowIso)
          .or(`expires_at.is.null,expires_at.gt.${nowIso}`),
      "active deals"
    ),
    toCountMetric(
      () =>
        supabaseAdmin
          .from("deals")
          .select("*", { count: "exact", head: true })
          .eq("status", "candidate"),
      "candidate deals"
    ),
    toCountMetric(
      () =>
        supabaseAdmin
          .from("deals")
          .select("*", { count: "exact", head: true })
          .eq("status", "expired"),
      "expired deals"
    ),
  ]);

  return { active, candidates, expired };
}

export async function getImportMetrics(): Promise<ImportMetrics> {
  const since24h = new Date(Date.now() - HOURS_24_MS).toISOString();
  const nowIso = new Date().toISOString();

  const [activeSources, runsLast24h, failedRunsLast24h, errorsLast24h, scheduledSourcesEnabled, sourcesOverdue] =
    await Promise.all([
      toCountMetric(
        () =>
          supabaseAdmin
            .from("data_sources")
            .select("*", { count: "exact", head: true })
            .eq("is_active", true),
        "active data sources"
      ),
      toCountMetric(
        () =>
          supabaseAdmin
            .from("import_runs")
            .select("*", { count: "exact", head: true })
            .gte("started_at", since24h),
        "import runs (24h)"
      ),
      toCountMetric(
        () =>
          supabaseAdmin
            .from("import_runs")
            .select("*", { count: "exact", head: true })
            .gte("started_at", since24h)
            .eq("status", "failed"),
        "failed import runs (24h)"
      ),
      toCountMetric(
        () =>
          supabaseAdmin
            .from("import_errors")
            .select("*", { count: "exact", head: true })
            .gte("created_at", since24h),
        "import errors (24h)"
      ),
      toCountMetric(
        () =>
          supabaseAdmin
            .from("data_sources")
            .select("*", { count: "exact", head: true })
            .eq("schedule_enabled", true),
        "schedule-enabled data sources"
      ),
      toCountMetric(
        () =>
          supabaseAdmin
            .from("data_sources")
            .select("*", { count: "exact", head: true })
            .eq("schedule_enabled", true)
            .eq("is_active", true)
            .lte("next_run_at", nowIso),
        "overdue scheduled data sources"
      ),
    ]);

  return {
    activeSources,
    runsLast24h,
    failedRunsLast24h,
    errorsLast24h,
    scheduledSourcesEnabled,
    sourcesOverdue,
  };
}

/**
 * `today` uses the Asia/Kuala_Lumpur calendar day (see
 * startOfTodayInMalaysia) — the project's existing date-formatting
 * convention (src/lib/format.ts's formatShortDate/formatDateTime already
 * hard-code this same IANA zone). `last7Days` is a plain rolling 168-hour
 * window ending now, NOT aligned to a calendar day — simpler, and
 * unambiguous without needing timezone logic at all.
 */
export async function getClickMetrics(): Promise<ClickMetrics> {
  const now = new Date();
  const todayStartIso = startOfTodayInMalaysia(now).toISOString();
  const sevenDaysAgoIso = new Date(now.getTime() - DAYS_7_MS).toISOString();

  const [today, last7Days] = await Promise.all([
    toCountMetric(
      () =>
        supabaseAdmin
          .from("affiliate_clicks")
          .select("*", { count: "exact", head: true })
          .gte("clicked_at", todayStartIso),
      "affiliate clicks (today, MYT)"
    ),
    toCountMetric(
      () =>
        supabaseAdmin
          .from("affiliate_clicks")
          .select("*", { count: "exact", head: true })
          .gte("clicked_at", sevenDaysAgoIso),
      "affiliate clicks (7d)"
    ),
  ]);

  return { today, last7Days };
}

interface RawImportRunRow {
  id: string;
  status: string;
  started_at: string;
  completed_at: string | null;
  items_received: number;
  items_processed: number;
  items_created: number;
  items_updated: number;
  items_rejected: number;
  error_count: number;
  data_source: { name: string } | null;
}

export async function getRecentImportRuns(
  limit = RECENT_LIMIT
): Promise<RecentImportRunsResult> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select(
        `
          id,
          status,
          started_at,
          completed_at,
          items_received,
          items_processed,
          items_created,
          items_updated,
          items_rejected,
          error_count,
          data_source:data_sources ( name )
        `
      )
      .order("started_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.error("[admin-dashboard] recent import runs query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as RawImportRunRow[];

    const runs: RecentImportRun[] = rows.map((row) => ({
      id: row.id,
      sourceName: row.data_source?.name ?? null,
      status: row.status,
      startedAt: row.started_at,
      completedAt: row.completed_at,
      itemsReceived: row.items_received,
      itemsProcessed: row.items_processed,
      itemsCreated: row.items_created,
      itemsUpdated: row.items_updated,
      itemsRejected: row.items_rejected,
      errorCount: row.error_count,
    }));

    return { status: "ok", runs };
  } catch (error) {
    console.error("[admin-dashboard] recent import runs query threw:", error);

    return { status: "error" };
  }
}

interface RawDealActivityRow {
  id: string;
  status: string;
  score: number | string;
  current_price: number | string;
  reference_price: number | string | null;
  discount_percent: number | string | null;
  detected_at: string;
  listing: {
    title: string;
    marketplace: { name: string } | null;
    product: { slug: string | null } | null;
  } | null;
}

function toNumber(value: unknown): number {
  return Number(value);
}

function toNullableNumber(value: unknown): number | null {
  if (value === null || value === undefined) {
    return null;
  }

  const parsed = Number(value);

  return Number.isFinite(parsed) ? parsed : null;
}

export async function getRecentDealActivity(
  limit = RECENT_LIMIT
): Promise<RecentDealActivityResult> {
  try {
    const { data, error } = await supabaseAdmin
      .from("deals")
      .select(
        `
          id,
          status,
          score,
          current_price,
          reference_price,
          discount_percent,
          detected_at,
          listing:listings (
            title,
            marketplace:marketplaces ( name ),
            product:products ( slug )
          )
        `
      )
      .order("detected_at", { ascending: false })
      .limit(limit);

    if (error) {
      console.error("[admin-dashboard] recent deal activity query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as RawDealActivityRow[];

    const deals: RecentDealActivity[] = rows
      .filter((row): row is RawDealActivityRow & { listing: NonNullable<RawDealActivityRow["listing"]> } =>
        row.listing !== null
      )
      .map((row) => ({
        dealId: row.id,
        listingTitle: row.listing.title,
        marketplaceName: row.listing.marketplace?.name ?? "Tidak diketahui",
        currentPrice: toNumber(row.current_price),
        referencePrice: toNullableNumber(row.reference_price),
        discountPercent: toNullableNumber(row.discount_percent),
        score: toNumber(row.score),
        status: row.status,
        detectedAt: row.detected_at,
        productSlug:
          row.status === "active" ? (row.listing.product?.slug ?? null) : null,
      }));

    return { status: "ok", deals };
  } catch (error) {
    console.error("[admin-dashboard] recent deal activity query threw:", error);

    return { status: "error" };
  }
}

/**
 * Simple derived labels only — not infrastructure monitoring. `ingestion`
 * reads the single newest run (recentImportRuns is already ordered newest
 * first, so its first element IS the latest run globally — no separate
 * query needed). `deals` and `clickTracking` summarize what the other
 * already-fetched metrics show.
 */
function deriveSystemStatus(
  deals: DealMetrics,
  clicks: ClickMetrics,
  recentImportRuns: RecentImportRunsResult
): SystemStatus {
  const ingestion: SystemStatus["ingestion"] = (() => {
    if (recentImportRuns.status === "error") {
      return "unavailable";
    }

    const latest = recentImportRuns.runs[0];

    if (!latest) {
      return "no-runs-yet";
    }

    if (latest.status === "succeeded") {
      return "healthy";
    }

    if (latest.status === "failed" || latest.status === "cancelled") {
      return "needs-attention";
    }

    // "queued" / "running": a real run exists but hasn't finished yet.
    return "in-progress";
  })();

  const dealsStatus: SystemStatus["deals"] =
    deals.active.status === "error"
      ? "unavailable"
      : deals.active.value > 0
        ? "active"
        : "no-active-deals";

  const clickTracking: SystemStatus["clickTracking"] =
    clicks.today.status === "error" || clicks.last7Days.status === "error"
      ? "unavailable"
      : "operational";

  return { ingestion, deals: dealsStatus, clickTracking };
}

/**
 * Everything the /admin overview page needs, fetched concurrently. Each
 * section fails independently (see the individual functions above) — one
 * failing query never prevents the rest of the dashboard from rendering.
 */
export async function getAdminDashboardOverview(): Promise<AdminDashboardOverview> {
  const [catalog, deals, imports, clicks, recentImportRuns, recentDealActivity] =
    await Promise.all([
      getCatalogMetrics(),
      getDealMetrics(),
      getImportMetrics(),
      getClickMetrics(),
      getRecentImportRuns(),
      getRecentDealActivity(),
    ]);

  return {
    catalog,
    deals,
    imports,
    clicks,
    recentImportRuns,
    recentDealActivity,
    systemStatus: deriveSystemStatus(deals, clicks, recentImportRuns),
  };
}
