import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminProductFilterForm } from "@/components/admin/catalog/AdminProductFilterForm";
import { AdminProductsTable } from "@/components/admin/catalog/AdminProductsTable";
import { CategoryReconciliationPanel } from "@/components/admin/catalog/CategoryReconciliationPanel";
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
 * Read-only operational view — no edit controls yet. Protection and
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
    filters.availability !== "all";

  return (
    <div className="space-y-6">
      <AdminPageHeader
        title="Products"
        description="Every canonical product tracked — including those with no active listing."
      />

      <MetricCardGroup
        title="Summary"
        metrics={[
          { label: "Total Products", metric: metrics.totalProducts },
          { label: "Has Active Listing", metric: metrics.productsWithActiveListing },
          { label: "Has Active Deal", metric: metrics.productsWithActiveDeal },
          { label: "No Active Listing", metric: metrics.productsWithNoActiveListing },
        ]}
      />

      <CategoryReconciliationPanel />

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
