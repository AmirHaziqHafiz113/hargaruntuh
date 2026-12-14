/**
 * Server-only admin reads for /admin/imports and /admin/imports/[id].
 * Read-only: no inserts/updates, no adapters touched, no imports triggered.
 *
 * -----------------------------------------------------------------------------
 * Pagination architecture — documented tradeoff, please read before changing
 * -----------------------------------------------------------------------------
 * Four of the five sort modes (newest, oldest, most-rejected, most-errors)
 * map directly to real, indexable `import_runs` columns
 * (`started_at`/`items_rejected`/`error_count`), so those use the proven
 * two-query strategy already established elsewhere in this admin area
 * (`{count:'exact', head:true}` then a clamped `.range()` query) — true
 * DB-level pagination, accurate at any scale.
 *
 * "longest" is the one exception: duration is `completed_at - started_at`,
 * not a plain column PostgREST can `ORDER BY`. For that sort only, this
 * fetches a bounded candidate set (same filters applied at the DB level,
 * newest MAX_DURATION_SORT_CANDIDATES first), computes duration in JS, and
 * sorts/paginates in application code — the same "bounded candidate set"
 * pattern used throughout src/lib/admin/catalog/*. A source producing more
 * than MAX_DURATION_SORT_CANDIDATES matching runs would only ever have its
 * newest ones considered for this one sort mode — an accepted MVP
 * limitation at today's scale, not a bug.
 *
 * Never fabricates a duration for a still-running run when sorting by
 * "longest" — see getSortableDurationMs (duration.ts): an ongoing run
 * always sorts to the end of a "longest" list rather than competing with a
 * still-growing "elapsed so far" figure.
 */

import { parseApifyVerificationReport } from "@/shopee/apify-verification-report";
import "server-only";

import { toWebsiteCollectionProgress } from "@/ingestion";
import type { ImportRunStatus } from "@/ingestion/types";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { isStaleImportRun } from "@/operations/imports/stale";

import { calculateRunDuration, getSortableDurationMs } from "./duration";
import { classifyImportSearch, matchesAllWords } from "./search";
import {
  ADMIN_IMPORTS_PAGE_SIZE,
  type AdminImportErrorRow,
  type AdminImportErrorsPageResult,
  type AdminImportFilters,
  type AdminImportMetrics,
  type AdminImportRunDetailResult,
  type AdminImportRunRow,
  type AdminImportRunsPageResult,
} from "./types";
import { isValidUuid, resolvePeriodBoundary } from "./validation";

export { ADMIN_IMPORTS_PAGE_SIZE };
export const ADMIN_IMPORT_ERRORS_PAGE_SIZE = 50;

const HOURS_24_MS = 24 * 60 * 60 * 1000;
const MAX_DURATION_SORT_CANDIDATES = 500;
/** Bounded MVP approximation for the "records processed (24h)" metric — see getRecordsProcessedLast24h. */
const MAX_RECORDS_METRIC_ROWS = 1000;
/**
 * Defensive cap on `data_sources` fetched for name/slug search — that table
 * is small by nature (a handful of rows today, growing slowly with each new
 * marketplace integration), so this is a full-table scan-and-filter-in-JS,
 * not the bounded-ILIKE-candidate pattern used for `listings`/`products`
 * (which are orders of magnitude larger). Not a per-request N+1: exactly
 * one query, reused for both the count and data queries in the same
 * getAdminImportRunsPage call.
 */
const MAX_SOURCE_SEARCH_CANDIDATES = 500;

type CountResponse = { count: number | null; error: { message: string } | null };

/** Same non-generic, thunk-based shape as src/lib/admin/dashboard.ts's toCountMetric (not exported from there, so duplicated here rather than shared across modules with no common query-builder type). */
async function toCountMetric(
  run: () => PromiseLike<CountResponse>,
  label: string
): Promise<AdminImportMetrics["runsLast24h"]> {
  try {
    const { count, error } = await run();

    if (error) {
      console.error(`[admin-imports] ${label} count failed:`, error.message);

      return { status: "error" };
    }

    return { status: "ok", value: count ?? 0 };
  } catch (error) {
    console.error(`[admin-imports] ${label} count threw:`, error);

    return { status: "error" };
  }
}

function parseRunTrigger(metadata: unknown): "scheduled" | null {
  return metadata !== null && typeof metadata === "object" && (metadata as Record<string, unknown>).trigger === "scheduled" ? "scheduled" : null;
}

// -----------------------------------------------------------------------------
// Search — run id (exact) or source name/slug (substring)
// -----------------------------------------------------------------------------
//
// Query classification (UUID vs. source-search word-splitting) lives in the
// pure ./search module so it can be unit tested — see search.test.ts. This
// file only owns the actual DB round trip.

/**
 * `data_sources` is small (a handful of rows, growing slowly with each new
 * marketplace integration) — this is a full-table fetch, filtered in JS,
 * never the bounded-ILIKE-candidate pattern used for `listings`/`products`
 * (which are orders of magnitude larger). One query, reused for both the
 * count and data query in the same getAdminImportRunsPage call — never
 * re-issued per row.
 */
async function findMatchingSourceIds(words: string[]): Promise<string[]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, name, slug")
      .limit(MAX_SOURCE_SEARCH_CANDIDATES);

    if (error) {
      console.error("[admin-imports] source search query failed:", error.message);

      return [];
    }

    const rows = (data ?? []) as Array<{ id: string; name: string; slug: string }>;

    return rows.filter((row) => matchesAllWords([row.name, row.slug], words)).map((row) => row.id);
  } catch (error) {
    console.error("[admin-imports] source search query threw:", error);

    return [];
  }
}

type RunSearchResolution =
  | { mode: "none" }
  | { mode: "run-id"; runId: string }
  | { mode: "source-ids"; sourceIds: string[] }
  /** Searched, but nothing matched a source name/slug — the caller skips the round trip entirely rather than ANDing every downstream filter with an impossible `.in([])`. */
  | { mode: "no-match" };

/**
 * Resolves `filters.query` to exactly how the run list should be filtered.
 * A well-formed UUID is ALWAYS treated as an exact run-id lookup — the
 * efficient path this task asks for, a single indexed `.eq("id", ...)`
 * rather than a fuzzy scan — never a partial/fuzzy id match, since a run id
 * and a source name/slug are never confusable with each other in practice.
 */
async function resolveRunSearch(query: string): Promise<RunSearchResolution> {
  const classification = classifyImportSearch(query);

  if (classification.mode === "none") {
    return { mode: "none" };
  }

  if (classification.mode === "run-id") {
    return { mode: "run-id", runId: classification.runId };
  }

  const sourceIds = await findMatchingSourceIds(classification.words);

  return sourceIds.length > 0 ? { mode: "source-ids", sourceIds } : { mode: "no-match" };
}

function buildImportRunSelect(filterByMarketplace: boolean): string {
  const marketplaceJoin = filterByMarketplace ? "marketplaces!inner" : "marketplaces";

  return `
    id,
    status,
    started_at,
    completed_at,
    heartbeat_at,
    cancellation_requested_at,
    items_received,
    items_processed,
    items_created,
    items_updated,
    items_rejected,
    error_count,
    metadata,
    data_source:data_sources!inner (
      name,
      slug,
      source_type,
      marketplace:${marketplaceJoin} ( name, slug )
    )
  `;
}

interface RawImportRunRow {
  id: string;
  status: ImportRunStatus;
  started_at: string;
  completed_at: string | null;
  heartbeat_at: string | null;
  cancellation_requested_at: string | null;
  items_received: number;
  items_processed: number;
  items_created: number;
  items_updated: number;
  items_rejected: number;
  error_count: number;
  metadata: unknown;
  data_source: {
    name: string;
    slug: string;
    source_type: string;
    marketplace: { name: string; slug: string } | null;
  } | null;
}

function mapImportRunRow(row: RawImportRunRow, now: Date): AdminImportRunRow {
  const progress = toWebsiteCollectionProgress(row.metadata);

  return {
    runId: row.id,
    sourceName: row.data_source?.name ?? "Tidak diketahui",
    sourceSlug: row.data_source?.slug ?? "",
    sourceType: row.data_source?.source_type ?? "",
    marketplaceName: row.data_source?.marketplace?.name ?? null,
    marketplaceSlug: row.data_source?.marketplace?.slug ?? null,
    status: row.status,
    startedAt: row.started_at,
    completedAt: row.completed_at,
    duration: calculateRunDuration(row.started_at, row.completed_at, now),
    itemsReceived: row.items_received,
    itemsProcessed: row.items_processed,
    itemsCreated: row.items_created,
    itemsUpdated: row.items_updated,
    itemsRejected: row.items_rejected,
    errorCount: row.error_count,
    heartbeatAt: row.heartbeat_at,
    cancellationRequestedAt: row.cancellation_requested_at,
    isStale: isStaleImportRun({ status: row.status, startedAt: row.started_at, heartbeatAt: row.heartbeat_at }, now),
    websiteCollectionProgress: progress ? { cursor: progress.cursor, total: progress.total } : null,
    apifyShopeeVerification: parseApifyVerificationReport(row.metadata),
    trigger: parseRunTrigger(row.metadata),
  };
}

// -----------------------------------------------------------------------------
// Run list
// -----------------------------------------------------------------------------

async function getAdminImportRunsPageDbSorted(
  filters: AdminImportFilters
): Promise<AdminImportRunsPageResult> {
  const filterByMarketplace = filters.marketplaceSlug !== undefined;
  const selectString = buildImportRunSelect(filterByMarketplace);
  const periodBoundary = resolvePeriodBoundary(filters.period);
  const search = await resolveRunSearch(filters.query);

  if (search.mode === "no-match") {
    return { status: "ok", runs: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
  }

  try {
    let countQuery = supabaseAdmin
      .from("import_runs")
      .select(selectString, { count: "exact", head: true });

    if (filters.sourceSlug !== undefined) {
      countQuery = countQuery.eq("data_source.slug", filters.sourceSlug);
    }
    if (filters.status !== "all") {
      countQuery = countQuery.eq("status", filters.status);
    }
    if (filters.marketplaceSlug !== undefined) {
      countQuery = countQuery.eq("data_source.marketplace.slug", filters.marketplaceSlug);
    }
    if (periodBoundary !== null) {
      countQuery = countQuery.gte("started_at", periodBoundary);
    }
    if (search.mode === "run-id") {
      countQuery = countQuery.eq("id", search.runId);
    } else if (search.mode === "source-ids") {
      countQuery = countQuery.in("data_source_id", search.sourceIds);
    }

    const { count, error: countError } = await countQuery;

    if (countError) {
      console.error("[admin-imports] run count query failed:", countError.message);

      return { status: "error" };
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * filters.pageSize;
    const to = from + filters.pageSize - 1;

    let dataQuery = supabaseAdmin.from("import_runs").select(selectString);

    if (filters.sourceSlug !== undefined) {
      dataQuery = dataQuery.eq("data_source.slug", filters.sourceSlug);
    }
    if (filters.status !== "all") {
      dataQuery = dataQuery.eq("status", filters.status);
    }
    if (filters.marketplaceSlug !== undefined) {
      dataQuery = dataQuery.eq("data_source.marketplace.slug", filters.marketplaceSlug);
    }
    if (periodBoundary !== null) {
      dataQuery = dataQuery.gte("started_at", periodBoundary);
    }
    if (search.mode === "run-id") {
      dataQuery = dataQuery.eq("id", search.runId);
    } else if (search.mode === "source-ids") {
      dataQuery = dataQuery.in("data_source_id", search.sourceIds);
    }

    switch (filters.sort) {
      case "oldest":
        dataQuery = dataQuery.order("started_at", { ascending: true });
        break;
      case "most-rejected":
        dataQuery = dataQuery
          .order("items_rejected", { ascending: false })
          .order("started_at", { ascending: false });
        break;
      case "most-errors":
        dataQuery = dataQuery
          .order("error_count", { ascending: false })
          .order("started_at", { ascending: false });
        break;
      case "newest":
      default:
        dataQuery = dataQuery.order("started_at", { ascending: false });
        break;
    }

    dataQuery = dataQuery.range(from, to);

    const { data, error } = await dataQuery;

    if (error) {
      console.error("[admin-imports] run list query failed:", error.message);

      return { status: "error" };
    }

    const now = new Date();
    const rows = (data ?? []) as unknown as RawImportRunRow[];

    return {
      status: "ok",
      runs: rows.map((row) => mapImportRunRow(row, now)),
      page,
      pageSize: filters.pageSize,
      total,
      totalPages,
    };
  } catch (error) {
    console.error("[admin-imports] run list query threw:", error);

    return { status: "error" };
  }
}

async function getAdminImportRunsPageByDuration(
  filters: AdminImportFilters
): Promise<AdminImportRunsPageResult> {
  const filterByMarketplace = filters.marketplaceSlug !== undefined;
  const selectString = buildImportRunSelect(filterByMarketplace);
  const periodBoundary = resolvePeriodBoundary(filters.period);
  const search = await resolveRunSearch(filters.query);

  if (search.mode === "no-match") {
    return { status: "ok", runs: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
  }

  try {
    let query = supabaseAdmin
      .from("import_runs")
      .select(selectString)
      .order("started_at", { ascending: false })
      .limit(MAX_DURATION_SORT_CANDIDATES);

    if (filters.sourceSlug !== undefined) {
      query = query.eq("data_source.slug", filters.sourceSlug);
    }
    if (filters.status !== "all") {
      query = query.eq("status", filters.status);
    }
    if (filters.marketplaceSlug !== undefined) {
      query = query.eq("data_source.marketplace.slug", filters.marketplaceSlug);
    }
    if (periodBoundary !== null) {
      query = query.gte("started_at", periodBoundary);
    }
    if (search.mode === "run-id") {
      query = query.eq("id", search.runId);
    } else if (search.mode === "source-ids") {
      query = query.in("data_source_id", search.sourceIds);
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-imports] duration-sort candidate query failed:", error.message);

      return { status: "error" };
    }

    const now = new Date();
    const rows = ((data ?? []) as unknown as RawImportRunRow[]).map((row) => mapImportRunRow(row, now));

    const sorted = [...rows].sort((a, b) => {
      const durationA = getSortableDurationMs(a.startedAt, a.completedAt);
      const durationB = getSortableDurationMs(b.startedAt, b.completedAt);

      if (durationA === null && durationB === null) {
        return Date.parse(b.startedAt) - Date.parse(a.startedAt);
      }
      if (durationA === null) {
        return 1;
      }
      if (durationB === null) {
        return -1;
      }

      return durationB - durationA;
    });

    const total = sorted.length;
    const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * filters.pageSize;

    return {
      status: "ok",
      runs: sorted.slice(from, from + filters.pageSize),
      page,
      pageSize: filters.pageSize,
      total,
      totalPages,
    };
  } catch (error) {
    console.error("[admin-imports] duration-sort query threw:", error);

    return { status: "error" };
  }
}

export async function getAdminImportRunsPage(
  filters: AdminImportFilters
): Promise<AdminImportRunsPageResult> {
  if (filters.sort === "longest") {
    return getAdminImportRunsPageByDuration(filters);
  }

  return getAdminImportRunsPageDbSorted(filters);
}

// -----------------------------------------------------------------------------
// Run detail
// -----------------------------------------------------------------------------

export async function getAdminImportRunDetail(runId: string): Promise<AdminImportRunDetailResult> {
  if (!isValidUuid(runId)) {
    return { status: "not_found" };
  }

  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select(buildImportRunSelect(false))
      .eq("id", runId)
      .maybeSingle();

    if (error) {
      console.error("[admin-imports] run detail query failed:", error.message);

      return { status: "error" };
    }

    if (!data) {
      return { status: "not_found" };
    }

    return { status: "ok", run: mapImportRunRow(data as unknown as RawImportRunRow, new Date()) };
  } catch (error) {
    console.error("[admin-imports] run detail query threw:", error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Run errors (paginated)
// -----------------------------------------------------------------------------

interface RawImportErrorRow {
  id: number;
  external_reference: string | null;
  error_code: string | null;
  message: string;
  payload: Record<string, unknown> | null;
  created_at: string;
}

export async function getAdminImportErrorsPage(
  runId: string,
  page: number
): Promise<AdminImportErrorsPageResult> {
  try {
    const { count, error: countError } = await supabaseAdmin
      .from("import_errors")
      .select("id", { count: "exact", head: true })
      .eq("import_run_id", runId);

    if (countError) {
      console.error("[admin-imports] error count query failed:", countError.message);

      return { status: "error" };
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / ADMIN_IMPORT_ERRORS_PAGE_SIZE));
    const safePage = Math.min(Math.max(page, 1), totalPages);
    const from = (safePage - 1) * ADMIN_IMPORT_ERRORS_PAGE_SIZE;
    const to = from + ADMIN_IMPORT_ERRORS_PAGE_SIZE - 1;

    const { data, error } = await supabaseAdmin
      .from("import_errors")
      .select("id, external_reference, error_code, message, payload, created_at")
      .eq("import_run_id", runId)
      .order("id", { ascending: true })
      .range(from, to);

    if (error) {
      console.error("[admin-imports] error list query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as RawImportErrorRow[];
    const errors: AdminImportErrorRow[] = rows.map((row) => ({
      id: row.id,
      externalReference: row.external_reference,
      errorCode: row.error_code,
      message: row.message,
      payload: row.payload,
      createdAt: row.created_at,
    }));

    return { status: "ok", errors, page: safePage, pageSize: ADMIN_IMPORT_ERRORS_PAGE_SIZE, total, totalPages };
  } catch (error) {
    console.error("[admin-imports] error list query threw:", error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Metrics (page-top, unfiltered)
// -----------------------------------------------------------------------------

/**
 * Bounded MVP approximation: sums `items_processed` across at most
 * MAX_RECORDS_METRIC_ROWS runs started in the last 24h. PostgREST's `count`
 * only counts rows, not SUM a column, and no aggregate view/RPC exists for
 * this (out of scope to add one) — a plain bounded fetch-and-sum is cheap at
 * today's run volume. If a real deployment ever runs more than
 * MAX_RECORDS_METRIC_ROWS times in 24h, this would undercount; revisit with
 * a DB-side aggregate if that happens.
 */
async function getRecordsProcessedLast24h(since24hIso: string): Promise<AdminImportMetrics["recordsProcessedLast24h"]> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("items_processed")
      .gte("started_at", since24hIso)
      .limit(MAX_RECORDS_METRIC_ROWS);

    if (error) {
      console.error("[admin-imports] records-processed metric query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as Array<{ items_processed: number }>;
    const sum = rows.reduce((total, row) => total + (row.items_processed ?? 0), 0);

    return { status: "ok", value: sum };
  } catch (error) {
    console.error("[admin-imports] records-processed metric query threw:", error);

    return { status: "error" };
  }
}

export async function getAdminImportMetrics(): Promise<AdminImportMetrics> {
  const since24h = new Date(Date.now() - HOURS_24_MS).toISOString();

  const [runsLast24h, successfulRunsLast24h, failedRunsLast24h, importErrorsLast24h, recordsProcessedLast24h] =
    await Promise.all([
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
            .eq("status", "succeeded"),
        "successful import runs (24h)"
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
      getRecordsProcessedLast24h(since24h),
    ]);

  return { runsLast24h, successfulRunsLast24h, failedRunsLast24h, importErrorsLast24h, recordsProcessedLast24h };
}
