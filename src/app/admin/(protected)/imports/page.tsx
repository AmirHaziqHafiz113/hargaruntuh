import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminImportFilterForm } from "@/components/admin/imports/AdminImportFilterForm";
import { AdminImportRunsTable } from "@/components/admin/imports/AdminImportRunsTable";
import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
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
    filters.sourceSlug !== undefined ||
    filters.status !== "all" ||
    filters.marketplaceSlug !== undefined ||
    filters.period !== "all";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink-900">Import</h1>
        <p className="mt-1 text-sm text-ink-500">
          Sejarah larian ingestion daripada setiap sumber data yang dijejak.
        </p>
      </div>

      <MetricCardGroup
        title="24 Jam Lepas"
        metrics={[
          { label: "Jumlah Larian", metric: metrics.runsLast24h },
          { label: "Berjaya", metric: metrics.successfulRunsLast24h },
          { label: "Gagal", metric: metrics.failedRunsLast24h },
          { label: "Ralat Direkodkan", metric: metrics.importErrorsLast24h },
          { label: "Rekod Diproses", metric: metrics.recordsProcessedLast24h },
        ]}
      />

      <AdminImportFilterForm filters={filters} sources={sourceOptions} />

      {result.status === "error" ? (
        <DealsStateMessage tone="error" />
      ) : result.runs.length === 0 ? (
        <DealsStateMessage
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "Tiada larian import yang sepadan dengan filter ini."
              : "Belum ada larian import direkodkan."
          }
          clearFiltersHref="/admin/imports"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Menunjukkan {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} daripada {result.total} larian
          </p>

          <AdminImportRunsTable runs={result.runs} />

          <DealPagination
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
