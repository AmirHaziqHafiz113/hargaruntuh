import type { Metadata } from "next";

import { AdminAutoRefresh } from "@/components/admin/AdminAutoRefresh";
import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminImportFilterForm } from "@/components/admin/imports/AdminImportFilterForm";
import { AdminImportRunsTable } from "@/components/admin/imports/AdminImportRunsTable";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { parseAdminImportFilters } from "@/lib/admin/imports/filters";
import { getAdminImportMetrics, getAdminImportRunsPage } from "@/lib/admin/imports/queries";
import { getAdminSources } from "@/lib/admin/imports/sources";

export const metadata: Metadata = {
  title: "Admin Imports",
  robots: { index: false, follow: false },
};

/**
 * Read-only operational view — no rerun/retry controls. Protection and
 * `dynamic = "force-dynamic"` are inherited from the (protected) route
 * group's layout.
 */
export default async function AdminImportsPage(props: PageProps<"/admin/imports">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseAdminImportFilters(rawSearchParams);

  const [metrics, result, sourcesResult] = await Promise.all([
    getAdminImportMetrics(),
    getAdminImportRunsPage(filters),
    getAdminSources(),
  ]);

  const sourceOptions =
    sourcesResult.status === "ok"
      ? sourcesResult.sources.map((source) => ({ slug: source.slug, name: source.name }))
      : [];

  const hasActiveFilters =
    filters.query.length > 0 ||
    filters.sourceSlug !== undefined ||
    filters.status !== "all" ||
    filters.marketplaceSlug !== undefined ||
    filters.period !== "all";

  return (
    <div className="space-y-6">
      <AdminAutoRefresh intervalSeconds={20} />
      <AdminPageHeader title="Imports" description="Ingestion run history from every tracked data source." />

      <MetricCardGroup
        title="Last 24 Hours"
        metrics={[
          { label: "Total Runs", metric: metrics.runsLast24h },
          { label: "Succeeded", metric: metrics.successfulRunsLast24h },
          { label: "Failed", metric: metrics.failedRunsLast24h },
          { label: "Errors Recorded", metric: metrics.importErrorsLast24h },
          { label: "Records Processed", metric: metrics.recordsProcessedLast24h },
        ]}
      />

      <AdminImportFilterForm filters={filters} sources={sourceOptions} />

      {result.status === "error" ? (
        <AdminEmptyState tone="error" message="Import runs are unavailable right now." />
      ) : result.runs.length === 0 ? (
        <AdminEmptyState
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "No import runs match these filters."
              : "No import runs recorded yet."
          }
          clearFiltersHref="/admin/imports"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Showing {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} of {result.total} runs
          </p>

          <AdminImportRunsTable runs={result.runs} />

          <AdminPagination
            page={result.page}
            totalPages={result.totalPages}
            searchParams={rawSearchParams}
            basePath="/admin/imports"
          />
        </>
      )}
    </div>
  );
}
