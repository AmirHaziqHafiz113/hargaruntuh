import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminListingFilterForm } from "@/components/admin/catalog/AdminListingFilterForm";
import { AdminListingsTable } from "@/components/admin/catalog/AdminListingsTable";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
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
      <AdminPageHeader
        title="Listings"
        description="Every tracked marketplace listing, with price history health."
      />

      <MetricCardGroup
        title="Summary"
        metrics={[
          { label: "Total Listings", metric: metrics.totalListings },
          { label: "Active", metric: metrics.activeListings },
          { label: "Inactive", metric: metrics.inactiveListings },
          { label: "Stale Observations", metric: metrics.staleObservations },
          { label: "History Mismatches", metric: metrics.historyMismatches },
        ]}
      />

      <AdminListingFilterForm filters={filters} />

      {result.status === "error" ? (
        <AdminEmptyState tone="error" message="Listings are unavailable right now." />
      ) : result.listings.length === 0 ? (
        <AdminEmptyState
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "No listings match these filters."
              : "No listings recorded yet."
          }
          clearFiltersHref="/admin/listings"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Showing {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} of {result.total}{" "}
            listings
          </p>

          <AdminListingsTable listings={result.listings} />

          <AdminPagination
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
