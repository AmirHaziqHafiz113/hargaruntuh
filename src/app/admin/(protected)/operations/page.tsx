import type { Metadata } from "next";

import { AdminAnalyticsPagination } from "@/components/admin/analytics/AdminAnalyticsPagination";
import { AdminImportRunsTable } from "@/components/admin/imports/AdminImportRunsTable";
import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AcknowledgeAllFilteredForm } from "@/components/admin/operations/AcknowledgeAllFilteredForm";
import { OperationalEventsFilterForm } from "@/components/admin/operations/OperationalEventsFilterForm";
import { OperationalEventsTable } from "@/components/admin/operations/OperationalEventsTable";
import { SchedulerHealthCard } from "@/components/admin/operations/SchedulerHealthCard";
import { SourceHealthTable } from "@/components/admin/operations/SourceHealthTable";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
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
      <div>
        <h1 className="text-xl font-bold text-ink-900">Operasi</h1>
        <p className="mt-1 text-sm text-ink-500">
          Pemantauan kesihatan penjadual, kesihatan sumber, dan peristiwa operasi.
        </p>
      </div>

      <MetricCardGroup
        title="Ringkasan"
        metrics={[
          {
            label: "Sumber Sihat",
            metric: summary ? { status: "ok", value: summary.sourcesHealthy } : { status: "error" },
          },
          {
            label: "Sumber Perlu Perhatian",
            metric: summary ? { status: "ok", value: summary.sourcesRequiringAttention } : { status: "error" },
          },
          {
            label: "Import Gagal (24j)",
            metric: summary ? { status: "ok", value: summary.importsFailed24h } : { status: "error" },
          },
          {
            label: "Tersekat/Berjalan",
            metric: summary ? { status: "ok", value: summary.stuckOrRunningImports } : { status: "error" },
          },
          {
            label: "Kritikal Belum Diakui",
            metric: summary ? { status: "ok", value: summary.unacknowledgedCritical } : { status: "error" },
          },
        ]}
      />

      <SchedulerHealthCard health={schedulerHealth} />

      <div className="rounded-xl border border-line bg-surface p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-900">B. Kesihatan Sumber</h2>
        {sourceHealthResult.status === "error" ? (
          <DealsStateMessage tone="error" />
        ) : sources.length === 0 ? (
          <DealsStateMessage tone="empty" message="Tiada sumber direkodkan." />
        ) : (
          <SourceHealthTable sources={sources} />
        )}
      </div>

      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold text-ink-900">C. Peristiwa Operasi Terkini</h2>
          <AcknowledgeAllFilteredForm filters={filters} />
        </div>

        <OperationalEventsFilterForm
          filters={filters}
          sources={sources.map((source) => ({ id: source.sourceId, name: source.sourceName }))}
        />

        {eventsResult.status === "error" ? (
          <DealsStateMessage tone="error" />
        ) : eventsResult.events.length === 0 ? (
          <DealsStateMessage
            tone={hasActiveFilters ? "empty-filtered" : "empty"}
            message={
              hasActiveFilters
                ? "Tiada peristiwa operasi yang sepadan dengan filter ini."
                : "Belum ada peristiwa operasi direkodkan."
            }
            clearFiltersHref="/admin/operations"
          />
        ) : (
          <>
            <p className="text-sm text-ink-500 tabular-nums">
              Menunjukkan {(eventsResult.page - 1) * eventsResult.pageSize + 1}–
              {Math.min(eventsResult.page * eventsResult.pageSize, eventsResult.total)} daripada {eventsResult.total}{" "}
              peristiwa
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

      <div className="rounded-xl border border-line bg-surface p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-900">D. Import Gagal Terkini</h2>
        {failedImportsResult.status === "error" ? (
          <DealsStateMessage tone="error" />
        ) : failedImportsResult.runs.length === 0 ? (
          <DealsStateMessage tone="empty" message="Tiada import gagal dalam 24 jam lepas." />
        ) : (
          <AdminImportRunsTable runs={failedImportsResult.runs} />
        )}
      </div>

      <div className="rounded-xl border border-line bg-surface p-4">
        <h2 className="mb-3 text-sm font-semibold text-ink-900">E. Kerja Sedang Berjalan / Tersekat</h2>
        {runningImportsResult.status === "error" ? (
          <DealsStateMessage tone="error" />
        ) : runningImportsResult.runs.length === 0 ? (
          <DealsStateMessage tone="empty" message="Tiada import sedang berjalan." />
        ) : (
          <AdminImportRunsTable runs={runningImportsResult.runs} />
        )}
      </div>
    </div>
  );
}
