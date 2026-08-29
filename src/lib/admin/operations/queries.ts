/**
 * Server-only admin reads for /admin/operations.
 *
 * Deliberately does NOT modify or import from src/lib/admin/imports/sources.ts
 * — that file backs the already-shipped, already-tested /admin/sources page,
 * and this task's own "do not refactor unrelated systems" instruction rules
 * out touching it just to add two extra selected columns (`id`,
 * `heartbeat_at`) this page also needs. loadDataSourcesForHealth/
 * loadRunRowsByDataSourceId below duplicate that file's proven "two queries
 * total, group in JS" N+1-avoidance pattern instead — see its own module doc
 * for why that shape is correct.
 */

import "server-only";

import { getRegisteredSource } from "@/ingestion/registry";
import type { ImportRunStatus } from "@/ingestion/types";
import { supabaseAdmin } from "@/lib/supabase-admin";
import { buildContainsPattern, splitSearchWords } from "@/lib/products/search-query";
import { deriveSchedulerStatus, type SchedulerHealthState } from "@/operations/monitoring/scheduler-health";
import { deriveOperationalSourceHealth } from "@/operations/monitoring/source-health";
import { loadSchedulerHealthState } from "@/operations/monitoring/repository";
import type { OperationalEventSeverity, OperationalEventType } from "@/operations/monitoring/types";

import type {
  AdminOperationalEventFilters,
  AdminOperationalEventRow,
  AdminOperationalEventsPageResult,
  AdminOperationsSummary,
  AdminOperationsSummaryResult,
  AdminSchedulerHealthView,
  AdminSourceHealthResult,
  AdminSourceHealthRow,
} from "./types";

const MAX_RUNS_PER_SOURCE_SCAN = 2000;
const PER_SOURCE_CANDIDATE_LIMIT = 200;
const MAX_SEARCH_CANDIDATES = 500;

// -----------------------------------------------------------------------------
// Scheduler health
// -----------------------------------------------------------------------------

function toSchedulerHealthView(state: SchedulerHealthState | null, now: Date): AdminSchedulerHealthView {
  return {
    status: deriveSchedulerStatus(state, now),
    lastTickAt: state?.lastTickAt ?? null,
    lastSuccessAt: state?.lastSuccessAt ?? null,
    lastFailureAt: state?.lastFailureAt ?? null,
    lastFailureSummary: state?.lastFailureSummary ?? null,
    sourcesChecked: state?.sourcesChecked ?? 0,
    sourcesDue: state?.sourcesDue ?? 0,
    sourcesClaimed: state?.sourcesClaimed ?? 0,
    sourcesStarted: state?.sourcesStarted ?? 0,
    sourcesSucceeded: state?.sourcesSucceeded ?? 0,
    sourcesFailed: state?.sourcesFailed ?? 0,
    sourcesCancelled: state?.sourcesCancelled ?? 0,
    sourcesBusy: state?.sourcesBusy ?? 0,
    sourcesNotRunnable: state?.sourcesNotRunnable ?? 0,
    errorsCount: state?.errorsCount ?? 0,
  };
}

export async function getAdminSchedulerHealth(): Promise<AdminSchedulerHealthView> {
  const state = await loadSchedulerHealthState();

  return toSchedulerHealthView(state, new Date());
}

// -----------------------------------------------------------------------------
// Source health — self-contained 2-query fetch (see module doc)
// -----------------------------------------------------------------------------

interface RawSourceRow {
  id: string;
  name: string;
  slug: string;
  is_active: boolean;
  schedule_enabled: boolean;
  next_run_at: string | null;
}

interface RawRunRow {
  id: string;
  data_source_id: string;
  status: ImportRunStatus;
  started_at: string;
  heartbeat_at: string | null;
}

async function loadDataSourcesForHealth(): Promise<RawSourceRow[] | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("data_sources")
      .select("id, name, slug, is_active, schedule_enabled, next_run_at")
      .order("name", { ascending: true });

    if (error) {
      console.error("[admin-operations] data_sources query failed:", error.message);

      return null;
    }

    return (data ?? []) as unknown as RawSourceRow[];
  } catch (error) {
    console.error("[admin-operations] data_sources query threw:", error);

    return null;
  }
}

async function loadRunRowsByDataSourceId(): Promise<Map<string, RawRunRow[]> | null> {
  try {
    const { data, error } = await supabaseAdmin
      .from("import_runs")
      .select("id, data_source_id, status, started_at, heartbeat_at")
      .order("started_at", { ascending: false })
      .limit(MAX_RUNS_PER_SOURCE_SCAN);

    if (error) {
      console.error("[admin-operations] import_runs scan failed:", error.message);

      return null;
    }

    const rows = (data ?? []) as unknown as RawRunRow[];
    const grouped = new Map<string, RawRunRow[]>();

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
    console.error("[admin-operations] import_runs scan threw:", error);

    return null;
  }
}

/** Pure, synchronous, no query — see src/ingestion/registry.ts. A source with no registry entry at all can never run, so it reads as "not configured" too. */
function isSourceConfigured(slug: string): boolean {
  const entry = getRegisteredSource(slug);

  if (!entry) {
    return false;
  }

  return entry.checkConfiguration ? entry.checkConfiguration().configured : true;
}

export async function getAdminSourceHealth(): Promise<AdminSourceHealthResult> {
  const [sources, runsBySourceId] = await Promise.all([loadDataSourcesForHealth(), loadRunRowsByDataSourceId()]);

  if (sources === null || runsBySourceId === null) {
    return { status: "error" };
  }

  const now = new Date();

  const rows: AdminSourceHealthRow[] = sources.map((source) => {
    const runs = runsBySourceId.get(source.id) ?? [];
    const latest = runs[0] ?? null;
    const latestFailure = runs.find((run) => run.status === "failed") ?? null;
    const isConfigured = isSourceConfigured(source.slug);

    const health = deriveOperationalSourceHealth(
      {
        isActive: source.is_active,
        isConfigured,
        latestRunStatus: latest?.status ?? null,
        latestRunStartedAt: latest?.started_at ?? null,
        latestRunHeartbeatAt: latest?.heartbeat_at ?? null,
        latestRunErrorCount: null,
      },
      now
    );

    const currentlyRunning = latest && (latest.status === "queued" || latest.status === "running") ? latest : null;

    return {
      sourceId: source.id,
      sourceName: source.name,
      sourceSlug: source.slug,
      health,
      lastSuccessAt: runs.find((run) => run.status === "succeeded")?.started_at ?? null,
      lastAttemptedAt: latest?.started_at ?? null,
      lastFailureAt: latestFailure?.started_at ?? null,
      nextRunAt: source.next_run_at,
      currentRunningImportRunId: currentlyRunning?.id ?? null,
      scheduleEnabled: source.schedule_enabled,
    };
  });

  return { status: "ok", sources: rows };
}

// -----------------------------------------------------------------------------
// Operational events — search/filter/sort/pagination
// -----------------------------------------------------------------------------

const TIME_RANGE_MS: Record<"24h" | "7d" | "30d", number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

async function findEventIdsBySummary(words: string[]): Promise<string[]> {
  try {
    let query = supabaseAdmin.from("operational_events").select("id").limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      query = query.ilike("summary", buildContainsPattern(word));
    }

    const { data, error } = await query;

    if (error) {
      console.error("[admin-operations] candidate query failed (summary):", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-operations] candidate query threw (summary):", error);

    return [];
  }
}

async function findEventIdsBySourceName(words: string[]): Promise<string[]> {
  try {
    let sourceQuery = supabaseAdmin.from("data_sources").select("id").limit(PER_SOURCE_CANDIDATE_LIMIT);

    for (const word of words) {
      sourceQuery = sourceQuery.ilike("name", buildContainsPattern(word));
    }

    const { data: sourceRows, error: sourceError } = await sourceQuery;

    if (sourceError) {
      console.error("[admin-operations] candidate query failed (source name lookup):", sourceError.message);

      return [];
    }

    const sourceIds = ((sourceRows ?? []) as Array<{ id: string }>).map((row) => row.id);

    if (sourceIds.length === 0) {
      return [];
    }

    const { data, error } = await supabaseAdmin
      .from("operational_events")
      .select("id")
      .in("source_id", sourceIds)
      .limit(PER_SOURCE_CANDIDATE_LIMIT);

    if (error) {
      console.error("[admin-operations] candidate query failed (events by source):", error.message);

      return [];
    }

    return ((data ?? []) as Array<{ id: string }>).map((row) => row.id);
  } catch (error) {
    console.error("[admin-operations] candidate query threw (source name):", error);

    return [];
  }
}

async function findCandidateEventIds(words: string[]): Promise<Set<string>> {
  const [bySummary, bySourceName] = await Promise.all([
    findEventIdsBySummary(words),
    findEventIdsBySourceName(words),
  ]);

  const candidateIds = new Set<string>();

  for (const id of [...bySummary, ...bySourceName]) {
    if (candidateIds.size >= MAX_SEARCH_CANDIDATES) {
      break;
    }

    candidateIds.add(id);
  }

  return candidateIds;
}

const EVENT_SELECT = `
  id,
  event_type,
  severity,
  source_id,
  import_run_id,
  summary,
  metadata,
  occurred_at,
  acknowledged_at,
  source:data_sources ( name )
`;

interface RawEventRow {
  id: string;
  event_type: OperationalEventType;
  severity: OperationalEventSeverity;
  source_id: string | null;
  import_run_id: string | null;
  summary: string;
  metadata: Record<string, string | number | boolean | null> | null;
  occurred_at: string;
  acknowledged_at: string | null;
  source: { name: string } | null;
}

function mapEventRow(row: RawEventRow): AdminOperationalEventRow {
  return {
    id: row.id,
    eventType: row.event_type,
    severity: row.severity,
    sourceId: row.source_id,
    sourceName: row.source?.name ?? null,
    importRunId: row.import_run_id,
    summary: row.summary,
    metadata: row.metadata ?? {},
    occurredAt: row.occurred_at,
    acknowledgedAt: row.acknowledged_at,
  };
}

export function applyOperationalEventFilters(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- same pragmatic PostgrestFilterBuilder-chaining choice as src/lib/admin/social/queries.ts's applyFilters.
  query: any,
  filters: Pick<AdminOperationalEventFilters, "severity" | "eventType" | "sourceId" | "acknowledged" | "timeRange">,
  candidateIds: Set<string> | null
) {
  let next = query;

  if (filters.severity !== "all") {
    next = next.eq("severity", filters.severity);
  }
  if (filters.eventType !== "all") {
    next = next.eq("event_type", filters.eventType);
  }
  if (filters.sourceId !== undefined) {
    next = next.eq("source_id", filters.sourceId);
  }
  if (filters.acknowledged === "acknowledged") {
    next = next.not("acknowledged_at", "is", null);
  } else if (filters.acknowledged === "unacknowledged") {
    next = next.is("acknowledged_at", null);
  }
  if (filters.timeRange !== "all") {
    const cutoffIso = new Date(Date.now() - TIME_RANGE_MS[filters.timeRange]).toISOString();

    next = next.gte("occurred_at", cutoffIso);
  }
  if (candidateIds !== null) {
    next = next.in("id", Array.from(candidateIds));
  }

  return next;
}

export async function getAdminOperationalEventsPage(
  filters: AdminOperationalEventFilters
): Promise<AdminOperationalEventsPageResult> {
  try {
    const words = splitSearchWords(filters.query);
    const isSearching = words.length > 0;
    const candidateIds = isSearching ? await findCandidateEventIds(words) : null;

    if (candidateIds !== null && candidateIds.size === 0) {
      return { status: "ok", events: [], page: 1, pageSize: filters.pageSize, total: 0, totalPages: 1 };
    }

    let countQuery = supabaseAdmin.from("operational_events").select("id", { count: "exact", head: true });
    countQuery = applyOperationalEventFilters(countQuery, filters, candidateIds);

    const { count, error: countError } = await countQuery;

    if (countError) {
      console.error("[admin-operations] count query failed:", countError.message);

      return { status: "error" };
    }

    const total = count ?? 0;
    const totalPages = Math.max(1, Math.ceil(total / filters.pageSize));
    const page = Math.min(filters.page, totalPages);
    const from = (page - 1) * filters.pageSize;
    const to = from + filters.pageSize - 1;

    let dataQuery = supabaseAdmin.from("operational_events").select(EVENT_SELECT);
    dataQuery = applyOperationalEventFilters(dataQuery, filters, candidateIds);

    switch (filters.sort) {
      case "oldest":
        dataQuery = dataQuery.order("occurred_at", { ascending: true });
        break;
      case "severity":
        dataQuery = dataQuery.order("severity_rank", { ascending: false }).order("occurred_at", { ascending: false });
        break;
      case "newest":
      default:
        dataQuery = dataQuery.order("occurred_at", { ascending: false });
        break;
    }

    // Deterministic tiebreak for stable pagination, same convention as every other admin list in this codebase.
    dataQuery = dataQuery.order("id", { ascending: true }).range(from, to);

    const { data, error } = await dataQuery;

    if (error) {
      console.error("[admin-operations] page query failed:", error.message);

      return { status: "error" };
    }

    const rows = (data ?? []) as unknown as RawEventRow[];
    const events = rows.map(mapEventRow);

    return { status: "ok", events, page, pageSize: filters.pageSize, total, totalPages };
  } catch (error) {
    console.error("[admin-operations] page query threw:", error);

    return { status: "error" };
  }
}

// -----------------------------------------------------------------------------
// Summary cards
// -----------------------------------------------------------------------------

export async function getAdminOperationsSummary(): Promise<AdminOperationsSummaryResult> {
  try {
    const [schedulerHealth, sourceHealth] = await Promise.all([getAdminSchedulerHealth(), getAdminSourceHealth()]);

    if (sourceHealth.status === "error") {
      return { status: "error" };
    }

    const sourcesHealthy = sourceHealth.sources.filter((s) => s.health === "healthy").length;
    const sourcesRequiringAttention = sourceHealth.sources.filter(
      (s) => s.health === "attention" || s.health === "stale" || s.health === "failed"
    ).length;
    const stuckOrRunningImports = sourceHealth.sources.filter(
      (s) => s.health === "running" || s.health === "stale"
    ).length;

    const since24h = new Date(Date.now() - TIME_RANGE_MS["24h"]).toISOString();

    const [failedImportsResult, unacknowledgedCriticalResult] = await Promise.all([
      supabaseAdmin
        .from("import_runs")
        .select("id", { count: "exact", head: true })
        .eq("status", "failed")
        .gte("started_at", since24h),
      supabaseAdmin
        .from("operational_events")
        .select("id", { count: "exact", head: true })
        .eq("severity", "critical")
        .is("acknowledged_at", null),
    ]);

    if (failedImportsResult.error) {
      console.error("[admin-operations] failed-imports count failed:", failedImportsResult.error.message);

      return { status: "error" };
    }

    if (unacknowledgedCriticalResult.error) {
      console.error(
        "[admin-operations] unacknowledged-critical count failed:",
        unacknowledgedCriticalResult.error.message
      );

      return { status: "error" };
    }

    const summary: AdminOperationsSummary = {
      schedulerStatus: schedulerHealth.status,
      sourcesHealthy,
      sourcesRequiringAttention,
      importsFailed24h: failedImportsResult.count ?? 0,
      stuckOrRunningImports,
      unacknowledgedCritical: unacknowledgedCriticalResult.count ?? 0,
    };

    return { status: "ok", summary };
  } catch (error) {
    console.error("[admin-operations] summary threw:", error);

    return { status: "error" };
  }
}
