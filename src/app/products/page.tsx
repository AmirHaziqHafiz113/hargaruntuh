import type { Metadata } from "next";

import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { ProductCatalogForm } from "@/components/products/ProductCatalogForm";
import { ProductSearchCard } from "@/components/products/ProductSearchCard";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { parseProductCatalogFilters } from "@/lib/products/catalog-filters";
import { getPublicProductsPage } from "@/lib/products/public-product-catalog";

export const metadata: Metadata = {
  title: "Products & Price Tracking Malaysia",
  description:
    "Semua produk yang dijejak HargaRuntuh merentasi kedai online yang disokong buat masa ini — harga semasa, bilangan marketplace dan deal aktif dalam satu tempat.",
};

/**
 * No explicit `revalidate`/`dynamic` export, same reasoning as /deals:
 * reading `searchParams` already opts this page into per-request dynamic
 * rendering, so every filter/sort/page combination is always queried fresh.
 */
export default async function ProductsPage(props: PageProps<"/products">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseProductCatalogFilters(rawSearchParams);
  const result = await getPublicProductsPage(filters);

  const hasActiveFilters =
    filters.categorySlug !== undefined ||
    filters.marketplaceSlug !== undefined ||
    filters.dealFilter !== "all";

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading
          title="Semua Produk"
          description="Setiap produk yang dijejak HargaRuntuh — dengan atau tanpa deal aktif buat masa ini."
        />

        <ProductCatalogForm filters={filters} />

        <div className="mt-6">
          {result.status === "error" ? (
            <DealsStateMessage tone="error" />
          ) : result.items.length === 0 ? (
            <DealsStateMessage
              tone={hasActiveFilters ? "empty-filtered" : "empty"}
              message={
                hasActiveFilters
                  ? "Tiada produk yang sepadan dengan filter ini."
                  : "Belum ada produk aktif dijejak buat masa ini."
              }
              clearFiltersHref="/products"
            />
          ) : (
            <>
              <p className="mb-4 text-sm text-ink-500 tabular-nums">
                Menunjukkan {(result.page - 1) * result.pageSize + 1}–
                {Math.min(result.page * result.pageSize, result.total)} daripada{" "}
                {result.total} produk
              </p>

              <ul className="grid grid-cols-2 gap-3 sm:gap-4 md:grid-cols-3 lg:grid-cols-4">
                {result.items.map((item) => (
                  <li key={item.productId} className="flex">
                    <ProductSearchCard item={item} className="w-full" />
                  </li>
                ))}
              </ul>

              <DealPagination
                page={result.page}
                totalPages={result.totalPages}
                searchParams={rawSearchParams}
                basePath="/products"
              />
            </>
          )}
        </div>
      </Container>
    </section>
  );
}
