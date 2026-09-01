/**
 * Server-only admin reads for /admin/sources. Read-only: no mutations, no
 * source configuration is ever read/rendered (see the module doc on
 * AdminSourceRow / the deliberate absence of a `configuration` field there —
 * `data_sources.configuration` may later hold credentials, so this admin
 * area never selects that column at all, not even to redact it).
 *
 * -----------------------------------------------------------------------------
 * N+1 avoidance — documented tradeoff, please read before changing
 * -----------------------------------------------------------------------------
 * Rather than querying `import_runs` once per source, this fetches ALL
 * sources in one query and the MAX_RUNS_PER_SOURCE_SCAN most recent
 * `import_runs` rows system-wide (ordered newest first) in a second query,
 * then groups the runs by `data_source_id` in JS — exactly two queries
 * total, regardless of source count. Because the scan is ordered
 * newest-first, the first run encountered per source while grouping is
 * automatically that source's latest run — no extra query needed.
 *
 * This does mean `totalRuns`/`failedRunCount` are scoped to the newest
 * MAX_RUNS_PER_SOURCE_SCAN runs system-wide, not a true lifetime total — an
 * accepted MVP limitation at today's scale (a handful of runs total), not a
 * bug. "Latest run" and "latest successful run" are unaffected by this cap
 * as long as the true latest run is among the newest scanned, which it
 * always is.
 *
 * `latestSuccessAt` is read directly from `data_sources.last_success_at`
 * (written only by markDataSourceSuccess, src/ingestion/repository.ts) —
 * more authoritative than re-deriving it from the `import_runs` scan, and
 * free (no extra query).
 */

import "server-only";

import type { ImportRunStatus } from "@/ingestion/types";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { WEB_CRAWL_SOURCE_TYPE } from "@/operations/retailers/types";

import { deriveSourceHealth } from "./health";
import type { AdminSourceMetrics, AdminSourceRow, AdminSourcesResult } from "./types";

const MAX_RUNS_PER_SOURCE_SCAN = 2000;

interface RawDataSourceRow {
  id: string;
  name: string;
  slug: string;
  source_type: string;
  is_active: boolean;
  last_success_at: string | null;
  marketplace: { name: string; slug: string } | null;
  schedule_enabled: boolean;
  schedule_interval_minutes: number | null;
  next_run_at: string | null;
  last_scheduled_at: string | null;
}

interface RawRunSummaryRow {
  data_source_id: string;
  status: ImportRunStatus;
  started_at: string;
  items_rejected: number;
  error_count: number;
}

async function loadAllDataSources(): Promise<RawDataSourceRow[] | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select(
        `
          id,
          name,
          slug,
          source_type,
          is_active,
          last_success_at,
          marketplace:marketplaces ( name, slug ),
          schedule_enabled,
          schedule_interval_minutes,
          next_run_at,
          last_scheduled_at
        `
      )
      .order("name", { ascending: true });

    if (error) {
      console.error("[admin-sources] data_sources query failed:", error.message);

      return null;
    }

    return (data ?? []) as unknown as RawDataSourceRow[];
  } catch (error) {
    console.error("[admin-sources] data_sources query threw:", error);

    return null;
  }
}

async function loadRunSummariesByDataSourceId(): Promise<Map<string, RawRunSummaryRow[]> | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("data_source_id, status, started_at, items_rejected, error_count")
      .order("started_at", { ascending: false })
      .limit(MAX_RUNS_PER_SOURCE_SCAN);

    if (error) {
      console.error("[admin-sources] import_runs scan failed:", error.message);

      return null;
    }

    const rows = (data ?? []) as unknown as RawRunSummaryRow[];
    const grouped = new Map<string, RawRunSummaryRow[]>();

    for (const row of rows) {
      const existing = grouped.get(row.data_source_id);

      if (existing) {
        existing.push(row);
      } else {
        grouped.set(row.data_source_id, [row]);
      }
    }

    return grouped;
  } catch (error) {
    console.error("[admin-sources] import_runs scan threw:", error);

    return null;
  }
}

interface RawWebCrawlConfigRow {
  id: string;
  configuration: { rootUrl?: unknown } | null;
}

/**
 * The one narrow, deliberate exception to "this admin area never selects
 * `data_sources.configuration`" (see the module doc above and
 * AdminSourceRow.rootUrl's own doc): scoped with `.eq("source_type",
 * WEB_CRAWL_SOURCE_TYPE)` so `configuration` is never fetched for any
 * credential-bearing api/feed source, only for Promo Discovery's
 * admin-typed, non-secret root URLs (src/operations/retailers/onboard.ts).
 */
async function loadWebCrawlRootUrls(): Promise<Map<string, string>> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, configuration")
      .eq("source_type", WEB_CRAWL_SOURCE_TYPE);

    if (error) {
      console.error("[admin-sources] web-crawl configuration query failed:", error.message);

      return new Map();
    }

    const rows = (data ?? []) as unknown as RawWebCrawlConfigRow[];
    const result = new Map<string, string>();

    for (const row of rows) {
      const rootUrl = row.configuration?.rootUrl;

      if (typeof rootUrl === "string") {
        result.set(row.id, rootUrl);
      }
    }

    return result;
  } catch (error) {
    console.error("[admin-sources] web-crawl configuration query threw:", error);

    return new Map();
  }
}

interface WebCrawlWatchSummary {
  dealPageCount: number;
  lastWatchCheckedAt: string | null;
}

interface RawWatchTargetRow {
  data_source_id: string;
  last_checked_at: string | null;
}

/**
 * Step 0 Part 5/18: how many CURRENT watch targets (`page_type='sale'`,
 * `discovery_status='discovered'`) each web-crawl source has, plus the
 * most recent `last_checked_at` among them — the two facts the normal
 * Sources row's "Deal pages: N" / "Last checked: age" columns and the
 * derived Watching/No Deal Pages status (retailer-status.ts) need. One
 * bounded query across every web-crawl source, grouped in JS — same
 * "two queries total, never N+1" convention as loadRunSummariesByDataSourceId.
 */
async function loadWebCrawlWatchSummaries(): Promise<Map<string, WebCrawlWatchSummary>> {
  try {
    const { data, error } = await supabaseAdmin
      .from("discovered_pages")
      .select("data_source_id, last_checked_at")
      .eq("page_type", "sale")
      .eq("discovery_status", "discovered");

    if (error) {
      console.error("[admin-sources] web-crawl watch-summary query failed:", error.message);

      return new Map();
    }

    const rows = (data ?? []) as unknown as RawWatchTargetRow[];
    const result = new Map<string, WebCrawlWatchSummary>();

    for (const row of rows) {
      const existing = result.get(row.data_source_id);

      if (!existing) {
        result.set(row.data_source_id, { dealPageCount: 1, lastWatchCheckedAt: row.last_checked_at });
        continue;
      }

      existing.dealPageCount += 1;

      if (row.last_checked_at && (!existing.lastWatchCheckedAt || row.last_checked_at > existing.lastWatchCheckedAt)) {
        existing.lastWatchCheckedAt = row.last_checked_at;
      }
    }

    return result;
  } catch (error) {
    console.error("[admin-sources] web-crawl watch-summary query threw:", error);

    return new Map();
  }
}

export async function getAdminSources(): Promise<AdminSourcesResult> {
  const [sources, runsBySourceId, rootUrlsBySourceId, watchSummariesBySourceId] = await Promise.all([
    loadAllDataSources(),
    loadRunSummariesByDataSourceId(),
    loadWebCrawlRootUrls(),
    loadWebCrawlWatchSummaries(),
  ]);

  if (sources === null || runsBySourceId === null) {
    return { status: "error" };
  }

  const now = new Date();

  const rows: AdminSourceRow[] = sources.map((source) => {
    const runs = runsBySourceId.get(source.id) ?? [];
    const latest = runs[0] ?? null;
    const failedRunCount = runs.filter(
      (run) => run.status === "failed" || run.status === "cancelled"
    ).length;

    const health = deriveSourceHealth(
      {
        isActive: source.is_active,
        latestRunStatus: latest?.status ?? null,
        latestRunStartedAt: latest?.started_at ?? null,
        latestRunErrorCount: latest?.error_count ?? null,
      },
      now
    );

    const watchSummary = watchSummariesBySourceId.get(source.id) ?? { dealPageCount: 0, lastWatchCheckedAt: null };

    return {
      sourceId: source.id,
      name: source.name,
      slug: source.slug,
      sourceType: source.source_type,
      isActive: source.is_active,
      marketplaceName: source.marketplace?.name ?? null,
      marketplaceSlug: source.marketplace?.slug ?? null,
      rootUrl: rootUrlsBySourceId.get(source.id) ?? null,
      latestRunStatus: latest?.status ?? null,
      latestRunAt: latest?.started_at ?? null,
      latestSuccessAt: source.last_success_at,
      totalRuns: runs.length,
      failedRunCount,
      latestRunRejectedCount: latest?.items_rejected ?? null,
      latestRunErrorCount: latest?.error_count ?? null,
      health,
      dealPageCount: watchSummary.dealPageCount,
      lastWatchCheckedAt: watchSummary.lastWatchCheckedAt,
      scheduling: {
        scheduleEnabled: source.schedule_enabled,
        scheduleIntervalMinutes: source.schedule_interval_minutes,
        nextRunAt: source.next_run_at,
        lastScheduledAt: source.last_scheduled_at,
      },
    };
  });

  return { status: "ok", sources: rows };
}

/**
 * Page-top summaries, deliberately unfiltered — same "at a glance overall
 * state" philosophy as the /admin overview dashboard and the catalog admin
 * pages. Reuses getAdminSources rather than re-querying.
 */
export async function getAdminSourceMetrics(): Promise<AdminSourceMetrics> {
  const result = await getAdminSources();

  if (result.status === "error") {
    const failed = { status: "error" as const };

    return {
      totalSources: failed,
      activeSources: failed,
      sourcesNeedingAttention: failed,
      sourcesNeverRun: failed,
    };
  }

  return {
    totalSources: { status: "ok", value: result.sources.length },
    activeSources: { status: "ok", value: result.sources.filter((source) => source.isActive).length },
    sourcesNeedingAttention: {
      status: "ok",
      value: result.sources.filter((source) => source.health === "attention").length,
    },
    sourcesNeverRun: {
      status: "ok",
      value: result.sources.filter((source) => source.health === "never-run").length,
    },
  };
}
