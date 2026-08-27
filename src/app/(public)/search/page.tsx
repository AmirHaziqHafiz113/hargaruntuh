import type { Metadata } from "next";

import { DealPagination } from "@/components/deals/DealPagination";
import { DealsStateMessage } from "@/components/deals/DealsStateMessage";
import { ProductSearchCard } from "@/components/products/ProductSearchCard";
import { ProductSearchForm } from "@/components/products/ProductSearchForm";
import { Container } from "@/components/ui/Container";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { parseProductSearchFilters } from "@/lib/products/search-filters";
import { searchPublicProducts } from "@/lib/products/public-product-search";

/**
 * No explicit `revalidate`/`dynamic` export, same reasoning as /deals: reading
 * `searchParams` already opts this page into per-request dynamic rendering
 * (see node_modules/next/dist/docs/01-app/03-api-reference/03-file-conventions/page.md),
 * so every query/sort/page combination is always searched fresh.
 */

/**
 * Metadata never needs the search RESULTS — only the (already-normalized)
 * query string — so this never touches the database, unlike
 * /category/[slug] or /products/[slug]'s generateMetadata.
 */
export async function generateMetadata(
  props: PageProps<"/search">
): Promise<Metadata> {
  const filters = parseProductSearchFilters(await props.searchParams);

  if (filters.query.length === 0) {
    return {
      title: "Search Products & Deals",
      description:
        "Cari produk dan deal aktif dari kedai online Malaysia di HargaRuntuh.",
    };
  }

  return {
    title: `${filters.query} Search Results`,
    description: `Hasil carian untuk "${filters.query}" — harga semasa, deal aktif dan pilihan marketplace di HargaRuntuh.`,
  };
}

export default async function SearchPage(props: PageProps<"/search">) {
  const rawSearchParams = await props.searchParams;
  const filters = parseProductSearchFilters(rawSearchParams);

  // searchPublicProducts() is safe to call unconditionally (it short-circuits
  // to an empty result for a blank query without touching the database), but
  // the page still branches explicitly on `filters.query` for copy: "search
  // something" reads very differently from "no products matched".
  const result = await searchPublicProducts(filters);

  return (
    <section className="pt-8 pb-16 sm:pt-12">
      <Container>
        <SectionHeading
          title="Cari Produk"
          description={
            filters.query.length > 0
              ? `Hasil carian untuk "${filters.query}"`
              : "Taip nama produk, jenama atau kedai untuk mula mencari."
          }
        />

        <ProductSearchForm query={filters.query} sort={filters.sort} />

        <div className="mt-6">
          {filters.query.length === 0 ? (
            <DealsStateMessage
              tone="empty"
              message="Masukkan kata kunci untuk mula mencari produk."
            />
          ) : result.status === "error" ? (
            <DealsStateMessage tone="error" />
          ) : result.items.length === 0 ? (
            <DealsStateMessage
              tone="empty"
              message={`Tiada produk dijumpai untuk "${filters.query}". Cuba kata kunci lain atau lihat semua deal aktif.`}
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
                basePath="/search"
              />
            </>
          )}
        </div>
      </Container>
    </section>
  );
}
