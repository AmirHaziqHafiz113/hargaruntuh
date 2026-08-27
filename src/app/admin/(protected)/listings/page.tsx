import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminListingFilterForm } from "@/components/admin/catalog/AdminListingFilterForm";
import { AdminListingsTable } from "@/components/admin/catalog/AdminListingsTable";
import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { parseAdminListingFilters } from "@/lib/admin/catalog/listing-filters";
import { getAdminListingMetrics, getAdminListingsPage } from "@/lib/admin/catalog/listings";

export const metadata: Metadata = {
  title: "Admin Listings",
  robots: { index: false, follow: false },
};

/**
 * Read-only operational view — no edit controls yet. Protection and
 * `dynamic = "force-dynamic"` are inherited from the (protected) route
 * group's layout.
 */
export default async function AdminListingsPage(props: PageProps<"/admin/listings">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseAdminListingFilters(rawSearchParams);

  const [metrics, result] = await Promise.all([
    getAdminListingMetrics(),
    getAdminListingsPage(filters),
  ]);

  const hasActiveFilters =
    filters.query.length > 0 ||
    filters.marketplaceSlug !== undefined ||
    filters.merchantQuery !== undefined ||
    filters.active !== "all" ||
    filters.deal !== "all" ||
    filters.priceHealth !== "all";

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-ink-900">Penyenaraian</h1>
        <p className="mt-1 text-sm text-ink-500">
          Setiap penyenaraian marketplace yang dijejak, dengan kesihatan sejarah harga.
        </p>
      </div>

      <MetricCardGroup
        title="Ringkasan"
        metrics={[
          { label: "Jumlah Penyenaraian", metric: metrics.totalListings },
          { label: "Aktif", metric: metrics.activeListings },
          { label: "Tidak Aktif", metric: metrics.inactiveListings },
          { label: "Pemerhatian Lapuk", metric: metrics.staleObservations },
          { label: "Tidak Sepadan Sejarah", metric: metrics.historyMismatches },
        ]}
      />

      <AdminListingFilterForm filters={filters} />

      {result.status === "error" ? (
        <DealsStateMessage tone="error" />
      ) : result.listings.length === 0 ? (
        <DealsStateMessage
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "Tiada penyenaraian yang sepadan dengan filter ini."
              : "Belum ada penyenaraian direkodkan."
          }
          clearFiltersHref="/admin/listings"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Menunjukkan {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} daripada {result.total}{" "}
            penyenaraian
          </p>

          <AdminListingsTable listings={result.listings} />

          <DealPagination
            page={result.page}
            totalPages={result.totalPages}
            searchParams={rawSearchParams}
            basePath="/admin/listings"
          />
        </>
      )}
    </div>
  );
}
