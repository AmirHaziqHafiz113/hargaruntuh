import Link from "next/link";
import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminProductFilterForm } from "@/components/admin/catalog/AdminProductFilterForm";
import { AdminProductsTable } from "@/components/admin/catalog/AdminProductsTable";
import { CategoryReconciliationPanel } from "@/components/admin/catalog/CategoryReconciliationPanel";
import { DummyProductCleanupPanel } from "@/components/admin/catalog/DummyProductCleanupPanel";
import { AdminEmptyState } from "@/components/admin/ui/AdminEmptyState";
import { AdminPageHeader } from "@/components/admin/ui/AdminPageHeader";
import { AdminPagination } from "@/components/admin/ui/AdminPagination";
import { parseAdminProductFilters } from "@/lib/admin/catalog/product-filters";
import { getAdminProductMetrics, getAdminProductsPage } from "@/lib/admin/catalog/products";

export const metadata: Metadata = {
  title: "Admin Products",
  robots: { index: false, follow: false },
};

/**
 * Product-management view: search/filter/sort, per-row View/Edit/Hide/
 * Unhide/Archive/Restore, and an "Add Product" entry point. Protection and
 * `dynamic = "force-dynamic"` are inherited from the (protected) route
 * group's layout.
 */
export default async function AdminProductsPage(props: PageProps<"/admin/products">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseAdminProductFilters(rawSearchParams);

  const [metrics, result] = await Promise.all([
    getAdminProductMetrics(),
    getAdminProductsPage(filters),
  ]);

  const hasActiveFilters =
    filters.query.length > 0 ||
    filters.categorySlug !== undefined ||
    filters.marketplaceSlug !== undefined ||
    filters.deal !== "all" ||
    filters.availability !== "all" ||
    filters.visibility !== "active";

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <AdminPageHeader
          title="Products"
          description="Every canonical product tracked — including those with no active listing."
        />
        <div className="flex shrink-0 items-center gap-2">
          <Link
            href="/admin/products/duplicates"
            className="inline-flex h-9 items-center justify-center rounded-lg border border-line px-4 text-sm font-semibold text-ink-700 hover:bg-canvas"
          >
            Potential Duplicates
          </Link>
          <Link
            href="/admin/products/new"
            className="inline-flex h-9 items-center justify-center rounded-lg bg-brand-500 px-4 text-sm font-semibold text-white hover:bg-brand-600"
          >
            Add Product
          </Link>
        </div>
      </div>

      <MetricCardGroup
        title="Summary"
        metrics={[
          { label: "Total Products", metric: metrics.totalProducts },
          { label: "Has Active Listing", metric: metrics.productsWithActiveListing },
          { label: "Has Active Deal", metric: metrics.productsWithActiveDeal },
          { label: "No Active Listing", metric: metrics.productsWithNoActiveListing },
          { label: "Archived", metric: metrics.archivedProducts },
        ]}
      />

      <CategoryReconciliationPanel />

      <DummyProductCleanupPanel />

      <AdminProductFilterForm filters={filters} />

      {result.status === "error" ? (
        <AdminEmptyState tone="error" message="Products are unavailable right now." />
      ) : result.products.length === 0 ? (
        <AdminEmptyState
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "No products match these filters."
              : "No products recorded yet."
          }
          clearFiltersHref="/admin/products"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Showing {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} of {result.total} products
          </p>

          <AdminProductsTable products={result.products} />

          <AdminPagination
            page={result.page}
            totalPages={result.totalPages}
            searchParams={rawSearchParams}
            basePath="/admin/products"
          />
        </>
      )}
    </div>
  );
}
