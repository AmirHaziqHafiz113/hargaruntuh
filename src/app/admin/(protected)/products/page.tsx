import type { Metadata } from "next";

import { MetricCardGroup } from "@/components/admin/MetricCardGroup";
import { AdminProductFilterForm } from "@/components/admin/catalog/AdminProductFilterForm";
import { AdminProductsTable } from "@/components/admin/catalog/AdminProductsTable";
import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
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
      <div>
        <h1 className="text-xl font-bold text-ink-900">Produk</h1>
        <p className="mt-1 text-sm text-ink-500">
          Setiap produk kanonik yang dijejak — termasuk yang tiada penyenaraian aktif.
        </p>
      </div>

      <MetricCardGroup
        title="Ringkasan"
        metrics={[
          { label: "Jumlah Produk", metric: metrics.totalProducts },
          { label: "Ada Penyenaraian Aktif", metric: metrics.productsWithActiveListing },
          { label: "Ada Deal Aktif", metric: metrics.productsWithActiveDeal },
          { label: "Tiada Penyenaraian Aktif", metric: metrics.productsWithNoActiveListing },
        ]}
      />

      <AdminProductFilterForm filters={filters} />

      {result.status === "error" ? (
        <DealsStateMessage tone="error" />
      ) : result.products.length === 0 ? (
        <DealsStateMessage
          tone={hasActiveFilters ? "empty-filtered" : "empty"}
          message={
            hasActiveFilters
              ? "Tiada produk yang sepadan dengan filter ini."
              : "Belum ada produk direkodkan."
          }
          clearFiltersHref="/admin/products"
        />
      ) : (
        <>
          <p className="text-sm text-ink-500 tabular-nums">
            Menunjukkan {(result.page - 1) * result.pageSize + 1}–
            {Math.min(result.page * result.pageSize, result.total)} daripada {result.total} produk
          </p>

          <AdminProductsTable products={result.products} />

          <DealPagination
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
