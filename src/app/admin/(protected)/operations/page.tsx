import type { Metadata } from "next";

import { AdminAnalyticsPagination } from "@/components/admin/analytics/AdminAnalyticsPagination";
import { AdminImportRunsTable } from "@/components/admin/imports/AdminImportRunsTable";
import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AcknowledgeAllFilteredForm } from "@/components/admin/operations/AcknowledgeAllFilteredForm";
import { OperationalEventsFilterForm } from "@/components/admin/operations/OperationalEventsFilterForm";
import { OperationalEventsTable } from "@/components/admin/operations/OperationalEventsTable";
import { SchedulerHealthCard } from "@/components/admin/operations/SchedulerHealthCard";
import { SourceHealthTable } from "@/components/admin/operations/SourceHealthTable";
import { AdminCard } from "@/components/admin/ui/AdminCard";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { getAdminImportRunsPage } from "@/lib/admin/imports/queries";
import { parseAdminOperationalEventFilters } from "@/lib/admin/operations/filters";
import {
  getAdminOperationalEventsPage,
  getAdminOperationsSummary,
  getAdminSchedulerHealth,
  getAdminSourceHealth,
} from "@/lib/admin/operations/queries";
import { requireAdmin } from "@/lib/auth/admin";

export const metadata: Metadata = {
  title: "Admin Operations",
  robots: { index: false, follow: false },
};

/**
 * Operational monitoring + health dashboard. Read-only observability plus
 * one narrow mutable surface (acknowledging an event) — never a place that
 * triggers an import, changes scheduling, or calls an external
 * notification API (see src/operations/monitoring/notifier.ts, which is an
 * interface only). Sections D/E reuse AdminImportRunsTable and
 * getAdminImportRunsPage — the exact same components/queries
 * /admin/imports already ships, just called with different filters, per
 * this task's own "use existing X where possible" instruction.
 *
 * Protection is inherited from the (protected) route group's layout. No
 * explicit `dynamic`/`revalidate` export — reading `searchParams` already
 * opts this page into per-request dynamic rendering, same reasoning as
 * every other /admin/* list page.
 */
export default async function AdminOperationsPage(props: PageProps<"/admin/operations">) {
  await requireAdmin();

  const rawSearchParams = await props.searchParams;
  const filters = parseAdminOperationalEventFilters(rawSearchParams);

  const [summaryResult, schedulerHealth, sourceHealthResult, eventsResult, failedImportsResult, runningImportsResult] =
    await Promise.all([
      getAdminOperationsSummary(),
      getAdminSchedulerHealth(),
      getAdminSourceHealth(),
      getAdminOperationalEventsPage(filters),
      getAdminImportRunsPage({
        query: "",
        status: "failed",
        period: "24h",
        sort: "newest",
        page: 1,
        pageSize: 10,
      }),
      // "queued" is omitted deliberately — the ingestion engine always
      // inserts a new run directly as "running" (see
      // src/operations/imports/stale.ts's own doc), so a queued row never
      // actually occurs today.
      getAdminImportRunsPage({
        query: "",
        status: "running",
        period: "all",
        sort: "oldest",
        page: 1,
        pageSize: 10,
      }),
    ]);

  const summary = summaryResult.status === "ok" ? summaryResult.summary : null;
  const sources = sourceHealthResult.status === "ok" ? sourceHealthResult.sources : [];

  const hasActiveFilters =
    filters.query.length > 0 ||
    filters.severity !== "all" ||
    filters.eventType !== "all" ||
    filters.sourceId !== undefined ||
    filters.acknowledged !== "all" ||
    filters.timeRange !== "all";

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Operations"
        description="Scheduler health, source health, and operational event monitoring."
      />

      <MetricCardGroup
        title="Summary"
        metrics={[
          {
            label: "Healthy Sources",
            metric: summary ? { status: "ok", value: summary.sourcesHealthy } : { status: "error" },
          },
          {
            label: "Sources Needing Attention",
            metric: summary ? { status: "ok", value: summary.sourcesRequiringAttention } : { status: "error" },
          },
          {
            label: "Failed Imports (24h)",
            metric: summary ? { status: "ok", value: summary.importsFailed24h } : { status: "error" },
          },
          {
            label: "Stuck/Running",
            metric: summary ? { status: "ok", value: summary.stuckOrRunningImports } : { status: "error" },
          },
          {
            label: "Unacknowledged Critical",
            metric: summary ? { status: "ok", value: summary.unacknowledgedCritical } : { status: "error" },
          },
        ]}
      />

      <SchedulerHealthCard health={schedulerHealth} />

      <AdminCard title="B. Source Health">
        {sourceHealthResult.status === "error" ? (
          <AdminEmptyState tone="error" message="Source health is unavailable right now." />
        ) : sources.length === 0 ? (
          <AdminEmptyState tone="empty" message="No sources recorded yet." />
        ) : (
          <SourceHealthTable sources={sources} />
        )}
      </AdminCard>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-ink-900">C. Recent Operational Events</h2>
          <AcknowledgeAllFilteredForm filters={filters} />
        </div>

        <OperationalEventsFilterForm
          filters={filters}
          sources={sources.map((source) => ({ id: source.sourceId, name: source.sourceName }))}
        />

        {eventsResult.status === "error" ? (
          <AdminEmptyState tone="error" message="Operational events are unavailable right now." />
        ) : eventsResult.events.length === 0 ? (
          <AdminEmptyState
            tone={hasActiveFilters ? "empty-filtered" : "empty"}
            message={
              hasActiveFilters
                ? "No operational events match these filters."
                : "No operational events recorded yet."
            }
            clearFiltersHref="/admin/operations"
          />
        ) : (
          <>
            <p className="text-sm text-ink-500 tabular-nums">
              Showing {(eventsResult.page - 1) * eventsResult.pageSize + 1}–
              {Math.min(eventsResult.page * eventsResult.pageSize, eventsResult.total)} of {eventsResult.total}{" "}
              events
            </p>

            <OperationalEventsTable events={eventsResult.events} />

            <AdminAnalyticsPagination
              basePath="/admin/operations"
              searchParams={rawSearchParams}
              pageParam="page"
              page={eventsResult.page}
              totalPages={eventsResult.totalPages}
              total={eventsResult.total}
              pageSize={eventsResult.pageSize}
            />
          </>
        )}
      </div>

      <AdminCard title="D. Recent Failed Imports">
        {failedImportsResult.status === "error" ? (
          <AdminEmptyState tone="error" message="Failed import history is unavailable right now." />
        ) : failedImportsResult.runs.length === 0 ? (
          <AdminEmptyState tone="empty" message="No failed imports in the last 24 hours." />
        ) : (
          <AdminImportRunsTable runs={failedImportsResult.runs} />
        )}
      </AdminCard>

      <AdminCard title="E. Running / Stuck Jobs">
        {runningImportsResult.status === "error" ? (
          <AdminEmptyState tone="error" message="Running-job status is unavailable right now." />
        ) : runningImportsResult.runs.length === 0 ? (
          <AdminEmptyState tone="empty" message="No imports are currently running." />
        ) : (
          <AdminImportRunsTable runs={runningImportsResult.runs} />
        )}
      </AdminCard>
    </div>
  );
}
